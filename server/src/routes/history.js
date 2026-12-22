const express = require('express');
const db = require('../db');
const { requireAuth } = require('../middleware/auth');
const { pointsForSession, evaluateCompletionEligibility, awardPoints, decorateUser } = require('../points');

const router = express.Router();
router.use(requireAuth);

/** Paginated history list for the "Recent" / history screen. */
router.get('/', async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit || '20', 10)));
    const offset = (page - 1) * limit;
    const [rows, countRows] = await Promise.all([
      db.query(
        `SELECT id, plan_id, title, started_at, completed_at, duration_sec,
                total_calories, total_reps, exercises_done, exercises_total, status
         FROM workout_sessions WHERE user_id = ?
         ORDER BY started_at DESC LIMIT ? OFFSET ?`,
        [req.user.id, limit, offset]
      ),
      db.query('SELECT COUNT(*) AS total FROM workout_sessions WHERE user_id = ?', [req.user.id]),
    ]);
    res.json({ items: rows, total: countRows[0].total, page, limit });
  } catch (e) { next(e); }
});

/**
 * POST /api/history/sessions
 * Start a workout session. The mobile player calls this when the user hits
 * "start" so that the session survives an app restart.
 * Body: { planId?, planDayId?, title, plannedDurationSec, exercisesTotal }
 */
router.post('/sessions', async (req, res, next) => {
  try {
    const {
      planId = null,
      planDayId = null,
      title = 'Workout',
      plannedDurationSec = 0,
      exercisesTotal = 0,
    } = req.body || {};

    const result = await db.query(
      `INSERT INTO workout_sessions
         (user_id, plan_id, plan_day_id, title, planned_duration_sec, exercises_total, status)
       VALUES (?, ?, ?, ?, ?, ?, 'active')`,
      [req.user.id, planId, planDayId, title, plannedDurationSec, exercisesTotal]
    );
    const session = await db.one('SELECT * FROM workout_sessions WHERE id = ?', [result.insertId]);
    res.status(201).json({ session });
  } catch (e) { next(e); }
});

/**
 * POST /api/history/sessions/:id/exercises
 * Log one finished exercise inside a session.
 * Body: { exerciseId, sequence, plannedSec, actualSec, reps, calories, skipped }
 */
