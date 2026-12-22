const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** Sync Google Fit / Health Connect metrics. */
router.post('/sync', async (req, res, next) => {
  try {
    const { records = [], source = 'manual' } = req.body || {};
    const conn = await db.pool.getConnection();
    try {
      await conn.beginTransaction();
      for (const r of records) {
        if (!r.date) continue;
        await conn.execute(
          `INSERT INTO health_records (user_id, record_date, weight_kg, calories, steps, source)
           VALUES (?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE weight_kg = VALUES(weight_kg), calories = VALUES(calories),
             steps = VALUES(steps), source = VALUES(source)`,
          [req.user.id, r.date, r.weightKg ?? null, r.calories ?? null, r.steps ?? null, source]
        );
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    } finally {
      conn.release();
    }
    res.json({ synced: records.length });
  } catch (e) { next(e); }
});

router.get('/', async (req, res, next) => {
  try {
    const from = req.query.from || new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    const rows = await db.query(
      'SELECT record_date, weight_kg, calories, steps, source FROM health_records WHERE user_id = ? AND record_date BETWEEN ? AND ? ORDER BY record_date',
      [req.user.id, from, to]
    );
    res.json({ records: rows });
  } catch (e) { next(e); }
});

/** POST /api/health/walk-session - persist outdoor GPS walk route stats, target, calories, steps & duration. */
router.post('/walk-session', async (req, res, next) => {
  try {
    const b = req.body || {};
    const tzMin = Number.isFinite(Number(b.tzOffsetMin)) ? Number(b.tzOffsetMin) : -330;
    const localNow = new Date(Date.now() - tzMin * 60_000);
    const recordDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))
      ? String(b.date)
      : localNow.toISOString().slice(0, 10);
    const durationSec = Math.max(0, Math.round(Number(b.durationSec || 0)));
    const calories = Math.max(0, Math.round(Number(b.calories || 0)));
    const steps = Math.max(0, Math.round(Number(b.steps || 0)));
    const distanceMeters = Math.max(0, Math.round(Number(b.distanceMeters || 0)));
    const targetDistanceMeters = b.targetDistanceMeters ? Math.max(100, Math.round(Number(b.targetDistanceMeters))) : null;
    const fatGrams = Math.max(0, Math.round(Number(b.fatGrams || 0) * 100) / 100);
    const avgSpeedKmh = Math.max(0, Math.round(Number(b.avgSpeedKmh || 0) * 100) / 100);
    const metValue = Math.max(1, Math.round(Number(b.metValue || 3.5) * 100) / 100);
    const walkMode = b.walkMode ? String(b.walkMode).slice(0, 32) : 'outdoor_walk';
    const analysisJson = b.analysis ? JSON.stringify(b.analysis) : null;

    await db.query(
      `INSERT INTO health_records (user_id, record_date, calories, steps, source)
       VALUES (?, ?, ?, ?, 'gps_walk')
       ON DUPLICATE KEY UPDATE
         calories = COALESCE(calories, 0) + VALUES(calories),
         steps = COALESCE(steps, 0) + VALUES(steps),
         source = 'gps_walk'`,
      [req.user.id, recordDate, calories, steps]
    ).catch(() => {});

    let walkId = null;
    try {
      const ins = await db.query(
        `INSERT INTO walk_sessions
           (user_id, walk_date, duration_sec, distance_meters, target_distance_meters, steps, calories, fat_grams, avg_speed_kmh, met_value, walk_mode, analysis_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          req.user.id,
          recordDate,
          durationSec,
          distanceMeters,
          targetDistanceMeters,
          steps,
          calories,
          fatGrams,
          avgSpeedKmh,
          metValue,
          walkMode,
          analysisJson,
        ]
      );
      walkId = ins.insertId || null;
    } catch (e) {
      console.error('[walk-session] insert error:', e.message);
    }

    if (durationSec >= 10) {
      await db.query(
        `INSERT INTO workout_sessions
           (user_id, plan_id, title, planned_duration_sec, duration_sec, total_calories, exercises_done, exercises_total, status, completed_at)
         VALUES (?, NULL, ?, ?, ?, ?, 1, 1, 'completed', NOW())`,
        [
          req.user.id,
          `Morning Walk (${distanceMeters >= 1000 ? `${(distanceMeters / 1000).toFixed(2)} km` : `${distanceMeters} m`})`,
          durationSec,
          durationSec,
          calories,
        ]
      ).catch(() => {});
    }

    res.status(201).json({
      ok: true,
      id: walkId,
      recordDate,
      durationSec,
      calories,
      fatGrams,
      steps,
      distanceMeters,
      targetDistanceMeters,
    });
  } catch (e) { next(e); }
});

/** GET /api/health/walk-history - all walk sessions + current & last month calendars. */
router.get('/walk-history', async (req, res, next) => {
  try {
    const tzMin = Number.isFinite(Number(req.query?.tzOffsetMin)) ? Number(req.query.tzOffsetMin) : -330;
    const localNow = new Date(Date.now() - tzMin * 60_000);
    const curYear = localNow.getUTCFullYear();
    const curMonth = localNow.getUTCMonth() + 1; // 1..12
    const lastDate = new Date(Date.UTC(curYear, curMonth - 2, 1));
    const prevYear = lastDate.getUTCFullYear();
    const prevMonth = lastDate.getUTCMonth() + 1;

    const pad2 = (n) => String(n).padStart(2, '0');
    const prevMonthStart = `${prevYear}-${pad2(prevMonth)}-01`;
    const curMonthPrefix = `${curYear}-${pad2(curMonth)}`;
    const prevMonthPrefix = `${prevYear}-${pad2(prevMonth)}`;

    const [sessionsRows, allTotalsRow] = await Promise.all([
      db.query(
        `SELECT id, walk_date, DATE_FORMAT(walk_date, '%Y-%m-%d') AS date_iso,
                started_at, duration_sec, distance_meters, target_distance_meters,
                steps, calories, fat_grams, avg_speed_kmh, met_value, walk_mode, analysis_json
         FROM walk_sessions
         WHERE user_id = ?
         ORDER BY started_at DESC
         LIMIT 120`,
        [req.user.id]
      ).catch(() => []),
      db.one(
        `SELECT COUNT(*) AS totalWalks,
                COALESCE(SUM(distance_meters), 0) AS totalDistanceMeters,
                COALESCE(SUM(calories), 0) AS totalCalories,
                COALESCE(SUM(steps), 0) AS totalSteps,
                COALESCE(SUM(duration_sec), 0) AS totalDurationSec
         FROM walk_sessions WHERE user_id = ?`,
        [req.user.id]
      ).catch(() => null),
    ]);

    const summarizeMonth = (year, month, prefix) => {
      const byDate = {};
      let totalDistanceMeters = 0;
      let totalCalories = 0;
      let totalSteps = 0;
      let totalFatGrams = 0;
      let totalDurationSec = 0;
      let totalWalks = 0;

      for (const row of sessionsRows) {
        const dIso = row.date_iso || String(row.walk_date || '').slice(0, 10);
        if (!dIso.startsWith(prefix)) continue;
        if (!byDate[dIso]) {
          byDate[dIso] = { walks: 0, distanceMeters: 0, calories: 0, steps: 0, durationSec: 0 };
        }
        byDate[dIso].walks += 1;
        byDate[dIso].distanceMeters += Number(row.distance_meters || 0);
        byDate[dIso].calories += Number(row.calories || 0);
        byDate[dIso].steps += Number(row.steps || 0);
        byDate[dIso].durationSec += Number(row.duration_sec || 0);

        totalWalks += 1;
        totalDistanceMeters += Number(row.distance_meters || 0);
        totalCalories += Number(row.calories || 0);
        totalSteps += Number(row.steps || 0);
        totalFatGrams += Number(row.fat_grams || 0);
        totalDurationSec += Number(row.duration_sec || 0);
      }
      const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      return {
        year,
        month,
        label: `${monthNames[month - 1]} ${year}`,
        totalWalks,
        activeDays: Object.keys(byDate).length,
        totalDistanceKm: Math.round((totalDistanceMeters / 1000) * 100) / 100,
        totalCalories,
        totalSteps,
        totalFatGrams: Math.round(totalFatGrams * 10) / 10,
        totalDurationMin: Math.round(totalDurationSec / 60),
        byDate,
      };
    };

    const sessions = sessionsRows.map((r) => {
      let parsedAnalysis = null;
      if (r.analysis_json) {
        try { parsedAnalysis = typeof r.analysis_json === 'string' ? JSON.parse(r.analysis_json) : r.analysis_json; } catch {}
      }
      return {
        id: r.id,
        date: r.date_iso || String(r.walk_date || '').slice(0, 10),
        startedAt: r.started_at,
        durationSec: Number(r.duration_sec || 0),
        distanceMeters: Number(r.distance_meters || 0),
        targetDistanceMeters: r.target_distance_meters ? Number(r.target_distance_meters) : null,
        steps: Number(r.steps || 0),
        calories: Number(r.calories || 0),
        fatGrams: Number(r.fat_grams || 0),
        avgSpeedKmh: Number(r.avg_speed_kmh || 0),
        metValue: Number(r.met_value || 3.5),
        walkMode: r.walk_mode || 'outdoor_walk',
        analysis: parsedAnalysis,
      };
    });

    res.json({
      ok: true,
      todayIso: localNow.toISOString().slice(0, 10),
      thisMonth: summarizeMonth(curYear, curMonth, curMonthPrefix),
      lastMonth: summarizeMonth(prevYear, prevMonth, prevMonthPrefix),
      allTimeTotals: {
        totalWalks: Number(allTotalsRow?.totalWalks || 0),
        totalDistanceKm: Math.round((Number(allTotalsRow?.totalDistanceMeters || 0) / 1000) * 100) / 100,
        totalCalories: Number(allTotalsRow?.totalCalories || 0),
        totalSteps: Number(allTotalsRow?.totalSteps || 0),
        totalDurationMin: Math.round(Number(allTotalsRow?.totalDurationSec || 0) / 60),
      },
      sessions,
    });
  } catch (e) { next(e); }
});

module.exports = router;
