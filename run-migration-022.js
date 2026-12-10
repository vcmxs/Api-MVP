// run-migration-022.js
//
// Applies migrations/022_merge_curl_femoral_lying.sql:
//
//   Merges the legacy catalog row "CURL FEMORAL" (id 16 in production, dataset
//   0586 = "lever lying leg curl") into "LEG CURL TUMBADO", which is the row the
//   coach actually writes in the plans. The surviving row inherits dataset 0586
//   and its GIF / thumbnail / taxonomy / Spanish instructions, every plan row
//   that pointed at the legacy row is re-pointed (and its name snapshot
//   rewritten), templates are renamed, a published Spanish translation names it
//   "Curl femoral tumbado en máquina", and the duplicate catalog row is deleted.
//
//   No history is lost: `exercise_logs` joins by `exercise_id`, never by name,
//   and the plan rows keep their ids. The runner proves it by comparing the
//   `exercise_logs` count of both catalog rows before and after the merge, and
//   refuses to commit if a single log disappears.
//
//   Before committing it writes backups/exercise_merge_022_<timestamp>.json with
//   the full legacy row, the re-pointed plan rows, the renamed templates and the
//   translations that were removed — that file is the exact rollback.
//
// Usage:
//   node run-migration-022.js                → DATABASE_URL (.env staging)
//   node run-migration-022.js --dry-run      → runs the merge and rolls back
//   node run-migration-022.js --production   → PRODUCTION_DATABASE_URL
//                                              (requires CONFIRM_PROD_MIGRATION=YES)

require('dotenv').config({ quiet: true });

const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const useProduction = process.argv.includes('--production');
const dryRun = process.argv.includes('--dry-run');

const BACKUP_DIR = path.join(__dirname, 'backups');

/** Surviving row: the name the plans already use. */
const KEEPER_NORM = 'leg curl tumbado';
/** Duplicate row: legacy catalog name that held the dataset payload. */
const LEGACY_NORM = 'curl femoral';

const ACCENTS = 'áàäâãéèëêíìïîóòöôõúùüûñçýÿ';
const PLAIN = 'aaaaaeeeeiiiiooooouuuuncyy';

/** Same contract as exercise_normalize_name() in migrations/016. */
function normalizeName(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[áàäâãéèëêíìïîóòöôõúùüûñçýÿ]/g, (char) => PLAIN[ACCENTS.indexOf(char)])
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function describeTarget(connectionString) {
    if (!connectionString) return 'not set';
    try {
        const parsed = new URL(connectionString);
        return `${parsed.hostname}:${parsed.port || '5432'}${parsed.pathname}`;
    } catch {
        return 'unparseable connection string';
    }
}

function resolveConnectionString() {
    if (!useProduction) {
        return process.env.DATABASE_URL || '';
    }

    if (String(process.env.CONFIRM_PROD_MIGRATION || '').toUpperCase() !== 'YES') {
        console.error('❌ --production requires CONFIRM_PROD_MIGRATION=YES in the environment.');
        process.exit(1);
    }

    return process.env.PRODUCTION_DATABASE_URL || '';
}

async function tableExists(client, table) {
    const result = await client.query('SELECT to_regclass($1) IS NOT NULL AS present', [`public.${table}`]);
    return result.rows[0].present;
}

