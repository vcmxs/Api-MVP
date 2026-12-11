// make-thumbs-024.js
//
// Builds the missing JPG stills for migration 024:
//
//   Migration 023 pointed the forty legacy catalog rows at `gif/<id>.gif` and
//   deliberately left `thumb_file` NULL — no thumbnails existed for them. The
//   web app therefore fell back to the animated GIF in the exercise picker grid
//   (1364 GIFs, ~148 MB, versus ~6.7 KB per thumb), which is fine in the workout
//   card and wrong in a grid of cards. This script extracts the first frame of
//   each published GIF — or downscales the seven still photos — into
//   `thumb/<id>.jpg`, so migration 024 can fill `thumb_file` and every screen
//   has a light still to show.
//
//   It reads the id → file list from backfill-023.json (the same source of truth
//   the migration runner uses), so the thumb is always named after the row id
//   that owns the media file.
//
// Sharp is the image library Next.js already ships (`frontend/node_modules/sharp`,
// libvips with GIF input support), so no ffmpeg/imagemagick install is needed.
//
// Usage:
//   node make-thumbs-024.js                 → verify only, writes nothing
//   node make-thumbs-024.js --copy          → writes thumb/<id>.jpg
//   node make-thumbs-024.js --copy --force  → overwrites existing thumbs
//   node make-thumbs-024.js --media-dir=D:/repo     → override the media checkout
//   node make-thumbs-024.js --manifest=path.json    → override the manifest

const fs = require('fs');
const path = require('path');

const DEFAULT_MANIFEST = path.join(__dirname, 'backfill-023.json');
const DEFAULT_MEDIA_DIR = process.env.EXERCISE_MEDIA_DIR ||
    'C:/Users/admin/Documents/GitHub/Dupla-exercises-media';

// The dataset thumbs are 180×180, so the generated ones match them exactly.
const THUMB_SIZE = 180;
const JPEG_QUALITY = 80;

