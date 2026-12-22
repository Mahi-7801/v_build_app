const db = require('./db');

/**
 * Idempotent startup repair. Older databases predate the payments table and
 * the per-exercise sound column, so the API creates them automatically instead
 * of returning 500 errors until someone remembers to run a migration script.
 */

async function ensureColumn(table, column, definition, after) {
  try {
    // MariaDB does not accept a prepared placeholder in SHOW ... LIKE.
    // Both values are internal constants, so a literal is safe here.
    const rows = await db.query(`SHOW COLUMNS FROM \`${table}\` LIKE '${column}'`);
    if (!rows.length) {
      const afterSql = after ? ` AFTER \`${after}\`` : '';
      await db.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}${afterSql}`);
      return true;
    }
  } catch (e) {
    console.error(`[bootstrap] could not ensure ${table}.${column}:`, e.message);
  }
  return false;
}

async function ensurePaymentsTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id          BIGINT UNSIGNED NOT NULL,
        gateway          VARCHAR(24)   NOT NULL DEFAULT 'razorpay',
        product_id       VARCHAR(190)  NULL,
        order_id         VARCHAR(190)  NULL,
        payment_id       VARCHAR(190)  NULL,
        payment_link_id  VARCHAR(190)  NULL,
        method           VARCHAR(64)   NULL,
        status           VARCHAR(32)   NOT NULL DEFAULT 'created',
        amount           DECIMAL(10,2) NOT NULL DEFAULT 0,
        currency         VARCHAR(10)   NOT NULL DEFAULT 'INR',
        discount_percent INT           NOT NULL DEFAULT 0,
        points_at_purchase INT         NOT NULL DEFAULT 0,
        callback_token   VARCHAR(80)   NULL,
        created_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at       DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_payments_user (user_id, created_at),
        KEY idx_payments_status (status),
        KEY idx_payments_token (callback_token),
        KEY idx_payments_payment (payment_id),
        CONSTRAINT fk_payments_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (e) {
    console.error('[bootstrap] payments table:', e.message);
  }
}

async function ensureFeatureSuggestionsTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS feature_suggestions (
        id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id       BIGINT UNSIGNED NULL,
        features_json TEXT            NOT NULL,
        note          VARCHAR(500)    NULL,
        created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        KEY idx_fs_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (e) {
    console.error('[bootstrap] feature_suggestions table:', e.message);
  }
}

async function ensureUserDailyAiPlansTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS user_daily_ai_plans (
        id                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id              BIGINT UNSIGNED NOT NULL,
        plan_date            DATE            NOT NULL,
        day_number           INT             NOT NULL DEFAULT 1,
        home_feed_json       LONGTEXT        NULL,
        morning_json         LONGTEXT        NULL,
        evening_json         LONGTEXT        NULL,
        morning_checkin_json TEXT            NULL,
        day_feedback_json    TEXT            NULL,
        relief_alert_json    TEXT            NULL,
        morning_done         TINYINT(1)      NOT NULL DEFAULT 0,
        evening_done         TINYINT(1)      NOT NULL DEFAULT 0,
        morning_completed_at DATETIME        NULL,
        evening_completed_at DATETIME        NULL,
        missed_morning_sent  TINYINT(1)      NOT NULL DEFAULT 0,
        missed_evening_sent  TINYINT(1)      NOT NULL DEFAULT 0,
        created_at           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at           DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_user_daily_ai (user_id, plan_date),
        KEY idx_user_daily_date (user_id, plan_date),
        CONSTRAINT fk_daily_ai_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (e) {
    console.error('[bootstrap] user_daily_ai_plans table:', e.message);
  }
}

async function ensureUserOpenEventsTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS user_open_events (
        id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id      BIGINT UNSIGNED NOT NULL,
        local_date   DATE            NOT NULL,
        local_hour   TINYINT         NOT NULL,
        local_minute TINYINT         NOT NULL DEFAULT 0,
        slot         VARCHAR(16)     NOT NULL,
        event_type   VARCHAR(24)     NOT NULL DEFAULT 'app_open',
        created_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (id),
        UNIQUE KEY uq_open_user_date_hour (user_id, local_date, local_hour, event_type),
        KEY idx_open_user_date (user_id, local_date),
        CONSTRAINT fk_open_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (e) {
    console.error('[bootstrap] user_open_events table:', e.message);
  }
}

async function ensureWalkSessionsTable() {
  try {
    await db.query(`
      CREATE TABLE IF NOT EXISTS walk_sessions (
        id                     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        user_id                BIGINT UNSIGNED NOT NULL,
        walk_date              DATE            NOT NULL,
        started_at             DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP,
        duration_sec           INT             NOT NULL DEFAULT 0,
        distance_meters        INT             NOT NULL DEFAULT 0,
        target_distance_meters INT             NULL,
        steps                  INT             NOT NULL DEFAULT 0,
        calories               INT             NOT NULL DEFAULT 0,
        fat_grams              DECIMAL(6,2)    NOT NULL DEFAULT 0,
        avg_speed_kmh          DECIMAL(5,2)    NOT NULL DEFAULT 0,
        met_value              DECIMAL(4,2)    NOT NULL DEFAULT 3.50,
        walk_mode              VARCHAR(32)     NULL,
        analysis_json          LONGTEXT        NULL,
        PRIMARY KEY (id),
        KEY idx_walk_user_date (user_id, walk_date, started_at),
        CONSTRAINT fk_walk_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
  } catch (e) {
    console.error('[bootstrap] walk_sessions table:', e.message);
  }
}

async function bootstrap(opts = {}) {
  await ensurePaymentsTable();
  await ensureFeatureSuggestionsTable();
  await ensureUserDailyAiPlansTable();
  await ensureUserOpenEventsTable();
  await ensureWalkSessionsTable();
  await ensureColumn('exercises', 'audio_url', 'VARCHAR(512) NULL', 'lottie_path');
  for (const [col, def] of [
    ['focus_areas_json', 'TEXT NULL'],
    ['concerns_json', 'TEXT NULL'],
    ['health_conditions_json', 'TEXT NULL'],
    ['main_goal', 'VARCHAR(64) NULL'],
    ['motivation', 'VARCHAR(120) NULL'],
    ['pushup_level', 'VARCHAR(32) NULL'],
    ['activity_level', 'VARCHAR(64) NULL'],
    ['weekly_days', 'TINYINT NULL'],
    ['first_day_of_week', 'VARCHAR(16) NULL'],
    ['preferred_voice_lang', "VARCHAR(10) NOT NULL DEFAULT 'en'"],
    ['diet_type', 'VARCHAR(64) NULL'],
    ['eating_schedule_json', 'TEXT NULL'],
    ['bedtime_time', 'VARCHAR(16) NULL'],
    ['wake_time', 'VARCHAR(16) NULL'],
    ['intake_qa_json', 'LONGTEXT NULL'],
    ['ai_filter_profile_json', 'LONGTEXT NULL'],
    ['intake_complete', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['morning_time', "VARCHAR(8) NOT NULL DEFAULT '07:30'"],
    ['afternoon_enabled', 'TINYINT(1) NOT NULL DEFAULT 0'],
    ['afternoon_time', "VARCHAR(8) NOT NULL DEFAULT '14:00'"],
    ['evening_time', "VARCHAR(8) NOT NULL DEFAULT '18:30'"],
    ['tz_offset_min', 'SMALLINT NOT NULL DEFAULT -330'],
  ]) {
    await ensureColumn('user_settings', col, def, 'onboarding_complete');
  }

  // Uploaded profile photos use JPEG/PNG data URIs that exceed VARCHAR(512).
  try {
    const col = await db.one("SHOW COLUMNS FROM users LIKE 'avatar_url'");
    if (col && !/mediumtext|longtext/i.test(col.Type || '')) {
      await db.query('ALTER TABLE users MODIFY COLUMN avatar_url MEDIUMTEXT NULL');
      console.log('[bootstrap] users.avatar_url converted to MEDIUMTEXT');
    }
  } catch (e) { console.error('[bootstrap] users.avatar_url column:', e.message); }

  // Admin-defined workout categories need a free-text column.
  try {
    const col = await db.one("SHOW COLUMNS FROM workout_plans LIKE 'category'");
    if (col && /enum/i.test(col.Type || '')) {
      await db.query("ALTER TABLE workout_plans MODIFY COLUMN category VARCHAR(64) NOT NULL DEFAULT 'other'");
      console.log('[bootstrap] workout_plans.category converted to VARCHAR');
    }
  } catch (e) { console.error('[bootstrap] category column:', e.message); }

  // Support AI morning/evening reminder types and voice flags cleanly.
  await ensureColumn('reminders', 'voice_enabled', 'TINYINT(1) NOT NULL DEFAULT 1', 'enabled');
  try {
    const col = await db.one("SHOW COLUMNS FROM reminders LIKE 'reminder_type'");
    if (col && /enum/i.test(col.Type || '')) {
      await db.query("ALTER TABLE reminders MODIFY COLUMN reminder_type VARCHAR(32) NOT NULL DEFAULT 'daily'");
      console.log('[bootstrap] reminders.reminder_type converted to VARCHAR');
    }
  } catch (e) { console.error('[bootstrap] reminders.reminder_type column:', e.message); }

  // Support details can be longer than the original VARCHAR(255).
  try {
    const col = await db.one("SHOW COLUMNS FROM app_config LIKE 'value'");
    if (col && /varchar/i.test(col.Type || '')) {
      await db.query('ALTER TABLE app_config MODIFY COLUMN value TEXT NOT NULL');
      console.log('[bootstrap] app_config.value converted to TEXT');
    }
  } catch (e) { console.error('[bootstrap] app_config column:', e.message); }

  // Seed settings rows used by the admin panel.
  for (const [key, value] of [
    ['points_target', '5000'],
    ['pro_discount_percent', '40'],
    ['pro_price_cents', '2999'],
    ['payment_currency', 'INR'],
    ['support_email', 'support@vbuild.app'],
    ['support_address', ''],
    ['support_phone', ''],
    ['latest_app_version', ''],
    ['app_update_url', ''],
  ]) {
    try {
      await db.query('INSERT IGNORE INTO app_config (config_key, value) VALUES (?, ?)', [key, value]);
    } catch { /* table may not exist yet */ }
  }

  // Ensure read-hot query indexes exist.
  for (const [table, idx, cols] of [
    ['workout_plans', 'idx_plans_sort', 'sort_order, id'],
    ['workout_plan_items', 'idx_wpi_plan_seq', 'plan_id, sequence'],
    ['exercise_tips', 'idx_tips_ex_lang', 'exercise_id, lang'],
    ['workout_sessions', 'idx_ws_user_status_start', 'user_id, status, started_at'],
  ]) {
    try {
      const existing = await db.query(`SHOW INDEX FROM \`${table}\` WHERE Key_name = '${idx}'`);
      if (!existing.length) {
        await db.query(`CREATE INDEX \`${idx}\` ON \`${table}\` (${cols})`);
      }
    } catch { /* ignore if table does not exist yet */ }
  }

  if (!opts.skipContentSync) {
    await ensureMissingWorkoutsAndLists();
  }
}

const MISSING_EXPLORE_PLANS = [
  {
    exploreId: 44,
    code: 'plank_challenge',
    name: 'Plank Challenge',
    description: 'Build a rock-solid core with progressive plank variations over 7 focused days.',
    category: 'challenge',
    level: 2,
    days: [
      { dayIndex: 1, name: 'Day 1 · Foundation', actions: [15, 454, 3, 29, 35, 48, 144] },
      { dayIndex: 2, name: 'Day 2 · Core Hold', actions: [15, 3, 29, 35, 66, 48, 144] },
      { dayIndex: 3, name: 'Day 3 · Hip Control', actions: [15, 3, 378, 29, 35, 90, 144] },
      { dayIndex: 4, name: 'Day 4 · Active Stability', actions: [15, 66, 3, 12, 29, 35, 198] },
      { dayIndex: 5, name: 'Day 5 · Spider & Lift', actions: [15, 495, 3, 90, 378, 48, 144] },
      { dayIndex: 6, name: 'Day 6 · Endurance', actions: [15, 3, 66, 495, 29, 35, 12, 144] },
      { dayIndex: 7, name: 'Day 7 · Challenge Finale', actions: [15, 3, 378, 90, 495, 29, 35, 198, 144] },
    ],
    timeSec: 35,
    restSec: 15,
  },
  {
    exploreId: 50,
    code: 'full_body_stretching',
    name: 'Full body stretching',
    description: 'Relax your body and improve range of motion across every major muscle group.',
    category: 'stretch',
    level: 1,
    actions: [141, 143, 155, 198, 196, 197, 218, 219, 201, 202, 222, 144],
    timeSec: 30,
    restSec: 10,
  },
  {
    exploreId: 51,
    code: 'upper_body_stretching',
    name: 'Upper body stretching',
    description: 'Stretch your arms, shoulders, chest and upper back to restore flexibility.',
    category: 'stretch',
    level: 1,
    actions: [61, 136, 143, 155, 203, 204, 268, 269, 141, 198, 144],
    timeSec: 30,
    restSec: 10,
  },
  {
    exploreId: 52,
    code: 'neck_shoulder_relief',
    name: 'Neck & shoulder tension relief',
    description: 'Loosen tight neck and shoulder muscles and ease daily desk tension.',
    category: 'stretch',
    level: 1,
    actions: [61, 258, 155, 184, 185, 191, 263, 287, 143, 141, 144],
    timeSec: 35,
    restSec: 10,
  },
  {
    exploreId: 53,
    code: 'back_stretching_7',
    name: 'Back stretching 7 min',
    description: 'Relax stiff back muscles, improve spinal mobility and help prevent back strain.',
    category: 'stretch',
    level: 1,
    actions: [141, 198, 196, 197, 259, 260, 181, 182, 144],
    timeSec: 35,
    restSec: 10,
  },
  {
    exploreId: 55,
    code: 'morning_warm_up',
    name: 'Morning warm up',
    description: 'Wake up with energy and mobilize your joints so your body is primed for the day.',
    category: 'stretch',
    level: 1,
    actions: [15, 61, 258, 120, 141, 198, 21, 33, 143],
    timeSec: 30,
    restSec: 10,
  },
  {
    exploreId: 56,
    code: 'sleepy_time_stretching',
    name: 'Sleepy time stretching',
    description: 'Gentle evening stretches to release tension and prepare for restful sleep.',
    category: 'stretch',
    level: 1,
    actions: [144, 141, 222, 259, 260, 196, 197, 181, 182, 198],
    timeSec: 35,
    restSec: 10,
  },
  {
    exploreId: 57,
    code: 'lower_body_stretching_7',
    name: 'Lower body stretching 7 min',
    description: 'Stretch tight hips, quads, hamstrings and calves for smooth recovery.',
    category: 'stretch',
    level: 1,
    actions: [129, 218, 219, 201, 202, 222, 259, 260, 144],
    timeSec: 35,
    restSec: 10,
  },
  {
    exploreId: 59,
    code: 'knee_pain_relief',
    name: 'Knee pain relief',
    description: 'Low-impact stretches and gentle stability drills to support and ease sore knees.',
    category: 'stretch',
    level: 1,
    actions: [218, 219, 201, 202, 70, 82, 73, 74, 36, 48],
    timeSec: 35,
    restSec: 15,
  },
  {
    exploreId: 70,
    code: 'shoulder_tension_relief',
    name: 'Shoulder tension relief',
    description: 'Relieve shoulder stiffness and improve overhead mobility anywhere.',
    category: 'stretch',
    level: 1,
    actions: [155, 61, 136, 192, 193, 203, 204, 301, 143],
    timeSec: 35,
    restSec: 10,
  },
  {
    exploreId: 71,
    code: 'lower_back_pain_relief',
    name: 'Lower back pain relief',
    description: 'Simple, controlled stretches to ease lower back tightness and support posture.',
    category: 'stretch',
    level: 1,
    actions: [141, 48, 259, 260, 196, 197, 198, 168, 144],
    timeSec: 40,
    restSec: 15,
  },
  {
    exploreId: 94,
    code: 'stamina_core_pelvic',
    name: 'Last longer in bed',
    description: 'Strengthen pelvic floor, glute and core endurance for better stamina.',
    category: 'full_body',
    level: 2,
    actions: [48, 493, 3, 29, 35, 179, 180, 1, 144],
    timeSec: 40,
    restSec: 15,
  },
  {
    exploreId: 99,
    code: 'before_workout_warmup',
    name: 'Before workout warmup',
    description: 'Essential 3-minute dynamic warm-up to raise heart rate and prep every joint.',
    category: 'stretch',
    level: 1,
    actions: [15, 61, 258, 33, 87, 143],
    timeSec: 25,
    restSec: 5,
  },
  {
    exploreId: 106,
    code: 'beginner_core_workout',
    name: 'Beginner core workout',
    description: 'Beginner-friendly plank and core sequence that builds strength safely.',
    category: 'abs',
    level: 1,
    actions: [0, 3, 454, 48, 7, 127, 1, 198],
    timeSec: 35,
    restSec: 15,
  },
  {
    code: 'arm_toner_no_pushup',
    sortOrder: 201,
    name: 'Arms - Tone & Sculpt (No Jumping)',
    description: 'Sculpt biceps, triceps and upper arms with joint-friendly toning moves.',
    category: 'arms',
    level: 1,
    actions: [64, 128, 62, 61, 136, 17, 65, 185, 62, 155],
    timeSec: 35,
    restSec: 10,
  },
  {
    code: 'arm_bicep_tricep_burn',
    sortOrder: 202,
    name: 'Arms - Biceps & Forearm Tone',
    description: 'Targeted arm toning, punches and upper sculpt without jumping or floor push-ups.',
    category: 'arms',
    level: 1,
    actions: [64, 128, 62, 65, 185, 184, 62, 64, 128],
    timeSec: 35,
    restSec: 10,
  },
  {
    code: 'full_body_fat_burn_daily',
    sortOrder: 203,
    name: 'Full Body Fat Burn',
    description: 'Complete full-body fat burning circuit across upper body, core and legs.',
    category: 'full_body',
    level: 1,
    actions: [15, 33, 21, 17, 0, 127, 48, 3, 143],
    timeSec: 35,
    restSec: 10,
  },
  {
    code: 'full_body_low_impact',
    sortOrder: 204,
    name: 'Full Body Low Impact (No Jumping)',
    description: 'Joint-safe full-body toning covering arms, core, glutes and legs with zero jumping.',
    category: 'full_body',
    level: 1,
    actions: [64, 62, 17, 48, 0, 127, 70, 82, 141],
    timeSec: 35,
    restSec: 10,
  },
  {
    code: 'chest_beginner_home',
    sortOrder: 205,
    name: 'Chest & Pecs Tone (Beginner)',
    description: 'Strengthen and shape chest and pec muscles safely at home without jumping.',
    category: 'chest',
    level: 1,
    actions: [64, 17, 28, 34, 65, 185, 143, 144],
    timeSec: 35,
    restSec: 10,
  },
  {
    code: 'intermediate_low_impact_flow',
    sortOrder: 206,
    name: 'Intermediate Keep Fit & Core (Low Impact · 16 min)',
    description: 'Joint-safe intermediate total toning circuit with zero jumping or high-impact stress.',
    category: 'full_body',
    level: 2,
    actions: [64, 128, 62, 17, 65, 48, 127, 70, 82, 185, 184, 64, 128, 141, 198, 143, 144],
    timeSec: 45,
    restSec: 12,
  },
  {
    code: 'arms_resistance_equip_tone',
    sortOrder: 207,
    name: 'Arms & Resistance Tone (With Equipment · 16 min)',
    description: 'Targeted bicep, shoulder and upper resistance routine — suitable with light dumbbells or water bottles.',
    category: 'arms',
    level: 2,
    actions: [64, 128, 62, 65, 185, 184, 64, 128, 62, 65, 185, 184, 155, 143, 144],
    timeSec: 50,
    restSec: 15,
  },
  {
    code: 'fat_burn_low_impact_16',
    sortOrder: 208,
    name: 'Fat Burn Low Impact (No Jumping · 16 min)',
    description: 'Steady low-impact fat burn workout safe for joints, blood pressure and active recovery.',
    category: 'hiit',
    level: 2,
    actions: [64, 62, 128, 48, 127, 70, 82, 65, 185, 48, 127, 64, 62, 141, 143, 144],
    timeSec: 45,
    restSec: 15,
  },
];

async function ensureMissingWorkoutsAndLists() {
  try {
    const exRows = await db.query('SELECT id, action_id FROM exercises');
    const byAction = new Map(exRows.map((r) => [Number(r.action_id), Number(r.id)]));
    if (!byAction.size) return;

    for (const spec of MISSING_EXPLORE_PLANS) {
      const daysSpec = spec.days || [{ dayIndex: 1, name: 'Day 1', actions: spec.actions }];
      const firstActions = daysSpec[0].actions.filter((a) => byAction.has(a));
      if (!firstActions.length) continue;

      const dayDuration = firstActions.length * (spec.timeSec + spec.restSec);
      let plan = await db.one('SELECT id, total_exercises FROM workout_plans WHERE code = ?', [spec.code]);
      if (!plan) {
        const res = await db.query(
          `INSERT INTO workout_plans (code, name, description, category, level, duration_sec, total_exercises, is_pro, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [spec.code, spec.name, spec.description, spec.category, spec.level, dayDuration, firstActions.length, spec.sortOrder || spec.exploreId || 200]
        );
        plan = { id: res.insertId, total_exercises: firstActions.length };
      }

      for (const daySpec of daysSpec) {
        const validActions = daySpec.actions.filter((a) => byAction.has(a));
        if (!validActions.length) continue;

        let dayRow = await db.one(
          'SELECT id FROM workout_plan_days WHERE plan_id = ? AND day_index = ?',
          [plan.id, daySpec.dayIndex]
        );
        if (!dayRow) {
          const dRes = await db.query(
            'INSERT INTO workout_plan_days (plan_id, day_index, name) VALUES (?, ?, ?)',
            [plan.id, daySpec.dayIndex, daySpec.name]
          );
          dayRow = { id: dRes.insertId };
        }

        const countRow = await db.one(
          'SELECT COUNT(*) AS n FROM workout_plan_items WHERE plan_id = ? AND day_id = ?',
          [plan.id, dayRow.id]
        );
        if (Number(countRow?.n || 0) === 0) {
          for (let idx = 0; idx < validActions.length; idx++) {
            const aid = validActions[idx];
            await db.query(
              `INSERT INTO workout_plan_items (plan_id, day_id, sequence, action_id, exercise_id, time_sec, rest_sec, rounds)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1)`,
              [plan.id, dayRow.id, idx + 1, aid, byAction.get(aid), spec.timeSec, spec.restSec]
            );
          }
        }
      }

      if (Number(plan.total_exercises || 0) === 0) {
        await db.query(
          'UPDATE workout_plans SET duration_sec = ?, total_exercises = ? WHERE id = ?',
          [dayDuration, firstActions.length, plan.id]
        );
      }

      if (spec.exploreId) {
        await db.query(
          "UPDATE explore_workouts SET plan_code = ? WHERE id = ? AND (plan_code IS NULL OR plan_code = '')",
          [spec.code, spec.exploreId]
        );
      }
    }

    // Force-sync curated distinct plans so headings (Morning warm up vs Full Body Fat Burn,
    // NO JUMPING, NO CRUNCH, NO PUSH-UPS, 4-move/3-exercise specials, etc.) never share
    // overlapping or repeated exercise sequences.
    const CURATED_DISTINCT_PLANS = [
      {
        exploreId: 55,
        code: 'morning_warm_up',
        name: 'Morning warm up',
        description: 'Gentle morning mobility flow to wake up joints, spine & calves with zero fatigue.',
        category: 'stretch',
        level: 1,
        timeSec: 30,
        restSec: 10,
        actions: [258, 136, 192, 263, 141, 195, 129, 201, 202, 198],
      },
      {
        exploreId: 99,
        code: 'before_workout_warmup',
        name: 'Before workout warmup',
        description: 'Quick dynamic joint & flexibility prep before strength or cardio sessions.',
        category: 'stretch',
        level: 1,
        timeSec: 30,
        restSec: 8,
        actions: [61, 128, 287, 155, 259, 260, 218, 219],
      },
      {
        exploreId: 59,
        code: 'knee_pain_relief',
        name: 'Knee pain relief',
        description: 'Zero-impact quad, calf & hip mobility sequence designed to comfort sore knees.',
        category: 'stretch',
        level: 1,
        timeSec: 35,
        restSec: 10,
        actions: [218, 219, 201, 202, 259, 260, 222, 70, 82, 48],
      },
      {
        exploreId: 71,
        code: 'lower_back_pain_relief',
        name: 'Lower back pain relief',
        description: 'Decompress stiff lumbar muscles with floor twists and pelvic tilt mobility.',
        category: 'stretch',
        level: 1,
        timeSec: 35,
        restSec: 10,
        actions: [141, 48, 259, 260, 196, 197, 181, 182, 198, 144],
      },
      {
        code: 'arm_toner_no_pushup',
        name: 'Arms - Tone & Sculpt (No Jumping)',
        description: 'Sculpt triceps, biceps & shoulders with standing raises, punches & rhomboid pulls.',
        category: 'arms',
        level: 1,
        timeSec: 35,
        restSec: 12,
        actions: [64, 128, 62, 264, 61, 136, 192, 185, 287, 155],
      },
      {
        code: 'arm_bicep_tricep_burn',
        name: 'Arms - Biceps & Forearm Tone',
        description: 'Targeted curls, hooks & arm stretches to tone biceps and forearms cleanly.',
        category: 'arms',
        level: 1,
        timeSec: 35,
        restSec: 12,
        actions: [64, 128, 62, 264, 266, 267, 272, 273, 268, 269],
      },
      {
        code: 'intermediate_low_impact_flow',
        name: 'Intermediate Keep Fit & Core (Low Impact · 16 min)',
        description: 'Unique full-body low-impact flow combining standing toning, core & recovery stretches.',
        category: 'full_body',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [64, 128, 62, 17, 65, 48, 127, 70, 82, 185, 184, 588, 589, 141, 198, 143, 144],
      },
      {
        code: 'arms_resistance_equip_tone',
        name: 'Arms & Resistance Tone (With Equipment · 16 min)',
        description: 'Full 15-move arm, shoulder & upper-back resistance progression.',
        category: 'arms',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [64, 128, 62, 264, 187, 185, 184, 193, 263, 266, 267, 203, 204, 155, 143],
      },
      {
        code: 'fat_burn_low_impact_16',
        name: 'Fat Burn Low Impact (No Jumping · 16 min)',
        description: 'Sustained zero-jump fat burning sequence protecting knees and ankles.',
        category: 'hiit',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [62, 264, 64, 128, 192, 48, 493, 70, 82, 50, 51, 127, 588, 589, 141, 144],
      },
      {
        exploreId: 48,
        code: 'lose_fat_no_jumping',
        name: 'Lose fat (NO JUMPING!)',
        description: 'High-calorie no-jumping fat burner without impact on your joints.',
        category: 'hiit',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [62, 264, 192, 120, 21, 223, 48, 493, 127, 588, 589, 3, 141],
      },
      {
        exploreId: 69,
        code: 'abs_no_crunch',
        name: 'Abs workout (NO CRUNCH!)',
        description: '100% crunch-free core sculpting using planks, leg raises & heel touches.',
        category: 'abs',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [3, 454, 29, 35, 66, 90, 378, 1, 125, 127, 48, 144],
      },
      {
        exploreId: 42,
        code: 'only_4_moves_abs',
        name: 'ONLY 4 moves for abs',
        description: 'Exactly 4 proven compound ab movements for deep core activation.',
        category: 'abs',
        level: 1,
        timeSec: 45,
        restSec: 20,
        actions: [0, 1, 7, 3],
      },
      {
        exploreId: 175,
        code: 'three_exercises_belly_fat',
        name: '3 EXERCISES lose belly fat',
        description: '3 focused core-burn movements targeting waist stability and fat loss.',
        category: 'abs',
        level: 1,
        timeSec: 45,
        restSec: 20,
        actions: [12, 8, 378],
      },
      {
        exploreId: 46,
        code: 'arm_no_pushups',
        name: 'Arm workout (NO PUSH-UPS!)',
        description: 'Tone biceps, triceps & shoulders completely push-up free and wrist-friendly.',
        category: 'arms',
        level: 1,
        timeSec: 35,
        restSec: 12,
        actions: [61, 258, 136, 64, 128, 62, 264, 192, 187, 266, 267, 203, 204],
      },
      {
        exploreId: 33,
        code: 'leg_no_jumping',
        name: 'Leg workout (NO JUMPING!)',
        description: 'Sculpt quads, hamstrings, calves & glutes with zero jumping impact.',
        category: 'legs',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [21, 55, 24, 88, 22, 48, 47, 49, 50, 51, 220, 218, 219],
      },
      {
        exploreId: 37,
        code: 'seven_min_butt',
        name: '7 min butt workout',
        description: 'Quick 7-minute targeted glute lift, bridge & kickback routine.',
        category: 'legs',
        level: 1,
        timeSec: 35,
        restSec: 10,
        actions: [48, 493, 52, 47, 49, 50, 51, 91, 92, 222],
      },
      {
        exploreId: 36,
        code: 'inner_thigh_challenge',
        name: 'Intense inner thigh challenge',
        description: 'Focused adductor & lower-body toning with plie squats & leg lifts.',
        category: 'legs',
        level: 2,
        timeSec: 35,
        restSec: 15,
        actions: [55, 223, 22, 27, 70, 82, 76, 78, 80, 83, 129, 222],
      },
      {
        exploreId: 40,
        code: 'butt_blaster_challenge',
        name: 'Butt blaster challenge',
        description: 'Glute-max hypertrophy sequence using split squats, bridges & kickbacks.',
        category: 'legs',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [55, 31, 32, 43, 44, 261, 262, 493, 52, 53, 198],
      },
      {
        exploreId: 30,
        code: 'tabata_4_min',
        name: '4 MIN Tabata',
        description: 'Ultra-short all-out 4-minute Tabata metabolic conditioning burst.',
        category: 'hiit',
        level: 2,
        timeSec: 20,
        restSec: 10,
        actions: [15, 26, 12, 40, 33, 3, 8, 198],
      },
      {
        exploreId: 31,
        code: 'burn_100_calories',
        name: 'Burn 100 calories',
        description: 'Continuous calorie-TORCH circuit mixing skipping, kicks & squats.',
        category: 'hiit',
        level: 2,
        timeSec: 40,
        restSec: 12,
        actions: [275, 87, 358, 223, 23, 178, 378, 43, 44, 144],
      },
      {
        exploreId: 67,
        code: 'fat_burning_hiit',
        name: 'Fat burning HIIT',
        description: 'Explosive interval fat burner cycling compound push, squat & core bursts.',
        category: 'hiit',
        level: 2,
        timeSec: 35,
        restSec: 15,
        actions: [275, 26, 40, 42, 407, 495, 22, 445, 446, 198],
      },
      {
        exploreId: 183,
        code: 'hiit_7_min_fat_burn',
        name: '7 min HIIT fat burning',
        description: 'Beginner-friendly 7-minute HIIT cardio & full-body toner.',
        category: 'hiit',
        level: 1,
        timeSec: 30,
        restSec: 15,
        actions: [15, 33, 34, 21, 12, 8, 48, 141],
      },
      {
        exploreId: 75,
        code: 'belly_fat_hiit_beg',
        name: 'Belly fat burner HIIT beginner',
        description: 'Beginner HIIT core sequence targeting abdominal fat reduction.',
        category: 'hiit',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [33, 12, 0, 7, 125, 127, 454, 565, 196, 197],
      },
      {
        exploreId: 76,
        code: 'belly_fat_hiit_int',
        name: 'Belly fat burner HIIT intermediate',
        description: 'Intermediate core-focused interval blast for stubborn belly fat.',
        category: 'hiit',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [15, 12, 8, 407, 541, 178, 312, 378, 495, 198],
      },
      {
        exploreId: 77,
        code: 'belly_fat_hiit_adv',
        name: 'Belly fat burner HIIT advanced',
        description: 'Advanced high-intensity core & full-body calorie incinerator.',
        category: 'hiit',
        level: 3,
        timeSec: 45,
        restSec: 15,
        actions: [26, 12, 194, 445, 446, 312, 495, 565, 378, 144],
      },
      {
        exploreId: 49,
        code: 'body_calorie_burner_20',
        name: '20 min body calorie burner',
        description: 'Extended full-body conditioning challenge for peak caloric output.',
        category: 'hiit',
        level: 3,
        timeSec: 45,
        restSec: 15,
        actions: [275, 26, 40, 23, 31, 32, 358, 194, 495, 45, 46, 141],
      },
      {
        exploreId: 372,
        code: 'stay_in_shape_home',
        name: 'Stay in shape at home',
        description: 'Balanced everyday home conditioning for steady tone, posture & stamina.',
        category: 'full_body',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [64, 21, 34, 48, 454, 127, 588, 589, 141, 143],
      },
      {
        exploreId: 375,
        code: 'immunity_booster_home',
        name: 'Immunity booster at home',
        description: 'Circulation-boosting mobility, light cardio & breathing movements for daily vitality.',
        category: 'full_body',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [258, 136, 33, 17, 192, 195, 263, 259, 260, 144],
      },
      {
        exploreId: 376,
        code: 'athletes_choice_home',
        name: "Athletes' choice at home",
        description: 'Athletic explosive power, agility lunges & rotational core drills.',
        category: 'full_body',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [87, 358, 43, 44, 42, 7, 312, 90, 274, 181, 182],
      },
      {
        exploreId: 377,
        code: 'band_workout_home',
        name: 'Band workout at home',
        description: 'Controlled upper & glute resistance movements ideal with or without bands.',
        category: 'arms',
        level: 1,
        timeSec: 40,
        restSec: 15,
        actions: [185, 184, 263, 287, 191, 266, 267, 50, 51, 155],
      },
      {
        exploreId: 378,
        code: 'dumbbell_workout_home',
        name: 'Dumbbell workout at home',
        description: 'Full resistance-ready upper & lower compound shaping moves.',
        category: 'arms',
        level: 2,
        timeSec: 40,
        restSec: 15,
        actions: [272, 273, 270, 271, 187, 193, 75, 85, 223, 203, 204],
      },
      {
        exploreId: 45,
        code: 'lose_arm_fat_7',
        name: '7 min lose arm fat',
        description: 'Focused high-rep upper arm toning to tighten triceps & biceps quickly.',
        category: 'arms',
        level: 1,
        timeSec: 30,
        restSec: 10,
        actions: [61, 258, 136, 18, 63, 192, 62, 187, 203, 204],
      },
      {
        exploreId: 108,
        code: 'beginner_push_up',
        name: 'Beginner push up',
        description: 'Step-by-step push-up progression from wall to incline & knee push-ups.',
        category: 'chest',
        level: 1,
        timeSec: 35,
        restSec: 20,
        actions: [64, 17, 28, 34, 69, 65, 186, 143, 144],
      },
      {
        exploreId: 41,
        code: 'abs_7_min_classic',
        name: '7 min abs workout',
        description: 'Fast 7-minute abdominal sculpt hitting upper, lower & side core.',
        category: 'abs',
        level: 1,
        timeSec: 30,
        restSec: 10,
        actions: [0, 4, 127, 8, 7, 1, 3, 198],
      },
      {
        exploreId: 72,
        code: 'killer_core_hiit_beg',
        name: 'Killer core HIIT beginner',
        description: 'Core intervals balancing planks, crunches & lumbar release.',
        category: 'abs',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [454, 12, 0, 173, 174, 562, 563, 196, 197],
      },
      {
        exploreId: 81,
        code: 'vcut_abs_sculpt',
        name: 'Ripped v-cut abs sculpting',
        description: 'Oblique & lower-ab definition focusing on leg raises and twists.',
        category: 'abs',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [1, 125, 236, 541, 178, 588, 589, 29, 35, 198],
      },
      {
        exploreId: 84,
        code: 'man_boobs_hiit_beg',
        name: 'Get rid of man boobs HIIT',
        description: 'Chest-tightening HIIT mixing fat-burning jacks with targeted press progressions.',
        category: 'chest',
        level: 1,
        timeSec: 35,
        restSec: 15,
        actions: [15, 28, 34, 65, 25, 69, 62, 143, 198],
      },
    ];

    for (const spec of CURATED_DISTINCT_PLANS) {
      const validActions = [...new Set(spec.actions.filter((a) => byAction.has(a)))];
      if (!validActions.length) continue;

      const dayDuration = validActions.length * (spec.timeSec + spec.restSec);
      let plan = await db.one('SELECT id FROM workout_plans WHERE code = ?', [spec.code]);
      if (!plan) {
        const res = await db.query(
          `INSERT INTO workout_plans (code, name, description, category, level, duration_sec, total_exercises, is_pro, sort_order)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`,
          [spec.code, spec.name, spec.description, spec.category, spec.level, dayDuration, validActions.length, spec.exploreId || 220]
        );
        plan = { id: res.insertId };
      } else {
        await db.query(
          'UPDATE workout_plans SET name = ?, description = ?, category = ?, level = ?, duration_sec = ?, total_exercises = ? WHERE id = ?',
          [spec.name, spec.description, spec.category, spec.level, dayDuration, validActions.length, plan.id]
        );
      }

      let dayRow = await db.one(
        'SELECT id FROM workout_plan_days WHERE plan_id = ? AND day_index = 1',
        [plan.id]
      );
      if (!dayRow) {
        const dRes = await db.query(
          'INSERT INTO workout_plan_days (plan_id, day_index, name) VALUES (?, 1, ?)',
          [plan.id, 'Day 1']
        );
        dayRow = { id: dRes.insertId };
      }

      const existingItems = await db.query(
        'SELECT action_id FROM workout_plan_items WHERE plan_id = ? AND day_id = ? ORDER BY sequence, id',
        [plan.id, dayRow.id]
      );
      const curSig = existingItems.map((r) => Number(r.action_id)).join(',');
      const nextSig = validActions.join(',');
      if (curSig !== nextSig) {
        await db.query('DELETE FROM workout_plan_items WHERE plan_id = ? AND day_id = ?', [plan.id, dayRow.id]);
        const values = [];
        const params = [];
        for (let idx = 0; idx < validActions.length; idx++) {
          const aid = validActions[idx];
          values.push('(?, ?, ?, ?, ?, ?, ?, 1)');
          params.push(plan.id, dayRow.id, idx + 1, aid, byAction.get(aid), spec.timeSec, spec.restSec);
        }
        await db.query(
          `INSERT INTO workout_plan_items (plan_id, day_id, sequence, action_id, exercise_id, time_sec, rest_sec, rounds)
           VALUES ${values.join(', ')}`,
          params
        );
      }

      if (spec.exploreId) {
        await db.query(
          'UPDATE explore_workouts SET plan_code = ? WHERE id = ?',
          [spec.code, spec.exploreId]
        );
      }
    }

    // Deduplicate intra-day duplicate exercises across all existing workout_plan_days
    // (preserving unilateral Left/Right exercises since they have distinct exercise_id values).
    const dupDays = await db.query(
      `SELECT plan_id, day_id
       FROM workout_plan_items
       GROUP BY plan_id, day_id
       HAVING COUNT(*) > COUNT(DISTINCT exercise_id)`
    );
    for (const d of dupDays) {
      const rows = await db.query(
        'SELECT id, exercise_id, time_sec, rest_sec FROM workout_plan_items WHERE plan_id = ? AND day_id = ? ORDER BY sequence, id',
        [d.plan_id, d.day_id]
      );
      const seenEx = new Set();
      const keepIds = [];
      const dropIds = [];
      let totalDur = 0;
      for (const r of rows) {
        if (seenEx.has(Number(r.exercise_id))) {
          dropIds.push(r.id);
        } else {
          seenEx.add(Number(r.exercise_id));
          keepIds.push(r.id);
          totalDur += Number(r.time_sec || 30) + Number(r.rest_sec || 10);
        }
      }
      if (dropIds.length) {
        await db.query(
          `DELETE FROM workout_plan_items WHERE id IN (${dropIds.map(() => '?').join(',')})`,
          dropIds
        );
        if (keepIds.length) {
          const caseSql = keepIds.map(() => 'WHEN ? THEN ?').join(' ');
          const caseParams = [];
          for (let idx = 0; idx < keepIds.length; idx++) {
            caseParams.push(keepIds[idx], idx + 1);
          }
          await db.query(
            `UPDATE workout_plan_items SET sequence = CASE id ${caseSql} END WHERE id IN (${keepIds.map(() => '?').join(',')})`,
            [...caseParams, ...keepIds]
          );
        }
        const dayCountRow = await db.one('SELECT COUNT(*) AS n FROM workout_plan_days WHERE plan_id = ?', [d.plan_id]);
        if (Number(dayCountRow?.n || 1) === 1) {
          await db.query(
            'UPDATE workout_plans SET total_exercises = ?, duration_sec = ? WHERE id = ?',
            [keepIds.length, totalDur, d.plan_id]
          );
        }
      }
    }

    // Repair empty curated lists (e.g. Body focus / Six pack / Stay active) so list cards open real workouts.
    const lists = await db.query('SELECT id, workout_ids FROM explore_lists');
    const allExplore = await db.query('SELECT id, workoutlist_ids FROM explore_workouts');
    const validIds = new Set(allExplore.map((w) => Number(w.id)));
    const fallbackByList = {
      83: [26, 33, 37, 40],
      108: [68, 84],
      109: [45, 46, 78, 79, 80],
      111: [44, 41, 42, 72, 73, 74, 81, 82, 83, 106],
      112: [68, 79, 80, 378],
      525: [50, 55, 99, 24, 378],
    };
    for (const l of lists) {
      const existing = db.parseJson(l.workout_ids, []) || [];
      if (existing.length) continue;
      const fromTags = allExplore
        .filter((w) => (db.parseJson(w.workoutlist_ids, []) || []).map(Number).includes(Number(l.id)))
        .map((w) => Number(w.id));
      const next = (fromTags.length ? fromTags : (fallbackByList[Number(l.id)] || [])).filter((id) => validIds.has(id));
      if (next.length) {
        await db.query('UPDATE explore_lists SET workout_ids = ? WHERE id = ?', [JSON.stringify(next), l.id]);
      }
    }
  } catch (e) {
    console.error('[bootstrap] ensureMissingWorkoutsAndLists:', e.message);
  }
}

bootstrap.ensureMissingWorkoutsAndLists = ensureMissingWorkoutsAndLists;
module.exports = bootstrap;