router.post('/sessions/:id/exercises', async (req, res, next) => {
  try {
    const { exerciseId = null, sequence = 0, plannedSec = 0, actualSec = 0,
            reps = 0, calories = 0, skipped = false } = req.body || {};
    const session = await db.one(
      'SELECT id FROM workout_sessions WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!session) return res.status(404).json({ error: 'not_found' });
    await db.query(
      `INSERT INTO workout_session_exercises
         (session_id, exercise_id, sequence, planned_sec, actual_sec, reps, calories, skipped)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [req.params.id, exerciseId, sequence, plannedSec, actualSec, reps, calories, skipped ? 1 : 0]
    );
    await db.query(
      `UPDATE workout_sessions
         SET duration_sec = duration_sec + ?,
             total_calories = total_calories + ?,
             total_reps = total_reps + ?,
             exercises_done = exercises_done + ?
       WHERE id = ?`,
      [actualSec, calories, reps, skipped ? 0 : 1, req.params.id]
    );
    res.status(201).json({ ok: true });
  } catch (e) { next(e); }
});

/**
 * POST /api/history/sessions/:id/complete
 * Finish a session: marks it completed, updates per-exercise statistics and
 * advances any active plan.
 */
router.post('/sessions/:id/complete', async (req, res, next) => {
  try {
    const session = await db.one(
      'SELECT * FROM workout_sessions WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!session) return res.status(404).json({ error: 'not_found' });

    const durationSec = Math.max(Number(session.duration_sec || 0), Math.round(Number(req.body?.durationSec || 0)));
    const totalCalories = Math.max(Number(session.total_calories || 0), Number(req.body?.totalCalories || 0));
    const totalExercises = Number(session.exercises_total || 0);
    const nonSkippedRow = await db.one(
      'SELECT COUNT(*) AS n FROM workout_session_exercises WHERE session_id = ? AND skipped = 0',
      [req.params.id]
    ).catch(() => null);
    const rawClientDone = Math.max(0, Math.round(Number(req.body?.exercisesDone ?? session.exercises_done ?? 0)));
    const cappedClientDone = totalExercises > 0 ? Math.min(totalExercises, rawClientDone) : rawClientDone;
    const effectiveDone = Math.max(Number(nonSkippedRow?.n || 0), cappedClientDone);

    const elig = evaluateCompletionEligibility({
      durationSec,
      exercisesDone: effectiveDone,
      exercisesTotal: totalExercises,
    });

    if (req.body?.abandoned === true || !elig.isQualified) {
      if (session.status !== 'completed') {
        await db.query(
          `UPDATE workout_sessions
           SET status = 'abandoned', completed_at = NULL,
               duration_sec = ?, total_calories = ?, exercises_done = ?
           WHERE id = ?`,
          [durationSec, totalCalories, effectiveDone, req.params.id]
        );
      }
      const user = decorateUser(await db.one(
        'SELECT id, is_pro, pro_expires_at, points FROM users WHERE id = ?', [req.user.id]
      ));
      const updated = await db.one('SELECT * FROM workout_sessions WHERE id = ?', [req.params.id]);
      return res.json({
        completed: false,
        abandoned: true,
        session: updated,
        user,
        pointsAwarded: 0,
        pointsTotal: Number(user?.points || 0),
        reason: 'incomplete_workout',
      });
    }

    await db.query(
      `UPDATE workout_sessions
       SET status = 'completed', completed_at = NOW(),
           duration_sec = GREATEST(duration_sec, ?),
           total_calories = GREATEST(total_calories, ?),
           exercises_done = GREATEST(exercises_done, ?)
       WHERE id = ?`,
      [durationSec, totalCalories, effectiveDone, req.params.id]
    );

    // per-exercise stats (batched)
    const items = await db.query(
      'SELECT exercise_id, actual_sec, reps FROM workout_session_exercises WHERE session_id = ? AND exercise_id IS NOT NULL',
      [req.params.id]
    );
    if (items.length) {
      const ph = items.map(() => '(?, ?, 1, ?, ?, NOW())').join(', ');
      const vals = items.flatMap((it) => [req.user.id, it.exercise_id, it.actual_sec, it.reps]);
      await db.query(
        `INSERT INTO user_exercise_stats
           (user_id, exercise_id, times_completed, total_sec, total_reps, last_completed_at)
         VALUES ${ph}
         ON DUPLICATE KEY UPDATE times_completed = times_completed + 1,
           total_sec = total_sec + VALUES(total_sec),
           total_reps = total_reps + VALUES(total_reps),
           last_completed_at = NOW()`,
        vals
      );
    }

    // advance the active plan
    if (session.plan_id) {
      await db.query(
        `UPDATE user_plans
         SET completed_days = completed_days + 1,
             total_workouts = total_workouts + 1,
             current_day = current_day + 1,
             last_workout_at = NOW()
         WHERE user_id = ? AND plan_id = ?`,
        [req.user.id, session.plan_id]
      );
    }

    // Fire points are awarded once per session so replaying a completion
    // cannot farm points.
    let awarded = { points: 0, total: Number(req.user.points || 0) };
    if (session.status !== 'completed') {
      const earned = pointsForSession({
        durationSec,
        calories: totalCalories,
        exercisesDone: effectiveDone,
        exercisesTotal: totalExercises,
        completed: true,
      });
      awarded = await awardPoints(req.user.id, earned, 'workout_complete', session.id);
    }
    const user = decorateUser(await db.one(
      'SELECT id, is_pro, pro_expires_at, points FROM users WHERE id = ?', [req.user.id]
    ));
    // Track per-user Morning / Evening completion for AI coach loop & missed reminders.
    try {
      const us = await db.one('SELECT tz_offset_min FROM user_settings WHERE user_id = ?', [req.user.id]);
      const tzMin = Number.isFinite(Number(us?.tz_offset_min)) ? Number(us.tz_offset_min) : -330;
      const localNow = new Date(Date.now() - tzMin * 60_000);
      const localDate = localNow.toISOString().slice(0, 10);
      const localHour = localNow.getUTCHours();
      const colDone = localHour < 14 ? 'morning_done' : 'evening_done';
      const colAt = localHour < 14 ? 'morning_completed_at' : 'evening_completed_at';
      await db.query(
        `INSERT INTO user_daily_ai_plans (user_id, plan_date, ${colDone}, ${colAt})
         VALUES (?, ?, 1, NOW())
         ON DUPLICATE KEY UPDATE ${colDone} = 1, ${colAt} = COALESCE(${colAt}, NOW())`,
        [req.user.id, localDate]
      );
    } catch { /* non-fatal tracker */ }
    const updated = await db.one('SELECT * FROM workout_sessions WHERE id = ?', [req.params.id]);
    res.json({ completed: true, abandoned: false, session: updated, user, pointsAwarded: awarded.points, pointsTotal: awarded.total });
  } catch (e) { next(e); }
});

/** POST /api/history/sessions/:id/abandon - stop early without points or completion credit. */
router.post('/sessions/:id/abandon', async (req, res, next) => {
  try {
    const session = await db.one(
      'SELECT * FROM workout_sessions WHERE id = ? AND user_id = ?',
      [req.params.id, req.user.id]
    );
    if (!session) return res.status(404).json({ error: 'not_found' });
    const durationSec = Math.max(Number(session.duration_sec || 0), Math.round(Number(req.body?.durationSec || 0)));
    const totalCalories = Math.max(Number(session.total_calories || 0), Number(req.body?.totalCalories || 0));
    const totalExercises = Number(session.exercises_total || 0);
    const doneRaw = Math.max(0, Math.round(Number(req.body?.exercisesDone ?? session.exercises_done ?? 0)));
    const exercisesDone = totalExercises > 0 ? Math.min(totalExercises, doneRaw) : doneRaw;

    if (session.status !== 'completed') {
      await db.query(
        `UPDATE workout_sessions
         SET status = 'abandoned', completed_at = NULL,
             duration_sec = ?, total_calories = ?, exercises_done = ?
         WHERE id = ?`,
        [durationSec, totalCalories, exercisesDone, req.params.id]
      );
    }
    const user = decorateUser(await db.one(
      'SELECT id, is_pro, pro_expires_at, points FROM users WHERE id = ?', [req.user.id]
    ));
    const updated = await db.one('SELECT * FROM workout_sessions WHERE id = ?', [req.params.id]);
    res.json({ completed: false, abandoned: true, pointsAwarded: 0, pointsTotal: Number(user?.points || 0), session: updated, user });
  } catch (e) { next(e); }
});

/** DELETE /api/history/sessions/:id - abandon a running session. */
router.delete('/sessions/:id', async (req, res, next) => {
  try {
    await db.query(
      "UPDATE workout_sessions SET status = 'abandoned' WHERE id = ? AND user_id = ?",
      [req.params.id, req.user.id]
    );
    res.status(204).end();
  } catch (e) { next(e); }
});

/** Calendar heat-map data (original LWHistoryActivity / Calendar screen). */
router.get('/calendar', async (req, res, next) => {
  try {
    const from = req.query.from || new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const to = req.query.to || new Date().toISOString().slice(0, 10);
    const rows = await db.query(
      `SELECT activity_date, sessions, total_seconds, total_calories
       FROM v_user_daily_activity
       WHERE user_id = ? AND activity_date BETWEEN ? AND ?
       ORDER BY activity_date`,
      [req.user.id, from, to]
    );
    res.json({ from, to, days: rows });
  } catch (e) { next(e); }
});

/** Per-exercise detail for a finished session. */
router.get('/:id', async (req, res, next) => {
  try {
    const session = await db.one('SELECT * FROM workout_sessions WHERE id = ? AND user_id = ?', [req.params.id, req.user.id]);
    if (!session) return res.status(404).json({ error: 'not_found' });
    const items = await db.query(
      `SELECT s.*, e.name, e.slug, e.unit, e.image_path, e.lottie_path
       FROM workout_session_exercises s LEFT JOIN exercises e ON e.id = s.exercise_id
       WHERE s.session_id = ? ORDER BY s.sequence`,
      [req.params.id]
    );
    res.json({ session, items });
  } catch (e) { next(e); }
});

module.exports = router;