/** Catalog rows involved, how much plan/log data hangs off each, and the totals. */
async function inspect(client) {
    const catalog = await client.query(
        `SELECT id, name, name_norm, dataset_id, source, muscle_category,
                gif_file, thumb_file, is_active
           FROM exercise_library
          WHERE COALESCE(name_norm, exercise_normalize_name(name)) = ANY($1::text[])
          ORDER BY id`,
        [[KEEPER_NORM, LEGACY_NORM]]
    );

    const ids = catalog.rows.map((row) => row.id);
    let usage = [];
    if (ids.length > 0) {
        const result = await client.query(
            `SELECT el.id,
                    COUNT(DISTINCT e.id)::int AS plan_rows,
                    COUNT(l.id)::int          AS logs
               FROM exercise_library el
               LEFT JOIN exercises e ON e.exercise_library_id = el.id
               LEFT JOIN exercise_logs l ON l.exercise_id = e.id
              WHERE el.id = ANY($1::int[])
              GROUP BY el.id`,
            [ids]
        );
        usage = result.rows;
    }

    let templates = { total: 0, legacy: 0 };
    if (await tableExists(client, 'template_exercises')) {
        const result = await client.query(
            `SELECT COUNT(*)::int AS total,
                    COUNT(*) FILTER (
                      WHERE exercise_normalize_name(name) = $2
                    )::int AS legacy
               FROM template_exercises
              WHERE exercise_normalize_name(name) = ANY($1::text[])`,
            [[KEEPER_NORM, LEGACY_NORM], LEGACY_NORM]
        );
        templates = result.rows[0];
    }

    const totals = await client.query(
        `SELECT (SELECT COUNT(*) FROM exercise_logs)::int AS logs,
                (SELECT COUNT(*) FROM exercises)::int     AS plan_rows`
    );

    return {
        catalog: catalog.rows,
        usage,
        templates,
        totals: totals.rows[0],
    };
}

function usageOf(state, id) {
    return state.usage.find((row) => row.id === id) || { plan_rows: 0, logs: 0 };
}

function rowOf(state, norm) {
    return state.catalog.find((row) => normalizeName(row.name_norm || row.name) === norm) || null;
}

function formatCatalog(state) {
    if (state.catalog.length === 0) return 'no catalog row matches the merge';
    return state.catalog
        .map((row) => {
            const usage = usageOf(state, row.id);
            return `   #${row.id} "${row.name}" dataset=${row.dataset_id || '—'} ` +
                `gif=${row.gif_file || '—'} plans=${usage.plan_rows} logs=${usage.logs}`;
        })
        .join('\n');
}

async function fetchCatalogRow(client, id) {
    const result = await client.query('SELECT * FROM exercise_library WHERE id = $1', [id]);
    return result.rows[0] || null;
}

/** Post-merge proof that the payload actually landed on the surviving row. */
async function describeSurvivor(client, id) {
    const result = await client.query(
        `SELECT el.id, el.name, el.dataset_id, el.body_part, el.equipment,
                el.target_muscle, el.muscle_category, el.gif_file, el.thumb_file,
                el.media_attribution,
                (el.instructions_es IS NOT NULL)                                       AS has_instructions_es,
                jsonb_array_length(COALESCE(el.instruction_steps_es, '[]'::jsonb))     AS steps,
                t.name   AS es_name,
                t.status AS es_status
           FROM exercise_library el
           LEFT JOIN exercise_translations t
                  ON t.exercise_id = el.id AND t.locale = 'es'
          WHERE el.id = $1`,
        [id]
    );
    return result.rows[0] || null;
}

/**
 * Everything needed to undo the merge, captured *before* the SQL runs:
 * the full legacy row, the plan rows that get re-pointed, the templates that
 * get renamed and the translations that get deleted.
 */
