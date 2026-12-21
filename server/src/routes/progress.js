const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

/** Active plan for a user (or all active plans). */
router.get('/plans', async (req, res, next) => {
  try {
    const rows = await db.query(
      `SELECT up.*, wp.code, wp.name, wp.category, wp.level, wp.duration_sec, wp.total_exercises
       FROM user_plans up JOIN workout_plans wp ON wp.id = up.plan_id
       WHERE up.user_id = ? ORDER BY up.last_workout_at DESC`,
      [req.user.id]
    );
    res.json({ plans: rows });
  } catch (e) { next(e); }
});

router.post('/plans/:planId/start', async (req, res, next) => {
  try {
    const byId = /^\d+$/.test(String(req.params.planId));
    const plan = await db.one(
      byId ? 'SELECT id, is_pro FROM workout_plans WHERE id = ?' : 'SELECT id, is_pro FROM workout_plans WHERE code = ?',
      [req.params.planId]
    );
    if (!plan) return res.status(404).json({ error: 'not_found' });
    const hasPro = Number(req.user.is_pro) === 1
      && (!req.user.pro_expires_at || new Date(req.user.pro_expires_at) > new Date());
    if (plan.is_pro && !hasPro) {
      return res.status(403).json({ error: 'pro_required', message: 'Unlock V_BUILD_PRO to start this plan.' });
    }
    await db.query(
      `INSERT INTO user_plans (user_id, plan_id) VALUES (?, ?)
       ON DUPLICATE KEY UPDATE completed_at = NULL, last_workout_at = NULL`,
      [req.user.id, plan.id]
    );
    const row = await db.one(
      `SELECT up.*, wp.name, wp.code FROM user_plans up JOIN workout_plans wp ON wp.id = up.plan_id
       WHERE up.user_id = ? AND up.plan_id = ?`,
      [req.user.id, plan.id]
    );
    res.status(201).json({ userPlan: row });
  } catch (e) { next(e); }
});

/** Mark the current day complete and advance. */
router.post('/plans/:planId/complete-day', async (req, res, next) => {
  try {
    const row = await db.one('SELECT * FROM user_plans WHERE user_id = ? AND plan_id = ?', [req.user.id, req.params.planId]);
    if (!row) return res.status(404).json({ error: 'not_found' });
    await db.query(
      'UPDATE user_plans SET current_day = current_day + 1, completed_days = completed_days + 1, total_workouts = total_workouts + 1, last_workout_at = NOW() WHERE id = ?',
      [row.id]
    );
    const updated = await db.one('SELECT * FROM user_plans WHERE id = ?', [row.id]);
    res.json({ userPlan: updated });
  } catch (e) { next(e); }
});

/** Aggregate stats for the profile/progress screens. */
router.get('/summary', async (req, res, next) => {
  try {
    const uid = req.user.id;
    const [[totals], top] = await Promise.all([
      db.query(
        `SELECT COUNT(*) AS sessions,
                COALESCE(SUM(duration_sec),0) AS total_seconds,
                COALESCE(SUM(total_calories),0) AS total_calories,
                COALESCE(SUM(total_reps),0) AS total_reps
         FROM workout_sessions WHERE user_id = ? AND status='completed'`,
        [uid]
      ),
      db.query(
        `SELECT e.id, e.name, e.slug, s.times_completed, s.total_sec
         FROM user_exercise_stats s JOIN exercises e ON e.id = s.exercise_id
         WHERE s.user_id = ? ORDER BY s.times_completed DESC LIMIT 10`,
        [uid]
      ),
    ]);
    res.json({ totals, topExercises: top });
  } catch (e) { next(e); }
});

/** Reset active plans, session history, and per-exercise stats for this user. */
router.post('/reset', async (req, res, next) => {
  try {
    const uid = req.user.id;
    await db.transaction(async (conn) => {
      await conn.execute('DELETE FROM user_plans WHERE user_id = ?', [uid]);
      await conn.execute('DELETE FROM workout_sessions WHERE user_id = ?', [uid]);
      await conn.execute('DELETE FROM user_exercise_stats WHERE user_id = ?', [uid]);
    });
    res.json({ ok: true });
  } catch (e) { next(e); }
});

module.exports = router;