function argValue(name, fallback) {
    const prefix = `--${name}=`;
    const found = process.argv.slice(2).find((arg) => arg.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
}

const copy = process.argv.includes('--copy');
const force = process.argv.includes('--force');
const manifestFile = path.resolve(argValue('manifest', DEFAULT_MANIFEST));
const mediaDir = path.resolve(argValue('media-dir', DEFAULT_MEDIA_DIR));
const sourceFolder = path.join(mediaDir, 'gif');
const thumbFolder = path.join(mediaDir, 'thumb');

/**
 * Sharp is a dependency of the web app, not of the API, so it is resolved from
 * either place. The error says exactly what to do instead of a bare MODULE_NOT_FOUND.
 */
function loadSharp() {
    const candidates = ['sharp', path.join(__dirname, '..', '..', 'frontend', 'node_modules', 'sharp')];
    for (const candidate of candidates) {
        try {
            return require(candidate);
        } catch {
            // try the next one
        }
    }
    console.error('❌ sharp is not installed. Run `npm install` inside frontend/ (Next.js ships sharp), ' +
        'or `npm i -D sharp` there if it was pruned.');
    process.exit(1);
}

/** Same conventions as run-migration-023.js: unique ids, unique files, <id>.<ext>. */
function loadManifest() {
    if (!fs.existsSync(manifestFile)) {
        console.error(`❌ manifest not found: ${manifestFile}`);
        process.exit(1);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    const entries = Array.isArray(manifest.entries) ? manifest.entries : [];
    if (entries.length === 0) {
        console.error(`❌ no entries in ${manifestFile}`);
        process.exit(1);
    }

    const ids = new Set();
    for (const entry of entries) {
        if (!Number.isInteger(entry.id) || entry.id <= 0) {
            console.error(`❌ invalid catalog id in the manifest: ${JSON.stringify(entry)}`);
            process.exit(1);
        }
        if (!/^\d+\.(gif|jpg)$/.test(String(entry.file || ''))) {
            console.error(`❌ invalid file name in the manifest: ${JSON.stringify(entry)}`);
            process.exit(1);
        }
        if (Number.parseInt(entry.file, 10) !== entry.id) {
            console.error(`❌ file ${entry.file} does not match id ${entry.id} — the convention is <id>.<ext>`);
            process.exit(1);
        }
        if (ids.has(entry.id)) {
            console.error(`❌ duplicated id ${entry.id} in the manifest`);
            process.exit(1);
        }
        ids.add(entry.id);
    }

    return { manifest, entries };
}

function kb(bytes) {
    return `${(bytes / 1024).toFixed(1)} KB`;
}

async function main() {
    const sharp = loadSharp();
    const { manifest, entries } = loadManifest();

    console.log(`📋 Manifest: ${manifestFile} — ${entries.length} rows, media commit ${manifest.mediaCommit || '—'}`);
    console.log(`📦 Media: ${mediaDir}`);
    console.log(`🖼️  Sharp ${sharp.versions.sharp} (libvips ${sharp.versions.vips}) · ` +
        `output ${THUMB_SIZE}×${THUMB_SIZE} JPEG q${JPEG_QUALITY}`);
    console.log(copy ? '✍️  Mode: WRITE (thumb/<id>.jpg)' : '🧪 Mode: verify only — pass --copy to write');

    const missing = entries.filter((entry) => !fs.existsSync(path.join(sourceFolder, entry.file)));
    if (missing.length > 0) {
        console.error(`❌ ${missing.length} source file(s) are missing from ${sourceFolder}: ` +
            `${missing.map((entry) => entry.file).join(', ')}`);
        process.exit(1);
    }

    fs.mkdirSync(thumbFolder, { recursive: true });

    const written = [];
    const skipped = [];
    const failed = [];

    for (const entry of entries) {
        const source = path.join(sourceFolder, entry.file);
        const target = path.join(thumbFolder, `${entry.id}.jpg`);
        const targetName = path.relative(mediaDir, target).split(path.sep).join('/');

        if (fs.existsSync(target) && !force) {
            skipped.push({ id: entry.id, target: targetName });
            continue;
        }

        try {
            // An animated GIF is decoded as its first frame unless `animated: true`
            // is requested, which is exactly the still we want. `contain` keeps the
            // whole exercise visible; six of the sources are a few pixels off square
            // (652×675, 357×415, 928×1078 …) and get padded in white, the same
            // background the artwork and the dataset thumbs already use.
            const { data, info } = await sharp(source)
                .resize(THUMB_SIZE, THUMB_SIZE, { fit: 'contain', background: '#ffffff' })
                .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
                .toBuffer({ resolveWithObject: true });

            if (copy) fs.writeFileSync(target, data);

            written.push({
                id: entry.id,
                source: entry.file,
                target: targetName,
                sourceBytes: fs.statSync(source).size,
                thumbBytes: data.length,
                dimensions: `${info.width}×${info.height}`,
            });
        } catch (err) {
            failed.push({ id: entry.id, source: entry.file, error: err.message });
        }
    }

    console.log('');
    for (const item of written) {
        console.log(`   ✓ #${item.id} ${item.source} → ${item.target} ` +
            `${kb(item.sourceBytes)} → ${kb(item.thumbBytes)} (${item.dimensions})`);
    }
    for (const item of skipped) {
        console.log(`   · #${item.id} ${item.target} already exists (use --force to rebuild)`);
    }
    for (const item of failed) {
        console.error(`   ✗ #${item.id} ${item.source}: ${item.error}`);
    }

    const totalThumb = written.reduce((sum, item) => sum + item.thumbBytes, 0);
    const totalSource = written.reduce((sum, item) => sum + item.sourceBytes, 0);

    console.log('');
    if (written.length > 0) {
        console.log(`   ${written.length} thumb(s)${copy ? ' written' : ' built in memory'}: ` +
            `${kb(totalSource)} of source → ${kb(totalThumb)} ` +
            `(avg ${kb(totalThumb / written.length)} each)`);
    }
    if (skipped.length > 0) console.log(`   ${skipped.length} already present`);
    if (failed.length > 0) {
        console.error(`❌ ${failed.length} file(s) could not be converted — those rows keep thumb_file NULL.`);
        process.exit(1);
    }

    if (!copy) {
        console.log('ℹ️  Nothing written. Re-run with --copy to publish the thumbs into thumb/.');
    }
}

main().catch((err) => {
    console.error('❌ Unexpected failure:', err);
    process.exit(1);
});