async function writeBackup(client, connectionString, before, keeper, legacy) {
    const planRows = await client.query(
        `SELECT e.id, e.workout_plan_id, e.name, e.exercise_library_id, e.exercise_order
           FROM exercises e
          WHERE e.exercise_library_id = $1
             OR (e.exercise_library_id IS NULL AND exercise_normalize_name(e.name) = $2)
          ORDER BY e.id`,
        [legacy.id, LEGACY_NORM]
    );

    let templates = { rows: [] };
    if (await tableExists(client, 'template_exercises')) {
        templates = await client.query(
            `SELECT * FROM template_exercises
              WHERE exercise_normalize_name(name) = $1
              ORDER BY id`,
            [LEGACY_NORM]
        );
    }

    let translations = { rows: [] };
    if (await tableExists(client, 'exercise_translations')) {
        translations = await client.query(
            `SELECT * FROM exercise_translations
              WHERE exercise_id = ANY($1::int[])
              ORDER BY exercise_id, locale`,
            [[legacy.id, keeper.id]]
        );
    }

    const keeperRow = await fetchCatalogRow(client, keeper.id);
    const legacyRow = await fetchCatalogRow(client, legacy.id);

    const payload = {
        migration: '022_merge_curl_femoral_lying',
        capturedAt: new Date().toISOString(),
        target: `${describeTarget(connectionString)}${useProduction ? ' (production)' : ' (staging)'}`,
        totalsBefore: before.totals,
        keeperBefore: keeperRow,
        legacy: legacyRow,
        planRows: planRows.rows,
        templates: templates.rows,
        translations: translations.rows,
        rollback: {
            insertLegacyRow:
                `INSERT INTO exercise_library (${Object.keys(legacyRow || {}).join(', ')}) ` +
                'VALUES (...);  -- see "legacy" above for the values',
            repointPlanRows: `UPDATE exercises SET exercise_library_id = ${legacy.id}, name = 'CURL FEMORAL' WHERE id = ANY(...);`,
            renameTemplates: `UPDATE template_exercises SET name = 'CURL FEMORAL' WHERE id = ANY(...);`,
            dropInsertedTranslation:
                `DELETE FROM exercise_translations WHERE exercise_id = ${keeper.id} AND source = 'manual';`,
            planRowIds: planRows.rows.map((row) => row.id),
            templateIds: templates.rows.map((row) => row.id),
        },
    };

    fs.mkdirSync(BACKUP_DIR, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(BACKUP_DIR, `exercise_merge_022_${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(payload, null, 2), 'utf8');
    return file;
}

async function migrate(client, connectionString) {
    console.log('🔄 Running Migration 022 (merge CURL FEMORAL → LEG CURL TUMBADO)...');
    console.log(`🎯 Target: ${describeTarget(connectionString)}${useProduction ? '  ⚠️  PRODUCTION' : '  (staging)'}`);
    if (dryRun) console.log('🧪 Dry run: the merge will be rolled back.');

    const before = await inspect(client);
    console.log('📊 Before:');
    console.log(formatCatalog(before));
    console.log(`   exercise_logs=${before.totals.logs} · exercises=${before.totals.plan_rows} · templates to rename=${before.templates.legacy}`);

    const keeper = rowOf(before, KEEPER_NORM);
    const legacy = rowOf(before, LEGACY_NORM);

    if (!keeper) {
        console.error(`❌ No catalog row normalising to "${KEEPER_NORM}" — refusing to touch the catalog.`);
        process.exitCode = 1;
        return;
    }

    if (!legacy) {
        console.log(`✅ Nothing to merge — "${LEGACY_NORM}" is already gone. Migration 022 is applied.`);
        return;
    }

    if (!legacy.gif_file) {
        console.log(`ℹ️  "${legacy.name}" has no gif_file, so the surviving row stays without one.`);
    }

    // The SQL fills empty columns with COALESCE, so a survivor that already
    // points at a *different* dataset would end up mixing two media payloads.
    // There is nothing sensible to guess here — a human has to decide.
    if (keeper.dataset_id && legacy.dataset_id && keeper.dataset_id !== legacy.dataset_id) {
        console.error(`❌ Both rows already point at a dataset (${keeper.dataset_id} vs ${legacy.dataset_id}) — ` +
            'refusing to merge two different media payloads. Resolve the pair manually.');
        process.exitCode = 1;
        return;
    }

    await client.query('BEGIN');

    try {
        const backupFile = dryRun ? null : await writeBackup(client, connectionString, before, keeper, legacy);

        const sqlFile = path.join(__dirname, 'migrations', '022_merge_curl_femoral_lying.sql');
        await client.query(fs.readFileSync(sqlFile, 'utf8'));

        const after = await inspect(client);
        console.log('📊 After:');
        console.log(formatCatalog(after));
        console.log(`   exercise_logs=${after.totals.logs} · exercises=${after.totals.plan_rows} · templates still carrying the old name=${after.templates.legacy}`);

        assertMerged(before, after, keeper, legacy);

        if (await tableExists(client, 'exercise_translations')) {
            const survivor = await describeSurvivor(client, keeper.id);
            console.log(`🔎 #${survivor.id} "${survivor.name}": dataset=${survivor.dataset_id || '—'} ` +
                `taxonomy=${survivor.body_part || '—'}/${survivor.equipment || '—'}/${survivor.target_muscle || '—'} ` +
                `gif=${survivor.gif_file || '—'} thumb=${survivor.thumb_file || '—'} ` +
                `instructions_es=${survivor.has_instructions_es ? 'yes' : 'no'} steps=${survivor.steps} ` +
                `es_name="${survivor.es_name || '—'}" (${survivor.es_status || '—'})`);

            if (!survivor.es_name || survivor.es_status !== 'published') {
                throw new Error('the Spanish name was not published on the surviving row — aborting');
            }
        }

        if (dryRun) {
            await client.query('ROLLBACK');
            console.log('🧪 Dry run: migration 022 rolled back.');
            return;
        }

        await client.query('COMMIT');
        console.log('✅ Migration 022 completed.');
        if (backupFile) console.log(`🗄️  Backup (rollback source): ${backupFile}`);
    } catch (err) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
        console.error('❌ Migration failed:', err.message);
        process.exitCode = 1;
    }
}

