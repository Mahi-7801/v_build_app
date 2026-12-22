const express = require('express');
const db = require('../db');
const { optionalAuth } = require('../middleware/auth');
const { loadUserFilterSpecForUserId, scorePlanForUser } = require('../services/aiPersonalizer');

const router = express.Router();

const CATEGORY_ALIASES = {
  'full body': 'full_body',
  fullbody: 'full_body',
  'keep fit': 'full_body',
  keep_fit: 'full_body',
  shoulders: 'shoulder',
  shoulder: 'shoulder',
  arm: 'arms',
  arms: 'arms',
  'arm & shoulder': 'arms',
  forearm: 'arms',
  'build muscle': 'arms',
  build_muscle: 'arms',
  chest: 'chest',
  abs: 'abs',
  core: 'abs',
  legs: 'legs',
  leg: 'legs',
  'burn fat': 'hiit',
  fat_burn: 'hiit',
  hiit: 'hiit',
  stretches: 'stretch',
  stretching: 'stretch',
  stretch: 'stretch',
  challenge: 'challenge',
};

function normalizePlanCategory(raw) {
  const k = String(raw || '').trim().toLowerCase();
  return CATEGORY_ALIASES[k] || k;
}

/**
 * GET /api/plans
 * Filtered strictly by the authenticated user's payment status (is_pro) and health/AI profile.
 */
router.get('/', optionalAuth, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page || '1', 10));
    const limit = Math.min(250, Math.max(1, parseInt(req.query.limit || '30', 10)));
    const offset = (page - 1) * limit;
    const isAdmin = !!req.user?.is_admin;
    let isPro = isAdmin;
    if (req.user?.id && !isAdmin) {
      const uRow = await db.one('SELECT is_pro FROM users WHERE id = ?', [req.user.id]).catch(() => null);
      isPro = !!(uRow?.is_pro || req.user?.is_pro);
    }

    const where = ["p.code NOT LIKE 'diff/%'", "p.name NOT LIKE 'Difficulty Variant%'", "p.name NOT LIKE 'd_ch_%'", "p.name NOT LIKE 'l%_d_ch_%'"];
    const params = [];
    if (req.query.category) {
      const cat = normalizePlanCategory(req.query.category);
      if (cat === 'stretch') {
        where.push("(p.category = 'stretch' OR p.name LIKE '%stretch%' OR p.name LIKE '%relief%' OR p.name LIKE '%warm up%')");
      } else {
        where.push('p.category = ?');
        params.push(cat);
        where.push("p.category <> 'stretch'");
      }
    }
    if (req.query.level) { where.push('p.level = ?'); params.push(Number(req.query.level)); }
    if (req.query.pro !== undefined) {
      const wantPro = req.query.pro === 'true' || req.query.pro === '1';
      if (!isPro && wantPro) {
        return res.json({ items: [], total: 0, page, limit });
      }
      where.push('p.is_pro = ?');
      params.push(wantPro ? 1 : 0);
    } else if (!isPro) {
      where.push('p.is_pro = 0');
    }
    if (req.query.q) { where.push('(p.name LIKE ? OR p.code LIKE ?)'); params.push(`%${req.query.q}%`, `%${req.query.q}%`); }
    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const [rows, countRows] = await Promise.all([
      db.query(
        `SELECT p.*, fa.first_action_id
         FROM workout_plans p
         LEFT JOIN (
           SELECT plan_id, CAST(SUBSTRING_INDEX(GROUP_CONCAT(action_id ORDER BY sequence), ',', 1) AS UNSIGNED) AS first_action_id
           FROM workout_plan_items
           GROUP BY plan_id
         ) fa ON fa.plan_id = p.id
         ${whereSql}
         ORDER BY (CASE WHEN p.sort_order = 0 OR p.sort_order = 999 THEN 0 ELSE 1 END),
                  (CASE WHEN p.sort_order = 0 OR p.sort_order = 999 THEN -p.id ELSE p.sort_order END),
                  p.id
         LIMIT ? OFFSET ?`,
        [...params, limit, offset]
      ),
      db.query(`SELECT COUNT(*) AS total FROM workout_plans p ${whereSql}`, params),
    ]);

    if (req.user?.id && !isAdmin && rows.length) {
      const spec = await loadUserFilterSpecForUserId(db, req.user.id, req.user.display_name || 'Member');
      if (spec) {
        const planIds = rows.map((r) => r.id);
        const itemRows = await db.query(
          `SELECT i.plan_id, e.name, e.slug, e.primary_muscle
           FROM workout_plan_items i
           JOIN exercises e ON e.id = i.exercise_id
           WHERE i.plan_id IN (${planIds.map(() => '?').join(',')})`,
          planIds
        ).catch(() => []);
        const byPlan = new Map();
        for (const it of itemRows) {
          if (!byPlan.has(it.plan_id)) byPlan.set(it.plan_id, []);
          byPlan.get(it.plan_id).push(it);
        }
        const evaluated = rows.map((p) => ({
          plan: p,
          ...scorePlanForUser(p, byPlan.get(p.id) || [], spec),
        }));
        let allowed = evaluated.filter((e) => e.allowed).sort((a, b) => b.score - a.score);
        if (allowed.length < 4) {
          const relaxed = evaluated
            .filter((e) => !e.allowed && !e.hardBlocked && !String(e.reason || '').startsWith('off_goal_') && e.reason !== 'requires_equipment')
            .sort((a, b) => b.score - a.score);
          allowed = [...allowed, ...relaxed.slice(0, 4 - allowed.length)];
        }
        const finalItems = allowed.map((a) => a.plan);
        return res.json({ items: finalItems, total: finalItems.length, page, limit, filteredByHealth: true });
      }
    }

    res.json({ items: rows, total: countRows[0].total, page, limit });
  } catch (e) { next(e); }
});

