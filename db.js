// db.js
const { Pool, types } = require('pg');

// Force DATE types (OID 1082) to be returned as strings to avoid timezone conversion issues
types.setTypeParser(1082, (str) => str);

// TIMESTAMP WITHOUT TIME ZONE (OID 1114) carries no offset: the server stores
// whatever wall-clock time the session had (we pin the session to UTC below).
// node-postgres' default parser does `new Date(str)`, which interprets those
// naive values with the *Node process* timezone. On a UTC-4 machine a row saved
// as 21:35 UTC came back as 05:35Z the next day, so the app showed 1:35 AM.
// Read them as UTC instead — that is what the column actually holds.
const parseTimestampWithoutZone = (str) => {
  if (!str) return null;
  if (str === 'infinity') return Infinity;
  if (str === '-infinity') return -Infinity;

  // "2026-11-11 21:35:12.345678" -> "2026-11-11T21:35:12.345Z"
  const iso = str.includes('T') ? str : str.replace(' ', 'T');
  const withMillis = iso.replace(/(\.\d{3})\d+/, '$1');
  const hasZone = /([zZ]|[+-]\d{2}:?\d{2})$/.test(withMillis);

  const date = new Date(hasZone ? withMillis : `${withMillis}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
};

types.setTypeParser(1114, parseTimestampWithoutZone);

const pool = new Pool({
  // En producción usa DATABASE_URL, en desarrollo usa tu config local
  connectionString: process.env.DATABASE_URL || undefined,
  host: process.env.DATABASE_URL ? undefined : 'localhost',
  port: process.env.DATABASE_URL ? undefined : 5432,
  user: process.env.DATABASE_URL ? undefined : 'postgres',
  password: process.env.DATABASE_URL ? undefined : '9426242801',
  database: process.env.DATABASE_URL ? undefined : 'gym_training_app',
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

// Every pooled connection runs with TimeZone=UTC so that:
//   1. CURRENT_TIMESTAMP written into `timestamp without time zone` columns is
//      stored as UTC (Postgres converts it using the session timezone), which is
//      exactly what the parser above assumes when reading it back.
//   2. Comparisons like `created_at::date = CURRENT_DATE` stay stable.
// `client.query` is queued on the connection, so this always runs before the
// first business query of that client.
pool.on('connect', (client) => {
  client.query("SET TIME ZONE 'UTC'").catch((err) => {
    console.error('Error setting session time zone to UTC:', err.message);
  });
});

// Test connection
pool.connect((err, client, release) => {
  if (err) {
    return console.error('Error connecting to database:', err.stack);
  }
  console.log('✅ Connected to PostgreSQL database');
  release();
});

// Create tables
const createTables = async () => {
  const client = await pool.connect();

  try {
    await client.query('BEGIN');

    // Users table
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        email VARCHAR(255) UNIQUE NOT NULL,
        password VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL CHECK (role IN ('coach', 'trainee', 'admin')),
        age INTEGER,
        sex VARCHAR(20),
        phone VARCHAR(50),
        gym VARCHAR(255),
        notes TEXT,
        height FLOAT,
        weight FLOAT,
        profile_pic_url TEXT,
        subscription_status VARCHAR(50) DEFAULT 'active' CHECK (subscription_status IN ('active', 'inactive', 'trial')),
        status VARCHAR(50) DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'suspended')),
        is_verified BOOLEAN DEFAULT FALSE,
        training_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Additive upgrades for databases created before these columns existed:
    // per-user language used to render push notifications server-side.
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS language VARCHAR(5) DEFAULT 'es'`);
    // Email verification flag. Legacy databases added it without a default,
    // which left NULL rows that bypass the login gate; the column must exist
    // and default to FALSE for new rows (data normalisation lives in migration 017).
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_verified BOOLEAN DEFAULT FALSE`);

    // Training days for the "Rachas" streak (migrations/021_training_days.sql):
    // ISO weekdays 1 = Monday … 7 = Sunday. A day that is not listed there is a
    // rest day and never breaks the streak.
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS training_days SMALLINT[] NOT NULL DEFAULT '{1,2,3,4,5,6}'`);

    // Mood check-ins (migrations/025_mood_checkins.sql): coach-controlled switch
    // per trainee, default OFF. The rows themselves are created further down,
    // next to the other workout tables, because they reference workout_plans.
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS mood_checkin_enabled BOOLEAN NOT NULL DEFAULT FALSE`);

    // Referral programme + subscription bookkeeping columns. These were added to
    // the live database out of band; keeping them here means a fresh bootstrap
    // matches production (see migrations/018_referral_and_discounted_payments.sql).
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_code VARCHAR(20)`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES users(id) ON DELETE SET NULL`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS referral_discount_used BOOLEAN DEFAULT FALSE`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_comped BOOLEAN DEFAULT FALSE`);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code
        ON users(referral_code)
        WHERE referral_code IS NOT NULL
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by)`);

    // Payments ledger (migration 005) + first-month discount breakdown (018)
    await client.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id SERIAL PRIMARY KEY,
        coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        amount DECIMAL(10, 2) NOT NULL,
        tier VARCHAR(50) NOT NULL,
        status VARCHAR(50) DEFAULT 'succeeded',
        stripe_invoice_id VARCHAR(255),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`ALTER TABLE payments ADD COLUMN IF NOT EXISTS original_amount DECIMAL(10, 2)`);
    await client.query(`ALTER TABLE payments ADD COLUMN IF NOT EXISTS discount_amount DECIMAL(10, 2) DEFAULT 0`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_payments_coach_created ON payments(coach_id, created_at DESC)`);

    // Payouts ledger (migration 005)
    await client.query(`
      CREATE TABLE IF NOT EXISTS payouts (
        id SERIAL PRIMARY KEY,
        coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        amount DECIMAL(10, 2) NOT NULL,
        status VARCHAR(50) DEFAULT 'paid',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_payouts_coach_created ON payouts(coach_id, created_at DESC)`);

    // Referral earnings (migration 018)
    await client.query(`
      CREATE TABLE IF NOT EXISTS referral_earnings (
        id SERIAL PRIMARY KEY,
        referrer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        referred_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_referral_earnings_referrer ON referral_earnings(referrer_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_referral_earnings_referred ON referral_earnings(referred_user_id)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_referral_earnings_status ON referral_earnings(status)`);

    // Audit logs (migration 007) — required by admin audit endpoints
    await client.query(`
      CREATE TABLE IF NOT EXISTS audit_logs (
        id SERIAL PRIMARY KEY,
        admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        admin_name VARCHAR(255) NOT NULL DEFAULT 'System',
        admin_email VARCHAR(255) NOT NULL DEFAULT 'system@dupla.com',
        action_type VARCHAR(50) NOT NULL CHECK (action_type IN ('security', 'user_management', 'financial', 'system')),
        action_name VARCHAR(255) NOT NULL,
        details TEXT,
        target_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        ip_address VARCHAR(64),
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs(created_at DESC)`);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_audit_logs_action_type ON audit_logs(action_type)`);

    // Coach-Trainee relationship table
    await client.query(`
      CREATE TABLE IF NOT EXISTS coach_trainee (
        id SERIAL PRIMARY KEY,
        coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        trainee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        assigned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(coach_id, trainee_id)
      )
    `);

    // Coach invite links (shareable trainee signup links, UNRELATED to referral_code)
    await client.query(`
      CREATE TABLE IF NOT EXISTS coach_invites (
        id SERIAL PRIMARY KEY,
        code VARCHAR(12) UNIQUE NOT NULL,
        coach_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        expires_at TIMESTAMP,
        max_uses INTEGER,
        uses INTEGER NOT NULL DEFAULT 0,
        revoked BOOLEAN NOT NULL DEFAULT FALSE
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_coach_invites_coach ON coach_invites(coach_id)
    `);

    // Shared Sessions table (Co-op Workouts)
    await client.query(`
      CREATE TABLE IF NOT EXISTS shared_sessions (
        id SERIAL PRIMARY KEY,
        creator_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Workout plans table
    await client.query(`
      CREATE TABLE IF NOT EXISTS workout_plans (
        id SERIAL PRIMARY KEY,
        trainee_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        coach_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        shared_session_id INTEGER REFERENCES shared_sessions(id) ON DELETE SET NULL,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        scheduled_date DATE NOT NULL,
        status VARCHAR(50) DEFAULT 'assigned' CHECK (status IN ('assigned', 'in_progress', 'completed')),
        started_at TIMESTAMP,
        completed_at TIMESTAMP,
        overall_notes TEXT,
        rating INTEGER CHECK (rating >= 1 AND rating <= 5),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Exercises table
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercises (
        id SERIAL PRIMARY KEY,
        workout_plan_id INTEGER REFERENCES workout_plans(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        sets INTEGER NOT NULL,
        reps INTEGER NOT NULL,
        target_weight DECIMAL(10, 2) NOT NULL,
        weight_unit VARCHAR(10) DEFAULT 'kg',
        rest_time INTEGER,
        notes TEXT,
        exercise_order INTEGER NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Exercise logs table
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercise_logs (
        id SERIAL PRIMARY KEY,
        workout_plan_id INTEGER REFERENCES workout_plans(id) ON DELETE CASCADE,
        exercise_id INTEGER REFERENCES exercises(id) ON DELETE CASCADE,
        set_number INTEGER NOT NULL,
        reps_completed INTEGER NOT NULL,
        weight_used DECIMAL(10, 2) NOT NULL,
        weight_unit VARCHAR(10) DEFAULT 'kg',
        notes TEXT,
        completed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Exercise Library table (Static list of exercises)
    // `source` splits the original coach-facing catalog ('catalog') from the
    // imported exercises-dataset rows ('dataset'). The dataset columns mirror
    // migrations/009_exercise_dataset.sql so a fresh database is created with
    // the same shape the import expects.
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercise_library (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) UNIQUE NOT NULL,
        name_norm TEXT,
        muscle_category VARCHAR(50) NOT NULL,
        description TEXT,
        source VARCHAR(16) DEFAULT 'catalog',
        dataset_id VARCHAR(8),
        body_part VARCHAR(40),
        equipment VARCHAR(80),
        target_muscle VARCHAR(80),
        muscle_group VARCHAR(80),
        secondary_muscles JSONB DEFAULT '[]'::jsonb,
        gif_file TEXT,
        thumb_file TEXT,
        instructions_es TEXT,
        instructions_en TEXT,
        instruction_steps_es JSONB DEFAULT '[]'::jsonb,
        media_attribution VARCHAR(160),
        is_active BOOLEAN DEFAULT TRUE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS exercise_library_source_idx ON exercise_library (source)
    `);

    // Localised exercise names/instructions (migrations/016_exercise_translations.sql).
    // Kept here too so a fresh database created by this bootstrap already has the
    // tables the API reads; the migration remains the source of truth for
    // production upgrades, history triggers and the linker.
    await client.query(`
      CREATE OR REPLACE FUNCTION exercise_normalize_name(value TEXT)
      RETURNS TEXT LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
        SELECT btrim(regexp_replace(
                 translate(lower(COALESCE(value, '')),
                   'áàäâãéèëêíìïîóòöôõúùüûñçýÿ',
                   'aaaaaeeeeiiiiooooouuuuncyy'),
                 '[^a-z0-9]+', ' ', 'g'))
      $$
    `);
    await client.query(`
      ALTER TABLE exercise_library ADD COLUMN IF NOT EXISTS name_norm TEXT
    `);
    await client.query(`
      UPDATE exercise_library
         SET name_norm = exercise_normalize_name(name)
       WHERE name_norm IS DISTINCT FROM exercise_normalize_name(name)
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercise_translations (
        id SERIAL PRIMARY KEY,
        exercise_id INTEGER NOT NULL REFERENCES exercise_library(id) ON DELETE CASCADE,
        locale VARCHAR(5) NOT NULL,
        name VARCHAR(255) NOT NULL,
        name_norm TEXT,
        instructions TEXT,
        instruction_steps JSONB NOT NULL DEFAULT '[]'::jsonb,
        status VARCHAR(16) NOT NULL DEFAULT 'draft',
        source VARCHAR(32) DEFAULT 'manual',
        confidence VARCHAR(16),
        notes TEXT,
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (exercise_id, locale),
        CHECK (locale IN ('es', 'en')),
        CHECK (status IN ('draft', 'reviewed', 'published')),
        CHECK (confidence IS NULL OR confidence IN ('alta', 'media', 'baja'))
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS exercise_translations_exercise_locale_key
        ON exercise_translations (exercise_id, locale)
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS exercise_translations_locale_status_name_idx
        ON exercise_translations (locale, status, name_norm)
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercise_translation_history (
        id BIGSERIAL PRIMARY KEY,
        translation_id INTEGER REFERENCES exercise_translations(id) ON DELETE SET NULL,
        exercise_id INTEGER,
        locale VARCHAR(5),
        action VARCHAR(8) NOT NULL,
        name VARCHAR(255),
        instructions TEXT,
        status VARCHAR(16),
        source VARCHAR(32),
        confidence VARCHAR(16),
        notes TEXT,
        changed_by INTEGER,
        changed_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS exercise_translation_candidates (
        id SERIAL PRIMARY KEY,
        dataset_id VARCHAR(8),
        locale VARCHAR(5) NOT NULL DEFAULT 'es',
        name VARCHAR(255) NOT NULL,
        name_norm TEXT,
        notes TEXT,
        status VARCHAR(16) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITHOUT TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (locale IN ('es', 'en')),
        CHECK (status IN ('pending', 'accepted', 'rejected'))
      )
    `);
    await client.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS exercise_translation_candidates_dataset_locale_key
        ON exercise_translation_candidates (dataset_id, locale)
        WHERE dataset_id IS NOT NULL
    `);
    await client.query(`
      ALTER TABLE exercises ADD COLUMN IF NOT EXISTS exercise_library_id INTEGER
    `);
    await client.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'exercises_exercise_library_id_fkey'
        ) THEN
          ALTER TABLE exercises
            ADD CONSTRAINT exercises_exercise_library_id_fkey
            FOREIGN KEY (exercise_library_id) REFERENCES exercise_library(id)
            ON DELETE SET NULL;
        END IF;
      END $$
    `);
    await client.query(`
      CREATE INDEX IF NOT EXISTS exercises_exercise_library_id_idx
        ON exercises (exercise_library_id)
    `);

    // Unilateral (per-limb) prescriptions — migrations/019_unilateral_exercises.sql.
    // `reps` / `reps_completed` stay NOT NULL and hold the lower of the two sides,
    // so a database created here and one upgraded by the migration agree.
    await client.query(`
      ALTER TABLE exercise_library ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await client.query(`
      ALTER TABLE exercises ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE
    `);
    await client.query(`ALTER TABLE exercises ADD COLUMN IF NOT EXISTS reps_left INTEGER`);
    await client.query(`ALTER TABLE exercises ADD COLUMN IF NOT EXISTS reps_right INTEGER`);
    await client.query(`ALTER TABLE exercise_logs ADD COLUMN IF NOT EXISTS reps_left INTEGER`);
    await client.query(`ALTER TABLE exercise_logs ADD COLUMN IF NOT EXISTS reps_right INTEGER`);
    await client.query(`
      DO $$
      BEGIN
        IF to_regclass('public.template_exercises') IS NOT NULL THEN
          ALTER TABLE template_exercises
            ADD COLUMN IF NOT EXISTS is_unilateral BOOLEAN NOT NULL DEFAULT FALSE;
          ALTER TABLE template_exercises ADD COLUMN IF NOT EXISTS reps_left INTEGER;
          ALTER TABLE template_exercises ADD COLUMN IF NOT EXISTS reps_right INTEGER;
        END IF;
      END $$
    `);

    // Workout Templates table
    await client.query(`
      CREATE TABLE IF NOT EXISTS workout_templates (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        exercises JSONB NOT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Training Plans Templates table
    await client.query(`
      CREATE TABLE IF NOT EXISTS training_plans (
        id VARCHAR(255) PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        duration_weeks INTEGER DEFAULT 4,
        is_reusable BOOLEAN DEFAULT TRUE,
        program_folder_id INTEGER REFERENCES programs(id) ON DELETE SET NULL,
        schedule JSONB,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Foods table
    await client.query(`
      CREATE TABLE IF NOT EXISTS foods (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        type VARCHAR(100),
        carbs DECIMAL(10, 2) NOT NULL DEFAULT 0,
        fats DECIMAL(10, 2) NOT NULL DEFAULT 0,
        proteins DECIMAL(10, 2) NOT NULL DEFAULT 0,
        calories DECIMAL(10, 2) NOT NULL DEFAULT 0,
        serving_size DECIMAL(10, 2) NOT NULL DEFAULT 100,
        serving_unit VARCHAR(20) DEFAULT 'g',
        is_custom BOOLEAN DEFAULT FALSE,
        created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Meal Logs table
    await client.query(`
      CREATE TABLE IF NOT EXISTS meal_logs (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        food_id INTEGER REFERENCES foods(id) ON DELETE SET NULL,
        meal_type VARCHAR(50) NOT NULL CHECK (meal_type IN ('breakfast', 'lunch', 'dinner', 'snack')),
        serving_quantity DECIMAL(10, 2) NOT NULL DEFAULT 1,
        logged_date DATE NOT NULL DEFAULT CURRENT_DATE,
        logged_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        food_snapshot JSONB, -- Stores food data at time of logging in case food is deleted/changed
        notes TEXT
      )
    `);

    // Daily Nutrition Summary table
    await client.query(`
      CREATE TABLE IF NOT EXISTS daily_nutrition_summary (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        summary_date DATE NOT NULL,
        total_calories DECIMAL(10, 2) DEFAULT 0,
        total_carbs DECIMAL(10, 2) DEFAULT 0,
        total_fats DECIMAL(10, 2) DEFAULT 0,
        total_proteins DECIMAL(10, 2) DEFAULT 0,
        calorie_goal DECIMAL(10, 2),
        protein_goal DECIMAL(10, 2),
        carb_goal DECIMAL(10, 2),
        fat_goal DECIMAL(10, 2),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, summary_date)
      )
    `);

    // Mood check-ins (migration 025) — optional pre/post workout survey.
    await client.query(`
      CREATE TABLE IF NOT EXISTS mood_checkins (
        id SERIAL PRIMARY KEY,
        trainee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        workout_plan_id INTEGER NOT NULL REFERENCES workout_plans(id) ON DELETE CASCADE,
        phase VARCHAR(4) NOT NULL CHECK (phase IN ('pre', 'post')),
        score SMALLINT NOT NULL CHECK (score >= 1 AND score <= 5),
        note TEXT,
        checkin_date DATE NOT NULL DEFAULT CURRENT_DATE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (workout_plan_id, phase)
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS idx_mood_checkins_trainee_date ON mood_checkins (trainee_id, checkin_date DESC)`);

    // Notifications table
    await client.query(`
      CREATE TABLE IF NOT EXISTS notifications (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        title VARCHAR(255) NOT NULL,
        message TEXT NOT NULL,
        type VARCHAR(50) NOT NULL, -- e.g., 'system', 'workout_assigned', 'workout_completed'
        related_id INTEGER, -- ID of the related entity (workout_id, etc.)
        is_read BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Push Tokens table (for Expo Push Notifications)
    await client.query(`
      CREATE TABLE IF NOT EXISTS push_tokens (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        token VARCHAR(255) NOT NULL UNIQUE,
        device_type VARCHAR(50), -- 'ios', 'android', etc.
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        last_used_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);

    // Seed Exercise Library if empty
    const exerciseCount = await client.query('SELECT COUNT(*) FROM exercise_library');
    if (parseInt(exerciseCount.rows[0].count) === 0) {
      console.log('Seeding exercise library...');
      await client.query(`
        INSERT INTO exercise_library (name, muscle_category) VALUES
        ('Bench Press', 'Chest'),
        ('Incline Dumbbell Press', 'Chest'),
        ('Push Ups', 'Chest'),
        ('Squat', 'Legs'),
        ('Leg Press', 'Legs'),
        ('Deadlift', 'Back'),
        ('Pull Ups', 'Back'),
        ('Dumbbell Row', 'Back'),
        ('Overhead Press', 'Shoulders'),
        ('Lateral Raises', 'Shoulders'),
        ('Bicep Curls', 'Arms'),
        ('Tricep Extensions', 'Arms'),
        ('Plank', 'Core'),
        ('Crunches', 'Core')
      `);
    }

    // Insert default users
    await client.query(`
      INSERT INTO users (id, name, email, password, role, status, subscription_status, is_verified)
      VALUES 
        (1, 'Coach Mike', 'coach@gym.com', 'coach123', 'coach', 'active', 'active', TRUE),
        (2, 'John Trainee', 'john@gym.com', 'john123', 'trainee', 'active', 'inactive', TRUE),
        (3, 'Super Admin', 'admin@gymtrainer.com', 'admin123', 'admin', 'active', 'active', TRUE)
      ON CONFLICT (email) DO NOTHING
    `);

    // Reset sequence for users table
    await client.query(`
      SELECT setval('users_id_seq', (SELECT MAX(id) FROM users))
    `);

    await client.query('COMMIT');
    console.log('✅ Database tables created successfully');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Error creating tables:', err);
  } finally {
    client.release();
  }
};

// `createTables` used to run here on module load, which meant any script doing
// `require('./db')` — migrations, seeders, one-off checks — triggered DDL and
// data writes against whatever DATABASE_URL pointed at. It is now opt-in:
// `server.js` calls it once at boot, and scripts that need the schema first
// call `pool.createTables()` explicitly.
module.exports = pool;
module.exports.createTables = createTables;