/**
 * The whole point of the merge is that nothing is lost, so verify it instead of
 * trusting the SQL: same totals, the surviving row now owns every log and plan
 * row both catalog rows had, no plan row points at a deleted catalog row, the
 * legacy name is gone and the payload actually moved.
 */
function assertMerged(before, after, keeper, legacy) {
    const expectedLogs = usageOf(before, keeper.id).logs + usageOf(before, legacy.id).logs;
    const expectedPlans = usageOf(before, keeper.id).plan_rows + usageOf(before, legacy.id).plan_rows;

    if (after.totals.logs !== before.totals.logs) {
        throw new Error(`exercise_logs went from ${before.totals.logs} to ${after.totals.logs} — aborting`);
    }
    if (after.totals.plan_rows !== before.totals.plan_rows) {
        throw new Error(`exercises went from ${before.totals.plan_rows} to ${after.totals.plan_rows} — aborting`);
    }
    if (usageOf(after, keeper.id).logs !== expectedLogs) {
        throw new Error(`surviving row holds ${usageOf(after, keeper.id).logs} log(s), expected ${expectedLogs} — aborting`);
    }
    if (usageOf(after, keeper.id).plan_rows !== expectedPlans) {
        throw new Error(`surviving row holds ${usageOf(after, keeper.id).plan_rows} plan row(s), expected ${expectedPlans} — aborting`);
    }
    if (rowOf(after, LEGACY_NORM)) {
        throw new Error('the legacy catalog row still exists after the merge — aborting');
    }
    if (after.templates.legacy > 0) {
        throw new Error(`${after.templates.legacy} template row(s) still carry the old name — aborting`);
    }
    if (after.templates.total !== before.templates.total) {
        throw new Error(`template rows for these names went from ${before.templates.total} to ${after.templates.total} — aborting`);
    }

    const survivor = rowOf(after, KEEPER_NORM);
    if (!survivor) throw new Error('the surviving catalog row disappeared — aborting');
    if (!keeper.gif_file && legacy.gif_file && !survivor.gif_file) {
        throw new Error(`"${survivor.name}" did not inherit the gif_file — aborting`);
    }
    if (!keeper.dataset_id && legacy.dataset_id && survivor.dataset_id !== legacy.dataset_id) {
        throw new Error(`"${survivor.name}" did not inherit dataset ${legacy.dataset_id} — aborting`);
    }

    console.log(`✅ Verified: ${expectedLogs} logged set(s) and ${expectedPlans} plan row(s) ` +
        `now live under "${survivor.name}" (id ${survivor.id}, gif=${survivor.gif_file || '—'})` +
        ` · ${before.templates.legacy} template row(s) renamed.`);
}

async function runMigration() {
    const connectionString = resolveConnectionString();
    if (!connectionString) {
        console.error('❌ No database connection string available for this target.');
        process.exit(1);
    }

    const pool = new Pool({
        connectionString,
        ssl: { rejectUnauthorized: false },
        max: 1,
        connectionTimeoutMillis: 15000,
    });

    let client;
    try {
        try {
            client = await pool.connect();
        } catch (err) {
            console.error(`❌ Could not connect to ${describeTarget(connectionString)}: ${err.message}`);
            console.error('ℹ️  Railway sleeps when idle — wake it, or run with --production.');
            process.exitCode = 1;
            return;
        }

        await migrate(client, connectionString);
    } finally {
        if (client) client.release();
        await pool.end();
    }
}

runMigration();