router.get('/meta/categories', async (_req, res, next) => {
  try {
    const rows = await db.query(
      'SELECT category, COUNT(*) AS count FROM workout_plans GROUP BY category ORDER BY count DESC'
    );
    res.json({ categories: rows });
  } catch (e) { next(e); }
});

/** Full plan detail: days + ordered items resolved to exercises. */
router.get('/:id', optionalAuth, async (req, res, next) => {
  try {
    // Avoid MySQL's string->number coercion: "7__4_beginner" would match id 7.
    const byId = /^\d+$/.test(String(req.params.id));
    const plan = await db.one(
      byId ? 'SELECT * FROM workout_plans WHERE id = ?' : 'SELECT * FROM workout_plans WHERE code = ?',
      [req.params.id]
    );
    if (!plan) return res.status(404).json({ error: 'not_found' });

    const days = await db.query('SELECT id, day_index, name FROM workout_plan_days WHERE plan_id = ? ORDER BY day_index', [plan.id]);
    let items;
    try {
      items = await db.query(
        `SELECT i.id, i.sequence, i.action_id, i.time_sec, i.rest_sec, i.rounds, i.day_id,
                e.id AS exercise_id, e.name, e.slug, e.unit, e.image_path, e.lottie_path, e.audio_url,
                e.alternation, e.speed, e.wm_speed, e.calories_per_unit, e.is_pro
         FROM workout_plan_items i
         LEFT JOIN exercises e ON e.id = i.exercise_id
         WHERE i.plan_id = ? ORDER BY i.day_id, i.sequence`,
        [plan.id]
      );
    } catch (e) {
      if (!/audio_url/i.test(e.message)) throw e;
      items = await db.query(
        `SELECT i.id, i.sequence, i.action_id, i.time_sec, i.rest_sec, i.rounds, i.day_id,
                e.id AS exercise_id, e.name, e.slug, e.unit, e.image_path, e.lottie_path,
                NULL AS audio_url,
                e.alternation, e.speed, e.wm_speed, e.calories_per_unit, e.is_pro
         FROM workout_plan_items i
         LEFT JOIN exercises e ON e.id = i.exercise_id
         WHERE i.plan_id = ? ORDER BY i.day_id, i.sequence`,
        [plan.id]
      );
    }
    res.json({ plan, days, items });
  } catch (e) { next(e); }
});

module.exports = router;
