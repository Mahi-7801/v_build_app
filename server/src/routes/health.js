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

/** POST /api/health/walk-session - persist outdoor GPS walk calories, steps & duration. */
router.post('/walk-session', async (req, res, next) => {
  try {
    const b = req.body || {};
    const recordDate = /^\d{4}-\d{2}-\d{2}$/.test(String(b.date || ''))
      ? String(b.date)
      : new Date().toISOString().slice(0, 10);
    const durationSec = Math.max(0, Math.round(Number(b.durationSec || 0)));
    const calories = Math.max(0, Math.round(Number(b.calories || 0)));
    const steps = Math.max(0, Math.round(Number(b.steps || 0)));
    const distanceMeters = Math.max(0, Math.round(Number(b.distanceMeters || 0)));

    await db.query(
      `INSERT INTO health_records (user_id, record_date, calories, steps, source)
       VALUES (?, ?, ?, ?, 'gps_walk')
       ON DUPLICATE KEY UPDATE
         calories = COALESCE(calories, 0) + VALUES(calories),
         steps = COALESCE(steps, 0) + VALUES(steps),
         source = 'gps_walk'`,
      [req.user.id, recordDate, calories, steps]
    ).catch(() => {});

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

    res.status(201).json({ ok: true, recordDate, durationSec, calories, steps, distanceMeters });
  } catch (e) { next(e); }
});

module.exports = router;
