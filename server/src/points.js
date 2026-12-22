const crypto = require('crypto');
const db = require('./db');

/** Fire points earned for every completed workout. */
const POINTS_PER_WORKOUT = 5;

/** Admin-editable values, cached in memory and loaded from app_config. */
let settings = {
  pointsTarget: 5000,
  discountPercent: 40,
  proPriceCents: 2999,
  paymentCurrency: 'INR',
  supportEmail: 'support@vbuild.app',
  supportAddress: '',
  supportPhone: '',
  latestAppVersion: '',
  appUpdateUrl: '',
};
const num = (v, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

async function loadSettings() {
  try {
    const rows = await db.query('SELECT config_key, value FROM app_config');
    const m = {};
    for (const r of rows) m[r.config_key] = r.value;
    settings = {
      pointsTarget: Math.max(1, Math.round(num(m.points_target, 5000))),
      discountPercent: Math.min(100, Math.max(0, Math.round(num(m.pro_discount_percent, 40)))),
      proPriceCents: Math.max(0, Math.round(num(m.pro_price_cents, 2999))),
      paymentCurrency: String(m.payment_currency || process.env.PAYMENT_CURRENCY || 'INR').toUpperCase(),
      supportEmail: String(m.support_email || process.env.SUPPORT_EMAIL || 'support@vbuild.app'),
      supportAddress: String(m.support_address || process.env.SUPPORT_ADDRESS || ''),
      supportPhone: String(m.support_phone || process.env.SUPPORT_PHONE || ''),
      latestAppVersion: String(m.latest_app_version || '').trim(),
      appUpdateUrl: String(m.app_update_url || '').trim(),
    };
    // Restore admin-configured Razorpay keys across ephemeral Railway container restarts.
    if (m.razorpay_key_id && m.razorpay_key_secret) {
      process.env.RAZORPAY_KEY_ID = String(m.razorpay_key_id).trim();
      process.env.RAZORPAY_KEY_SECRET = String(m.razorpay_key_secret).trim();
    }
    if (m.payment_currency) {
      process.env.PAYMENT_CURRENCY = String(m.payment_currency).trim().toUpperCase();
    }
    if (m.groq_api_key) {
      process.env.GROQ_API_KEY = String(m.groq_api_key).trim();
    }
    if (m.groq_model) {
      process.env.GROQ_MODEL = String(m.groq_model).trim();
    }
  } catch {
    /* keep defaults if the table is not migrated yet */
  }
  return getSettings();
}

function getSettings() { return { ...settings }; }
function setSettings(patch) { settings = { ...settings, ...patch }; }

/**
 * Fingerprint of the public config. The app polls /config/public and compares
 * this value so admin changes reach every user immediately.
 */
function publicConfig() {
  const revision = crypto.createHash('sha1')
    .update(JSON.stringify(settings))
    .digest('hex')
    .slice(0, 12);
  return { ...settings, revision };
}

function evaluateCompletionEligibility({ durationSec = 0, exercisesDone = 0, exercisesTotal = 0 } = {}) {
  const done = Math.max(0, Math.round(Number(exercisesDone || 0)));
  const total = Math.max(0, Math.round(Number(exercisesTotal || 0)));
  const dur = Math.max(0, Math.round(Number(durationSec || 0)));
  const minRequired = total > 0 ? Math.max(1, Math.ceil(total * 0.5)) : 1;
  const minSec = Math.max(15, done * 5);
  return {
    isQualified: done >= minRequired && dur >= minSec,
    done,
    total,
    minRequired,
    dur,
    minSec,
  };
}

function pointsForSession(info = {}) {
  if (info && (info.completed === false || info.abandoned === true)) return 0;
  if (info && (info.exercisesTotal !== undefined || info.exercisesDone !== undefined)) {
    const { isQualified } = evaluateCompletionEligibility(info);
    if (!isQualified) return 0;
  }
  return POINTS_PER_WORKOUT;
}

function decorateUser(user) {
  if (!user) return user;
  const { pointsTarget, discountPercent, proPriceCents } = settings;
  const points = Number(user.points || 0);
  const hasDiscount = points >= pointsTarget;
  const discountedCents = Math.round(proPriceCents * (100 - discountPercent) / 100);
  return {
    ...user,
    points,
    points_to_pro: Math.max(0, pointsTarget - points),
    pro_discount_percent: hasDiscount ? discountPercent : 0,
    pro_price_cents: hasDiscount ? discountedCents : proPriceCents,
  };
}

/** Adds points to the user and writes an audit row. */
async function awardPoints(userId, points, reason, refId = null) {
  const amount = Math.max(0, Math.round(Number(points || 0)));
  if (!amount) return { points: 0, total: 0 };
  await db.query('UPDATE users SET points = points + ? WHERE id = ?', [amount, userId]);
  await db.query(
    'INSERT INTO points_ledger (user_id, points, reason, ref_id) VALUES (?, ?, ?, ?)',
    [userId, amount, reason, refId]
  );
  const row = await db.one('SELECT points FROM users WHERE id = ?', [userId]);
  return { points: amount, total: Number(row?.points || 0) };
}

module.exports = {
  POINTS_PER_WORKOUT,
  evaluateCompletionEligibility,
  pointsForSession,
  loadSettings,
  getSettings,
  publicConfig,
  setSettings,
  decorateUser,
  awardPoints,
};
