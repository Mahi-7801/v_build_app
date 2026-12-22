const express = require('express');
const db = require('../db');
const config = require('../config');
const { optionalAuth, requireAuth } = require('../middleware/auth');

const router = express.Router();
const {
  generateDynamicIntakeQuestions,
  deriveUserFilterProfile,
  buildPersonalizedCatalog,
  buildPreWalkPlan,
  analyzeWalkPhysiology,
} = require('../services/aiPersonalizer');

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Patterns of movements to exclude when a user reports pain in that joint/area.
const PAIN_AVOID = {
  knee: /jump|lunge|burpee|hop|skipping|split squat|plie|knee push/i,
  lower_back: /sit-up|v-up|windshield|hyperextension|twist/i,
  back: /sit-up|v-up|windshield|hyperextension|twist/i,
  shoulder: /push-up|push up|plank|dip|burpee|mountain climber|inchworm|handstand|arm circle|arm raise|punches|pike/i,
  hip: /lunge|burpee|jump|hop|skipping|mountain climber|high stepping|butterfly|scissor|flutter|side leg|split squat/i,
  ankle: /jump|hop|skipping|calf hop|burpee/i,
  wrist: /push-up|mountain climber|burpee|inchworm|plank leg|spiderman plank/i,
  neck: /crunch|sit-up/i,
};

// Gentle / supportive moves prioritized when a user reports pain in that joint/area.
const PAIN_PREFER = {
  knee: /bridge|wall sit|quad stretch|calf stretch|side-lying|child/i,
  lower_back: /cat cow|child|bridge|cobra|knee to chest|lumbar twist/i,
  back: /cat cow|child|bridge|cobra|knee to chest/i,
  shoulder: /squat|lunge|wall sit|bridge|crunch|leg raise|calf stretch|bicycle|heel touch/i,
  hip: /wall push|push-up|arm circle|triceps dip|plank|shoulder stretch|chest stretch|crunch/i,
  ankle: /calf stretch|bridge|crunch|plank|arm|squat/i,
  wrist: /squat|lunge|crunch|bridge|leg raise|calf|stretch|wall/i,
  neck: /cat cow|shoulder|chest stretch|arm circle|child/i,
};

function buildPainReport(pains, exercises = []) {
  const names = (exercises || []).slice(0, 3).map((e) => e.name).filter(Boolean).join(', ');
  if (!pains.length) {
    return 'AI Pain Report: No joint pain selected — balanced full-range exercises assigned.';
  }
  const labels = pains.map((p) => p.label).join(' & ');
  return `AI Pain Report (${labels}): Filtered out high-load movements stressing your ${labels.toLowerCase()} and assigned safe alternatives${names ? ` including ${names}` : ''}.`;
}

function canonicalPain(raw = []) {
  const out = [];
  for (const item of raw) {
    const v = String(item || '').trim();
    if (!v || /^(none|no pain|nothing)$/i.test(v)) continue;
    const key = norm(v).replace(/\s+/g, '_');
    out.push({ label: v, key });
  }
  return out;
}

function computeBmiInfo(a = {}) {
  const rawWeightKg = Number(a.weightKg)
    || (a.weightUnit === 'kg' ? Number(a.weight) : Number(a.weight) / 2.20462)
    || 0;
  const rawHeightCm = Number(a.heightCm)
    || (a.heightUnit === 'cm' ? Number(a.heightInches) : Number(a.heightInches) * 2.54)
    || 0;
  const weightKg = Math.round(rawWeightKg * 10) / 10;
  const heightCm = Math.round(rawHeightCm);
  const valid = weightKg > 20 && weightKg < 300 && heightCm > 90 && heightCm < 260;
  const bmi = valid ? Math.round((weightKg / ((heightCm / 100) ** 2)) * 10) / 10 : 0;

  let bmiCategory = 'Balanced';
  let goalBias = 'general fitness';
  let timeSec = 30;
  let restSec = 15;
  let sets = '3';
  let reps = '12 reps';
  let impactMode = 'moderate';

  if (bmi > 0 && bmi < 18.5) {
    bmiCategory = 'Underweight';
    goalBias = 'lean strength and controlled muscle building';
    timeSec = 30;
    restSec = 20;
    sets = '3';
    reps = '8–12 controlled reps';
    impactMode = 'strength';
  } else if (bmi >= 18.5 && bmi < 25) {
    bmiCategory = 'Normal';
    goalBias = 'balanced strength, core stability, and conditioning';
    timeSec = 35;
    restSec = 15;
    sets = '3';
    reps = '12–15 reps';
    impactMode = 'balanced';
  } else if (bmi >= 25 && bmi < 30) {
    bmiCategory = 'Overweight';
    goalBias = 'steady calorie burn and metabolic endurance';
    timeSec = 30;
    restSec = 15;
    sets = '3';
    reps = '10–15 steady reps';
    impactMode = 'cardio_safe';
  } else if (bmi >= 30) {
    bmiCategory = 'Obese';
    goalBias = 'joint-friendly low-impact fat burn and mobility';
    timeSec = 25;
    restSec = 20;
    sets = '2';
    reps = '8–12 low-impact reps';
    impactMode = 'low_impact';
  }

  return { weightKg, heightCm, bmi, bmiCategory, goalBias, timeSec, restSec, sets, reps, impactMode };
}

function buildRepLabel(baseReps, repBonus = 0) {
  const m = String(baseReps || '10–12 reps').match(/(\d+)([^\d]+)(\d+)(.*)/);
  if (m && repBonus) {
    const lo = Math.max(6, Number(m[1]) + repBonus);
    const hi = Math.max(lo + 2, Number(m[3]) + repBonus);
    return `${lo}${m[2]}${hi}${m[4]}`;
  }
  const single = String(baseReps || '12 reps').match(/(\d+)(.*)/);
  if (single && repBonus) {
    return `${Math.max(6, Number(single[1]) + repBonus)}${single[2]}`;
  }
  return baseReps;
}

/**
 * Day-by-Day Performance & Progressive Overload analyzer.
 * Increases duration/reps/sets steadily as completion & active days climb,
 * or applies a recovery de-load if fatigue/skips/hard effort are detected.
 */
function computePerformanceProgression(perfInput = {}, bmiInfo = {}, pains = []) {
  const daysArr = Array.isArray(perfInput.dailyLog) ? perfInput.dailyLog : [];
  const trainedDaysFromArr = daysArr.filter((d) => Number(d?.sessions || 0) > 0).length;
  const activeDays = Math.max(
    trainedDaysFromArr,
    Number(perfInput.activeDays || 0),
    Number(perfInput.completedToday || 0) > 0 ? 1 : 0
  );
  const streakDays = Math.max(0, Number(perfInput.streakDays ?? activeDays));
  const sessions7d = Math.max(
    daysArr.reduce((acc, d) => acc + Number(d?.sessions || 0), 0),
    Number(perfInput.sessions7d || 0),
    Number(perfInput.completedToday || 0)
  );
  const completionPct = sessions7d > 0
    ? Math.max(10, Math.min(100, Math.round(Number(perfInput.completionPct ?? 100))))
    : 100;
  const effort = ['easy', 'just_right', 'hard'].includes(perfInput.effort) ? perfInput.effort : 'just_right';
  const trainedToday = Number(perfInput.completedToday || 0) > 0;
  const dayNumber = Math.max(1, activeDays + (trainedToday ? 0 : 1));
  const maxBonusCap = bmiInfo.impactMode === 'low_impact' || pains.length > 0 ? 12 : 20;

  let trend = 'steady';
  let timeBonusSec = 0;
  let repBonus = 0;
  let setsBonus = 0;
  let restDeltaSec = 0;
  let badge = `DAY ${dayNumber} · BASELINE`;
  let reason = 'Day 1 baseline calibrated to your BMI & pain profile. Complete today cleanly to unlock daily progressive increases.';

  if (effort === 'hard' || (sessions7d > 0 && completionPct < 60)) {
    trend = 'recover';
    timeBonusSec = -4;
    repBonus = -2;
    restDeltaSec = 5;
    badge = `DAY ${dayNumber} · RECOVERY`;
    reason = completionPct < 60
      ? `Completion was ${completionPct}% recently — AI eased exercise pace (+5s rest, lighter sets) to help consistency.`
      : 'Hard effort reported — AI eased work duration and added +5s rest for smart recovery today.';
  } else if ((activeDays >= 1 || effort === 'easy') && (completionPct >= 75 || effort === 'easy')) {
    trend = 'increasing';
    const progressionStep = Math.min(7, activeDays + (effort === 'easy' ? 2 : 0));
    timeBonusSec = Math.min(maxBonusCap, Math.max(3, progressionStep * 3));
    repBonus = Math.min(8, Math.floor(progressionStep / 2) * 2 + (effort === 'easy' ? 2 : 0));
    setsBonus = dayNumber >= 5 && !pains.length ? 1 : 0;
    restDeltaSec = dayNumber >= 4 && completionPct >= 90 && !pains.length ? -2 : 0;
    badge = `DAY ${dayNumber} · +${timeBonusSec}S BOOST`;
    reason = `Strong ${completionPct}% completion across ${activeDays || 1} active day(s) — AI increased time by +${timeBonusSec}s and +${repBonus} reps day-over-day.`;
  }

  const baseTimeSec = Number(bmiInfo.timeSec || 30);
  const baseRestSec = Number(bmiInfo.restSec || 15);
  const targetTimeSec = Math.max(20, baseTimeSec + timeBonusSec);
  const targetRestSec = Math.max(10, baseRestSec + restDeltaSec);
  const baseSets = Number(bmiInfo.sets || 3);
  const targetSets = Math.min(5, Math.max(2, baseSets + setsBonus));
  const painSeverity = perfInput.painSeverity === 'moderate' ? 'moderate' : 'mild';
  const severityRestAdd = pains.length > 0 && painSeverity === 'moderate' ? 5 : 0;
  const finalTimeSec = pains.length > 0 && painSeverity === 'moderate' ? Math.max(20, targetTimeSec - 5) : targetTimeSec;
  const finalRestSec = Math.min(35, targetRestSec + severityRestAdd);
  const finalSets = pains.length > 0 && painSeverity === 'moderate' ? String(Math.max(2, targetSets - 1)) : String(targetSets);

  const milestone7Day = {
    unlocked: activeDays >= 7 || streakDays >= 7,
    milestoneUnlocked: activeDays >= 7 || streakDays >= 7,
    daysDone: activeDays,
    targetDays: 7,
    badge: activeDays >= 7 ? '7-DAY COMPLETE · WEEK 2 LEVEL-UP' : `${Math.min(7, activeDays)}/7 DAYS COMPLETED`,
    motivationQuote: activeDays >= 7
      ? `7 Days Completed! ${sessions7d} workout sessions done — your body is stronger and ready for Week 2 progression.`
      : activeDays >= 3
        ? `Day ${dayNumber} Momentum! Keep showing up to unlock your 7-Day Week 2 Recommendation.`
        : 'Every rep builds your foundation. Finish 7 days to unlock your Level-Up Plan!',
  };

  const score = sessions7d === 0 && activeDays === 0
    ? 65
    : Math.max(25, Math.min(100, Math.round(
      completionPct * 0.55 + Math.min(30, activeDays * 5) + Math.min(15, streakDays * 3) + (effort === 'easy' ? 5 : effort === 'hard' ? -8 : 3)
    )));

  // Build normalized 7-day monitor timeline ending on todayDate.
  const todayIso = /^\d{4}-\d{2}-\d{2}$/.test(String(perfInput.localDate || ''))
    ? String(perfInput.localDate)
    : new Date().toISOString().slice(0, 10);
  const byDate = new Map(daysArr.map((d) => [String(d.date), d]));
  const weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const timeline = [];
  const baseDt = new Date(`${todayIso}T00:00:00Z`);
  for (let offset = -6; offset <= 0; offset++) {
    const d = new Date(baseDt.getTime() + offset * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const hit = byDate.get(iso);
    timeline.push({
      date: iso,
      label: offset === 0 ? 'Today' : weekdayShort[d.getUTCDay()],
      sessions: Number(hit?.sessions || (offset === 0 ? perfInput.completedToday || 0 : 0)),
      minutes: Math.round(Number(hit?.minutes || 0)),
      calories: Math.round(Number(hit?.calories || (offset === 0 ? perfInput.todayCalories || 0 : 0))),
      completionPct: Number(hit?.completionPct || 0),
      targetTimeSec,
    });
  }

  return {
    dayNumber,
    activeDays,
    streakDays,
    sessions7d,
    completionPct,
    score,
    effort,
    trend,
    badge,
    reason,
    timeBonusSec,
    repBonus,
    setsBonus,
    restDeltaSec,
    targetTimeSec: finalTimeSec,
    targetRestSec: finalRestSec,
    targetSets: finalSets,
    painSeverity,
    milestone7Day,
    dailyLog: timeline,
  };
}

function buildVoiceSummary({
  title, bmiInfo, pains, minutesText, focusLabel, exercises, slot = 'daily',
  completedToday = 0, todayCalories = 0, perf = null, lang = 'en',
}) {
  const topNames = (exercises || []).slice(0, 3).map((e) => String(e.name || '').toLowerCase()).filter(Boolean);
  const listText = topNames.length ? topNames.join(', ') : 'guided warm up moves';
  const weightPart = bmiInfo.weightKg > 0 ? `your body weight of ${bmiInfo.weightKg} kilograms and ` : '';

  if (lang === 'te') {
    const greet = slot === 'morning' ? 'శుభోదయం!' : slot === 'evening' ? 'శుభ సాయంత్రం!' : '';
    const donePart = slot === 'evening' && completedToday > 0
      ? `ఈరోజు మీరు ${completedToday} వర్కౌట్ పూర్తి చేసి ${Math.round(todayCalories)} కేలరీలు బర్న్ చేశారు. రాత్రికి రికవరీ వ్యాయామాలు సిద్ధంగా ఉన్నాయి.`
      : '';
    const progPart = perf && perf.dayNumber > 1 && perf.timeBonusSec > 0
      ? `రోజు ${perf.dayNumber} ప్రోగ్రెషన్‌తో ప్రతి వ్యాయామం ${perf.timeBonusSec} సెకన్లు పెరిగింది.`
      : '';
    const bmiPart = bmiInfo.bmi > 0
      ? `మీ బరువు ${bmiInfo.weightKg || ''} కిలోలు, బి ఎం ఐ ${bmiInfo.bmi} (${bmiInfo.bmiCategory}).`
      : '';
    const painPart = pains.length
      ? `${pains.map((p) => p.label).join(', ')} నొప్పిని రక్షించే సురక్షిత వ్యాయామాలు ఎంచుకున్నాము.`
      : '';
    return `${greet} ${bmiPart} ${progPart} ${donePart} ${painPart} మీ కోసం ${exercises.length} వ్యాయామాలు ఉన్నాయి: ${listText}.`
      .replace(/\s+/g, ' ').trim();
  }

  const parts = [];
  if (slot === 'morning') {
    parts.push('Good morning!');
  } else if (slot === 'midday') {
    parts.push('Quick midday reset!');
  } else if (slot === 'bedtime') {
    parts.push('Time to unwind before rest.');
  } else if (slot === 'evening') {
    if (completedToday > 0) {
      parts.push(`Good evening! You completed ${completedToday} workout${completedToday > 1 ? 's' : ''} and burned ${Math.round(todayCalories)} calories today, so tonight shifts to targeted recovery and control.`);
    } else {
      parts.push('Good evening! You have not logged a session yet today, so here is a fresh evening routine to hit your goal.');
    }
  }

  if (bmiInfo.bmi > 0) {
    parts.push(`Based on ${weightPart}your B M I is ${bmiInfo.bmi} in the ${bmiInfo.bmiCategory} range, prioritizing ${bmiInfo.goalBias}.`);
  } else {
    parts.push(`Here is your personalized workout plan: ${title.toLowerCase()}.`);
  }
  if (perf && perf.trend === 'increasing' && perf.timeBonusSec > 0) {
    parts.push(`On Day ${perf.dayNumber} with a ${perf.completionPct}% completion rate, your AI Coach increased exercise time by +${perf.timeBonusSec} seconds per move.`);
  } else if (perf && perf.trend === 'recover') {
    parts.push(`On Day ${perf.dayNumber}, your AI Coach eased intensity and added extra rest to support recovery.`);
  }
  if (pains.length) {
    parts.push(`To protect your ${pains.map((p) => p.label.toLowerCase()).join(' and ')}, jumping and stressful movements were replaced with safer alternatives.`);
  }
  parts.push(`Your ${exercises.length}-exercise ${slot === 'daily' ? '' : `${slot} `}set for ${focusLabel} takes ${minutesText}: ${listText}. Tap Start Workout whenever you are ready.`);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function buildNotificationText({ slot = 'daily', bmiInfo, pains, exercises = [], completedToday = 0 }) {
  const top = exercises.slice(0, 2).map((e) => e.name).filter(Boolean).join(', ');
  const more = exercises.length > 2 ? ` +${exercises.length - 2} more` : '';
  const slotTitle = slot === 'morning'
    ? (bmiInfo.bmi > 0 ? `Morning Coach · BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory})` : 'Morning AI Coach Ready')
    : slot === 'evening'
      ? (completedToday > 0 ? 'Evening Recovery & Core Check-In' : `Evening AI Coach · ${bmiInfo.bmi > 0 ? `BMI ${bmiInfo.bmi}` : 'Daily Goal'}`)
      : 'Smart Workout Coach';
  const safeTag = pains.length ? `${pains[0].label}-safe: ` : '';
  const body = top
    ? `${safeTag}${top}${more}. Tap to hear your personalized voice brief.`
    : 'Tap to hear your personalized BMI & pain-safe voice plan.';
  return { notificationTitle: slotTitle, notificationBody: body };
}

let cachedExercises = { list: [], at: 0 };
async function loadDbExercises() {
  if (cachedExercises.list.length && Date.now() - cachedExercises.at < 60_000) {
    return cachedExercises.list;
  }
  try {
    const rows = await db.query(
      `SELECT id, action_id, slug, name, unit, primary_muscle, level,
              calories_per_unit, image_path, lottie_path, audio_url
       FROM exercises
       WHERE name NOT LIKE 'Exercise %'
       ORDER BY level ASC, id ASC`
    );
    cachedExercises = { list: rows, at: Date.now() };
    return rows;
  } catch {
    return [];
  }
}

function matchExerciseRow(exRows, rawName) {
  const needle = norm(rawName);
  if (!needle || !exRows.length) return null;
  return (
    exRows.find((e) => norm(e.name) === needle)
    || exRows.find((e) => norm(e.name).includes(needle) || needle.includes(norm(e.name)))
    || null
  );
}

function selectSafePool(exRows, areas, pains, impactMode, levelNum, slot = 'daily', excludeExerciseNames = []) {
  const avoidPatterns = pains.map((p) => PAIN_AVOID[p.key]).filter(Boolean);
  if (impactMode === 'low_impact') avoidPatterns.push(/jump|burpee|hop/i);
  const preferPatterns = pains.map((p) => PAIN_PREFER[p.key]).filter(Boolean);
  const excludeSet = new Set((excludeExerciseNames || []).map((n) => norm(n)).filter(Boolean));

  const areaSynonyms = {
    arm: 'arm|tricep|bicep|punch|push|dip|shoulder|upper',
    arms: 'arm|tricep|bicep|punch|push|dip|shoulder|upper',
    chest: 'chest|push|dip|pectoral|arm',
    abs: 'abs|core|crunch|plank|heel|flutter|bicycle|sit|abdominal',
    leg: 'leg|squat|glute|bridge|calf|lunge|thigh|wall sit',
    legs: 'leg|squat|glute|bridge|calf|lunge|thigh|wall sit',
    stretch: 'stretch|pose|cobra|cat|child|mobility|relief',
  };
  const areaRegex = areas.length && !areas.includes('Full Body')
    ? new RegExp(areas.map((a) => areaSynonyms[norm(a)] || norm(a)).join('|'), 'i')
    : null;

  const safe = exRows.filter((ex) => {
    const label = `${ex.name} ${ex.slug || ''}`;
    if (avoidPatterns.some((rx) => rx.test(label))) return false;
    if (excludeSet.has(norm(ex.name))) return false;
    return Number(ex.level || 1) <= Math.max(1, levelNum + 1);
  });
  const relaxedSafe = safe.length >= 5
    ? safe
    : exRows.filter((ex) => !avoidPatterns.some((rx) => rx.test(`${ex.name} ${ex.slug || ''}`)));
  const pool = relaxedSafe.length >= 5 ? relaxedSafe : exRows;

  // Prioritize requested muscle area while protecting injured joints.
  return [...pool].sort((a, b) => {
    const aText = `${a.name} ${a.primary_muscle || ''}`;
    const bText = `${b.name} ${b.primary_muscle || ''}`;
    const aArea = areaRegex && areaRegex.test(aText) ? 5 : 0;
    const bArea = areaRegex && areaRegex.test(bText) ? 5 : 0;
    const aPref = preferPatterns.some((rx) => rx.test(aText)) ? 2 : 0;
    const bPref = preferPatterns.some((rx) => rx.test(bText)) ? 2 : 0;
    const morningRx = /warm|stretch|bridge|plank|arm circle|jack|squat|cat cow|push/i;
    const middayRx = /stretch|wall|crunch|arm circle|cat cow|child|plank/i;
    const eveningRx = /stretch|pose|cobra|bridge|plank|crunch|wall sit|calf|quad|shoulder/i;
    const bedtimeRx = /stretch|pose|child|cobra|cat cow|lumbar|quad|calf|butterfly/i;
    const slotRx = slot === 'morning' ? morningRx
      : slot === 'midday' ? middayRx
        : slot === 'bedtime' ? bedtimeRx
          : slot === 'evening' ? eveningRx
            : null;
    const aSlot = slotRx && slotRx.test(aText) ? 1 : 0;
    const bSlot = slotRx && slotRx.test(bText) ? 1 : 0;
    return (bArea + bPref + bSlot) - (aArea + aPref + aSlot) || Number(a.level || 1) - Number(b.level || 1);
  });
}

function toPlayableExercise(row, fallbackName, i, bmiInfo, pains, customNote, perf = null) {
  const painNote = pains.length && i < pains.length
    ? `Low-impact choice to protect your ${pains[i].label.toLowerCase()}.`
    : pains.length
      ? `Safe joint-friendly pace — protect your ${pains[0].label.toLowerCase()}.`
      : (perf && perf.trend === 'increasing' && perf.timeBonusSec > 0 && i === 0)
        ? `Day ${perf.dayNumber} boost (+${perf.timeBonusSec}s) based on performance.`
        : 'Controlled movement with steady breathing.';
  return {
    id: row?.id ? Number(row.id) : 100000 + i,
    exercise_id: row?.id ? Number(row.id) : null,
    action_id: row?.action_id !== undefined && row?.action_id !== null ? Number(row.action_id) : 15,
    sequence: i + 1,
    slug: row?.slug || `ai-${i + 1}`,
    name: row?.name || fallbackName,
    unit: row?.unit || 's',
    time_sec: perf ? perf.targetTimeSec : bmiInfo.timeSec,
    rest_sec: perf ? perf.targetRestSec : bmiInfo.restSec,
    rounds: 1,
    image_path: row?.image_path || null,
    lottie_path: row?.lottie_path || null,
    audio_url: row?.audio_url || null,
    calories_per_unit: Number(row?.calories_per_unit || 0.12),
    sets: perf ? perf.targetSets : bmiInfo.sets,
    reps: perf ? buildRepLabel(bmiInfo.reps, perf.repBonus) : bmiInfo.reps,
    note: customNote || painNote,
  };
}

/** Deterministic, BMI + pain + progression + slot + variation-aware plan builder using real DB exercises. */
function fallbackPlan(a, exRows = []) {
  const validSlots = ['morning', 'midday', 'evening', 'bedtime', 'daily'];
  const slot = validSlots.includes(a.slot) ? a.slot : 'daily';
  const completedToday = Math.max(0, Number(a.completedToday || 0));
  const todayCalories = Math.max(0, Number(a.todayCalories || 0));
  const level = String(a.pushupLevel || a.level || 'beginner').toLowerCase();
  const baseLevelNum = level === 'advanced' ? 3 : level === 'intermediate' ? 2 : 1;
  const pains = [...canonicalPain(a.concerns || a.painAreas || [])];
  for (const hc of (a.healthConditions || [])) {
    const s = String(hc || '');
    if (/bp|heart|asthma|breath|fatigue|diabet/i.test(s)) pains.push({ label: s, key: 'ankle' });
    else if (/back|spine|posture/i.test(s)) pains.push({ label: s, key: 'lower_back' });
    else if (/injury|knee/i.test(s)) pains.push({ label: s, key: 'knee' });
  }
  const bmiInfo = computeBmiInfo(a);
  const perf = computePerformanceProgression(
    {
      ...(a.performanceInput || {}),
      completedToday,
      todayCalories,
      localDate: a.localDate,
      effort: a.effort || a.performanceInput?.effort,
      painSeverity: a.painSeverity || a.performanceInput?.painSeverity,
    },
    bmiInfo,
    pains
  );
  const levelNum = !pains.length && perf.trend === 'increasing' && perf.dayNumber >= 5
    ? Math.min(3, baseLevelNum + 1)
    : baseLevelNum;
  const levelLabel = levelNum === 3 ? 'Advanced' : levelNum === 2 ? 'Intermediate' : 'Beginner';

  const variation = Math.max(0, Number(a.variation || 0));
  const rawAreas = a.focusAreas?.length ? [...a.focusAreas] : ['Full Body'];
  const allFocusPool = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'];
  const areas = slot === 'bedtime' && !a.lockFocus
    ? ['Stretch']
    : slot === 'midday' && !a.lockFocus
      ? ['Stretch', 'Abs']
      : slot === 'evening' && completedToday > 0 && !a.lockFocus
        ? ['Stretch', 'Abs']
        : variation > 0 && rawAreas.length === 1 && !a.lockFocus
          ? [rawAreas[0], allFocusPool[(allFocusPool.indexOf(rawAreas[0]) + variation) % allFocusPool.length]]
          : rawAreas;

  const durationMin = Number(a.durationMin)
    || (slot === 'bedtime' ? 8 : slot === 'midday' ? 7 : slot === 'evening' && completedToday > 0 ? 10 : levelNum === 3 ? 20 : levelNum === 2 ? 15 : 10);
  const count = Math.min(9, Math.max(3, Math.round(durationMin / 2.2)));

  const staticPool = [
    { name: 'BUTT BRIDGE', action_id: 48, primary_muscle: 'Legs' },
    { name: 'WALL SIT', action_id: 36, primary_muscle: 'Legs' },
    { name: 'SQUATS', action_id: 21, primary_muscle: 'Legs' },
    { name: 'ABDOMINAL CRUNCHES', action_id: 0, primary_muscle: 'Abs' },
    { name: 'HEEL TOUCH', action_id: 127, primary_muscle: 'Abs' },
    { name: 'CALF STRETCH LEFT', action_id: 201, primary_muscle: 'Stretch' },
    { name: 'CAT COW POSE', action_id: 141, primary_muscle: 'Stretch' },
    { name: 'CHILD\'S POSE', action_id: 144, primary_muscle: 'Stretch' },
    { name: 'COBRA STRETCH', action_id: 198, primary_muscle: 'Stretch' },
    { name: 'CHEST STRETCH', action_id: 143, primary_muscle: 'Stretch' },
    { name: 'WALL PUSH-UPS', action_id: 17, primary_muscle: 'Arm' },
    { name: 'ARM CIRCLES', action_id: 61, primary_muscle: 'Arm' },
    { name: 'TRICEPS DIPS', action_id: 18, primary_muscle: 'Arm' },
    { name: 'PLANK', action_id: 3, primary_muscle: 'Abs' },
  ];
  const effectivePool = exRows.length ? exRows : staticPool;
  const sortedPool = selectSafePool(effectivePool, areas, pains, bmiInfo.impactMode, levelNum, slot, a.excludeExerciseNames || []);
  const offset = sortedPool.length > count ? (variation * 3) % Math.max(1, sortedPool.length - count) : 0;
  const pickedRows = sortedPool.slice(offset, offset + count);

  const exercises = pickedRows.map((row, i) => toPlayableExercise(row, row.name, i, bmiInfo, pains, null, perf));

  const days = Math.min(7, Math.max(1, Number(a.weeklyDays || 3)));
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const start = Math.max(0, dayNames.indexOf(a.firstDayOfWeek));
  const goalText = { lose_weight: 'fat loss', build_muscle: 'muscle gain', keep_fit: 'staying fit', stay_fit: 'staying fit' }[a.goal] || 'fitness';

  const slotPrefix = slot === 'morning'
    ? 'MORNING '
    : slot === 'midday'
      ? 'MIDDAY RESET '
      : slot === 'bedtime'
        ? 'BEDTIME RELIEF '
        : slot === 'evening'
          ? (completedToday > 0 ? 'EVENING RECOVERY ' : 'EVENING ')
          : '';
  const variantPrefix = variation > 0 ? ['CUSTOM ', 'ALTERNATIVE ', 'FRESH ', 'BALANCED '][variation % 4] : '';
  const painTag = pains.length ? ` · ${pains[0].label.toUpperCase()} SAFE` : '';
  const bmiTag = bmiInfo.bmi > 0 ? ` (${bmiInfo.bmiCategory})` : '';
  const title = `${slotPrefix}${variantPrefix}${goalText} PLAN FOR ${areas.join(' + ')}${painTag}`.toUpperCase();
  const focusLabel = areas.join(', ');
  const minutesText = `${Math.max(4, Math.round(exercises.length * (perf.targetTimeSec + perf.targetRestSec) / 60))}–${durationMin} Min`;
  const voiceSummary = buildVoiceSummary({
    title, bmiInfo, pains, minutesText, focusLabel, exercises,
    slot, completedToday, todayCalories, perf, lang: a.lang || 'en',
  });
  const { notificationTitle, notificationBody } = buildNotificationText({
    slot, bmiInfo, pains, exercises, completedToday,
  });

  return {
    slot,
    title,
    subtitle: `${levelLabel} · Day ${perf.dayNumber} · ${perf.score} Score${bmiTag}${pains.length ? ` · Safe for ${pains.map((p) => p.label).join(', ')}` : ''}`,
    summary: bmiInfo.bmi > 0
      ? `Day ${perf.dayNumber} (${perf.trend === 'increasing' ? `+${perf.timeBonusSec}s AI progress` : perf.trend === 'recover' ? 'recovery pace' : 'baseline'}) for BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory}) targeting ${focusLabel}.`
      : `Day ${perf.dayNumber} (${perf.trend === 'increasing' ? `+${perf.timeBonusSec}s AI progress` : 'steady pace'}) for ${levelLabel.toLowerCase()} level targeting ${focusLabel}.`,
    bmi: bmiInfo.bmi,
    bmiCategory: bmiInfo.bmiCategory,
    painAreas: pains.map((p) => p.label),
    safetyNote: pains.length
      ? `High-stress exercises affecting your ${pains.map((p) => p.label.toLowerCase()).join(', ')} were filtered out automatically.`
      : 'No pain restrictions active — standard joint-friendly pacing applied.',
    painReport: buildPainReport(pains, exercises),
    performance: perf,
    milestone7Day: perf.milestone7Day,
    voiceSummary,
    notificationTitle,
    notificationBody,
    completedToday,
    todayCalories: Math.round(todayCalories),
    stats: [
      { label: 'Daily Time', value: minutesText },
      { label: 'Level', value: levelLabel },
      { label: 'Target area', value: focusLabel },
      { label: 'BMI Focus', value: bmiInfo.bmi > 0 ? `${bmiInfo.bmi} · ${bmiInfo.bmiCategory}` : 'No Equipment' },
    ],
    exercises,
    weeklySchedule: Array.from({ length: 7 }, (_, i) => {
      const rotation = pains.length
        ? ['Low-Impact Burn', 'Core & Stability', 'Gentle Mobility', 'Upper / Core Mix', 'Active Stretch', 'Joint-Safe Circuit', 'Recovery Rest']
        : ['Full Body Burn', 'Abs & Core', 'Upper Body', 'Active Stretch', 'Leg Power', 'Cardio Circuit', 'Recovery Rest'];
      const focusItem = rotation[i % rotation.length];
      const dayStepMin = Math.min(30, durationMin + (perf.milestone7Day.unlocked ? 4 : 0) + (i === 6 ? -5 : Math.floor(i / 2)));
      return {
        day: dayNames[(start + i) % 7],
        dayNumber: i + 1 + (perf.milestone7Day.unlocked ? 7 : 0),
        focus: focusItem,
        minutes: Math.max(6, dayStepMin),
        isRest: i === 6,
        badge: i === 6 ? 'Active Rest' : perf.milestone7Day.unlocked ? 'Week 2 Step-Up' : `Day ${i + 1}`,
      };
    }),
    report: {
      assessment: voiceSummary,
      strengths: [
        `Aligned to ${goalText}`,
        bmiInfo.bmi > 0 ? `BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory}) intensity` : `${levelLabel} intensity match`,
        pains.length ? `Joint-safe plan protecting ${pains.map((p) => p.label.toLowerCase()).join(', ')}` : 'Pain-free full range selection',
      ],
      focusPoints: [...areas, ...pains.map((p) => p.label)],
      recommendations: [
        `Train on ${dayNames[start % 7]} and stay consistent ${days} days per week`,
        pains.length ? `Stop immediately if you feel sharp pain in your ${pains.map((p) => p.label.toLowerCase()).join(', ')}` : 'Warm up for 2–3 minutes before starting',
        `Rest ${perf.targetRestSec}s between exercises (${perf.reason})`,
      ],
    },
    generatedBy: 'smart_engine',
  };
}

function buildPrompt(a, candidateNames, bmiInfo, pains, perf = null) {
  const excludes = Array.isArray(a.excludeTitles) ? a.excludeTitles.slice(0, 6) : [];
  const slot = a.slot === 'morning' || a.slot === 'evening' || a.slot === 'midday' || a.slot === 'bedtime' ? a.slot : 'daily';
  const completedToday = Math.max(0, Number(a.completedToday || 0));
  const todayCalories = Math.max(0, Number(a.todayCalories || 0));
  const healthConds = Array.isArray(a.healthConditions) ? a.healthConditions.filter((c) => c && !/^(none|healthy)/i.test(c)) : [];
  const userName = String(a.userName || '').trim();
  const energyNote = a.energyLevel ? `Current energy level: ${a.energyLevel}.` : '';
  const feedbackNote = a.issueNote ? `Recent feedback/issue: "${String(a.issueNote).slice(0, 180)}".` : '';
  return `You are a certified personal trainer designing a safe, personalized home workout plan${userName ? ` exclusively for ${userName}` : ''}.

USER PROFILE:
- User Name: ${userName || 'Member'}
- Time slot: ${slot} (${slot === 'morning' ? 'energizing morning activation' : slot === 'midday' ? 'quick desk posture reset' : slot === 'bedtime' ? 'gentle bedtime stretch & relaxation' : slot === 'evening' ? (completedToday > 0 ? 'evening recovery/stretch after daytime workout' : 'evening catch-up session') : 'general daily session'})
- Goal: ${a.goal || 'keep_fit'}
- Level: ${a.pushupLevel || a.level || 'beginner'}
- Health Conditions (CRITICAL — respect medical/stamina safety): ${healthConds.length ? healthConds.join(', ') : 'General healthy'}
- Day-by-Day Performance: ${perf ? `Day ${perf.dayNumber} · ${perf.score} Score · ${perf.trend} (${perf.timeBonusSec >= 0 ? `+${perf.timeBonusSec}` : perf.timeBonusSec}s/move, sets=${perf.targetSets})` : 'Day 1 Baseline'}
- Focus areas: ${(a.focusAreas || ['Full Body']).join(', ')}
- Pain / discomfort areas (MUST avoid aggravating moves): ${pains.length ? pains.map((p) => p.label).join(', ') : 'None (pain-free)'}
- Pain severity: ${a.painSeverity || 'mild'}
- Body Weight / BMI: ${bmiInfo.weightKg > 0 ? `${bmiInfo.weightKg} kg, ` : ''}${bmiInfo.bmi > 0 ? `BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory}) -> ${bmiInfo.goalBias}` : 'Not provided'}
- Completed workouts today: ${completedToday} (${Math.round(todayCalories)} kcal)
- ${energyNote} ${feedbackNote}
- Variation number (pick fresh exercise variety if > 0): ${Number(a.variation || 0)}
- Titles to avoid repeating: ${excludes.length ? excludes.join('; ') : 'None'}
- Target duration minutes: ${Number(a.durationMin || 15)}

AVAILABLE SAFE DATABASE EXERCISES (pick ONLY names from this list):
${candidateNames.join(', ')}

Return ONLY valid JSON with this exact structure (no markdown):
{
  "title": "SHORT UPPERCASE PLAN TITLE",
  "subtitle": "one short line",
  "summary": "2 concise sentences mentioning BMI, goal, and pain safety if any",
  "voiceSummary": "2-3 natural spoken sentences a TTS voice coach can read aloud summarizing BMI tier, pain precautions, and exercises",
  "safetyNote": "short safety tip",
  "stats": [
    {"label":"Daily Time","value":"e.g. 12-15 Min"},
    {"label":"Level","value":"Beginner/Intermediate/Advanced"},
    {"label":"Target area","value":"area names"},
    {"label":"BMI Focus","value":"BMI value and tier"}
  ],
  "exercises": [
    {"name":"exact exercise name from list","sets":"3","reps":"12 reps","note":"short pain-safe coaching tip"}
  ],
  "weeklySchedule": [
    {"day":"Day 1","focus":"focus"}
  ],
  "report": {
    "assessment": "3 sentences analyzing BMI, pain constraints, and goal",
    "strengths": ["2-3 short points"],
    "focusPoints": ["2-4 short points"],
    "recommendations": ["3 short actionable points"]
  }
}

Rules:
- Pick 6-7 exercises STRICTLY from AVAILABLE SAFE DATABASE EXERCISES.
- If pain areas are specified, NEVER suggest jumping/aggravating exercises for that joint.
- Match weeklySchedule length to ${Number(a.weeklyDays || 3)} days.`;
}

async function loadUserSnapshot(req, body = {}) {
  const clientPerf = body.performanceInput || {};
  const out = {
    weightKg: body.weightKg ?? body.weight ?? null,
    heightCm: body.heightCm ?? null,
    goal: body.goal || 'keep_fit',
    level: body.pushupLevel || body.level || 'beginner',
    pushupLevel: body.pushupLevel || body.level || 'beginner',
    focusAreas: Array.isArray(body.focusAreas) ? body.focusAreas : null,
    concerns: Array.isArray(body.concerns) ? body.concerns : null,
    healthConditions: Array.isArray(body.healthConditions) ? body.healthConditions : null,
    weeklyDays: body.weeklyDays || null,
    firstDayOfWeek: body.firstDayOfWeek || null,
    userName: req.user?.display_name || body.userName || '',
    preferredVoiceLang: body.preferredVoiceLang || 'en',
    morningTime: '07:30',
    eveningTime: '18:30',
    tzOffsetMin: Number.isFinite(Number(body.tzOffsetMin)) ? Number(body.tzOffsetMin) : -330,
    completedToday: Number(body.completedToday || 0),
    todayCalories: Number(body.todayCalories || 0),
    weightTrendKg: Number(body.weightTrendKg || 0),
    performanceInput: { ...clientPerf },
    lang: body.lang || 'en',
  };
  if (!req.user?.id || req.user.is_admin) return out;
  try {
    const todayDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.localDate || ''))
      ? String(body.localDate)
      : new Date().toISOString().slice(0, 10);
    const [settings, healthRows, todayRow, recentDays] = await Promise.all([
      db.one(
        `SELECT weight_kg, height_cm, goal_type, difficulty, language,
                focus_areas_json, concerns_json, health_conditions_json,
                main_goal, pushup_level, weekly_days, first_day_of_week,
                preferred_voice_lang, morning_time, evening_time, tz_offset_min,
        diet_type, eating_schedule_json, bedtime_time, wake_time,
        intake_qa_json, ai_filter_profile_json, intake_complete
         FROM user_settings WHERE user_id = ?`,
        [req.user.id]
      ),
      db.query('SELECT weight_kg FROM health_records WHERE user_id = ? AND weight_kg IS NOT NULL ORDER BY record_date DESC LIMIT 2', [req.user.id]),
      db.one(
        `SELECT COUNT(*) AS sessions_done, COALESCE(SUM(total_calories), 0) AS calories_done
         FROM workout_sessions
         WHERE user_id = ? AND status = 'completed' AND DATE(COALESCE(completed_at, started_at)) = ?`,
        [req.user.id, todayDate]
      ),
      db.query(
        `SELECT DATE_FORMAT(DATE(COALESCE(completed_at, started_at)), '%Y-%m-%d') AS d,
                COUNT(*) AS sessions,
                ROUND(COALESCE(SUM(duration_sec), 0) / 60) AS minutes,
                ROUND(COALESCE(SUM(total_calories), 0)) AS calories,
                ROUND(AVG(CASE WHEN exercises_total > 0 THEN LEAST(100, (exercises_done / exercises_total) * 100) ELSE 100 END)) AS completionPct
         FROM workout_sessions
         WHERE user_id = ? AND status = 'completed' AND COALESCE(completed_at, started_at) >= DATE_SUB(CURDATE(), INTERVAL 14 DAY)
         GROUP BY DATE(COALESCE(completed_at, started_at))
         ORDER BY d ASC`,
        [req.user.id]
      ),
    ]);
    const parseArr = (raw) => {
      if (Array.isArray(raw)) return raw;
      if (!raw || typeof raw !== 'string') return [];
      try { const p = JSON.parse(raw); return Array.isArray(p) ? p : []; } catch { return []; }
    };
    if (!out.weightKg && healthRows[0]?.weight_kg) out.weightKg = Number(healthRows[0].weight_kg);
    if (!out.weightKg && settings?.weight_kg) out.weightKg = Number(settings.weight_kg);
    if (!out.heightCm && settings?.height_cm) out.heightCm = Number(settings.height_cm);
    if (healthRows.length >= 2) {
      out.weightTrendKg = Math.round((Number(healthRows[0].weight_kg) - Number(healthRows[1].weight_kg)) * 10) / 10;
    }
    if (!body.goal && (settings?.main_goal || settings?.goal_type)) out.goal = settings.main_goal || settings.goal_type;
    if (!body.lang && settings?.language) out.lang = settings.language;
    if (settings?.preferred_voice_lang) out.preferredVoiceLang = settings.preferred_voice_lang;
    out.language = settings?.language || 'en';
    out.dietType = body.dietType || settings?.diet_type || null;
    out.eatingSchedule = body.eatingSchedule || db.parseJson(settings?.eating_schedule_json, null);
    out.bedtimeTime = body.bedtimeTime || settings?.bedtime_time || null;
    out.wakeTime = body.wakeTime || settings?.wake_time || null;
    out.intakeQa = Array.isArray(body.intakeQa) ? body.intakeQa : db.parseJson(settings?.intake_qa_json, null);
    out.aiFilterProfile = body.aiFilterProfile || db.parseJson(settings?.ai_filter_profile_json, null);
    out.intakeComplete = !!settings?.intake_complete;
    if (settings?.morning_time) out.morningTime = settings.morning_time;
    if (settings?.evening_time) out.eveningTime = settings.evening_time;
    if (settings?.tz_offset_min !== null && settings?.tz_offset_min !== undefined) out.tzOffsetMin = Number(settings.tz_offset_min);
    if (!out.focusAreas?.length) {
      const dbFocus = parseArr(settings?.focus_areas_json);
      if (dbFocus.length) out.focusAreas = dbFocus;
    }
    if (!out.concerns?.length) {
      const dbConcerns = parseArr(settings?.concerns_json);
      if (dbConcerns.length) out.concerns = dbConcerns;
    }
    if (!out.healthConditions?.length) {
      const dbHealth = parseArr(settings?.health_conditions_json);
      if (dbHealth.length) out.healthConditions = dbHealth;
    }
    if (!body.pushupLevel && settings?.pushup_level) {
      out.pushupLevel = settings.pushup_level;
      out.level = settings.pushup_level;
    }
    if (!out.weeklyDays && settings?.weekly_days) out.weeklyDays = Number(settings.weekly_days);
    if (!out.firstDayOfWeek && settings?.first_day_of_week) out.firstDayOfWeek = settings.first_day_of_week;
    const uProRow = await db.one('SELECT is_pro, pro_expires_at FROM users WHERE id = ?', [req.user.id]).catch(() => null);
    out.isPro = !!(uProRow?.is_pro || req.user?.is_pro);
    out.isAdmin = !!req.user?.is_admin;
    // Also detect yesterday's feedback issue to adjust today's recovery safely
    const lastFeedback = await db.one(
      'SELECT day_feedback_json FROM user_daily_ai_plans WHERE user_id = ? AND plan_date < ? AND day_feedback_json IS NOT NULL ORDER BY plan_date DESC LIMIT 1',
      [req.user.id, todayDate]
    ).catch(() => null);
    if (lastFeedback?.day_feedback_json) {
      try {
        const fb = typeof lastFeedback.day_feedback_json === 'string'
          ? JSON.parse(lastFeedback.day_feedback_json) : lastFeedback.day_feedback_json;
        if (Array.isArray(fb?.pains) && fb.pains.length) {
          out.concerns = Array.from(new Set([...(out.concerns || []), ...fb.pains]));
        }
        if (fb?.issueNote) out.issueNote = fb.issueNote;
        if (fb?.feeling === 'hard' || fb?.feeling === 'pain') out.effort = out.effort || 'hard';
      } catch { /* ignore */ }
    }
    if (todayRow) {
      out.completedToday = Math.max(out.completedToday, Number(todayRow.sessions_done || 0));
      out.todayCalories = Math.max(out.todayCalories, Number(todayRow.calories_done || 0));
    }
    if (Array.isArray(recentDays) && recentDays.length) {
      const mergedMap = new Map();
      for (const d of clientPerf.dailyLog || []) mergedMap.set(String(d.date), d);
      for (const r of recentDays) {
        const key = String(r.d);
        const cur = mergedMap.get(key);
        mergedMap.set(key, {
          date: key,
          sessions: Math.max(Number(cur?.sessions || 0), Number(r.sessions || 0)),
          minutes: Math.max(Number(cur?.minutes || 0), Number(r.minutes || 0)),
          calories: Math.max(Number(cur?.calories || 0), Number(r.calories || 0)),
          completionPct: Math.max(Number(cur?.completionPct || 0), Number(r.completionPct || 100)),
        });
      }
      const mergedArr = Array.from(mergedMap.values()).sort((a, b) => String(a.date).localeCompare(String(b.date)));
      const avgComp = mergedArr.reduce((acc, x) => acc + Number(x.completionPct || 100), 0) / mergedArr.length;
      out.performanceInput = {
        ...out.performanceInput,
        activeDays: Math.max(Number(clientPerf.activeDays || 0), mergedArr.length),
        sessions7d: mergedArr.reduce((acc, x) => acc + Number(x.sessions || 0), 0),
        completionPct: Math.round(avgComp),
        dailyLog: mergedArr,
      };
    }
  } catch {
    /* non-fatal: fall back cleanly to client body parameters */
  }
  return out;
}

async function generateSlotPlan(answers, exRows) {
  const base = fallbackPlan(answers, exRows);
  const apiKey = (process.env.GROQ_API_KEY || config.groq.apiKey || '').trim();
  const model = (process.env.GROQ_MODEL || config.groq.model || 'openai/gpt-oss-20b').trim();

  if (!apiKey) return { ...base, groqStatus: 'missing_groq_api_key' };

  try {
  const effectiveHealthPains = [...canonicalPain(answers.concerns || answers.painAreas || [])];
    for (const hc of (answers.healthConditions || [])) {
      const s = String(hc || '');
      if (/bp|heart|asthma|breath|fatigue|diabet/i.test(s)) {
        effectiveHealthPains.push({ label: s, key: 'ankle' }); // treat cardiovascular/stamina cautions as low-impact
      } else if (/back|spine|posture/i.test(s)) {
        effectiveHealthPains.push({ label: s, key: 'lower_back' });
      } else if (/injury|knee/i.test(s)) {
        effectiveHealthPains.push({ label: s, key: 'knee' });
      }
    }
    const pains = effectiveHealthPains;
    const bmiInfo = computeBmiInfo(answers);
    const levelNum = String(answers.pushupLevel || answers.level || 'beginner') === 'advanced'
      ? 3
      : String(answers.pushupLevel || answers.level || 'beginner') === 'intermediate' ? 2 : 1;
    const validSlots = ['morning', 'midday', 'evening', 'bedtime', 'daily'];
    const slot = validSlots.includes(answers.slot) ? answers.slot : 'daily';
    const safePool = selectSafePool(
      exRows, answers.focusAreas || ['Full Body'], pains, bmiInfo.impactMode, levelNum, slot, answers.excludeExerciseNames || []
    );
    const candidateNames = safePool.slice(0, 45).map((e) => e.name);

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: buildPrompt(answers, candidateNames, bmiInfo, pains, base.performance) }],
        temperature: 0.45,
        max_completion_tokens: 1500,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error('[ai] groq error', response.status, text.slice(0, 300));
      return { ...base, groqStatus: `http_${response.status}` };
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    const plan = JSON.parse(content || '{}');
    if (!plan.title || !Array.isArray(plan.exercises) || !plan.exercises.length) {
      return { ...base, groqStatus: 'empty_json' };
    }

    // Hydrate every AI-picked exercise against real DB exercise rows so animations & audio play.
    const playable = plan.exercises.map((item, i) => {
      const hit = matchExerciseRow(safePool, item.name) || safePool[i % Math.max(1, safePool.length)] || null;
      return toPlayableExercise(hit, item.name || hit?.name || `Exercise ${i + 1}`, i, bmiInfo, pains, item.note, base.performance);
    });
    const { notificationTitle, notificationBody } = buildNotificationText({
      slot, bmiInfo, pains, exercises: playable, completedToday: answers.completedToday || 0,
    });

    return {
      ...base,
      ...plan,
      slot,
      exercises: playable,
      bmi: bmiInfo.bmi,
      bmiCategory: bmiInfo.bmiCategory,
      painAreas: pains.map((p) => p.label),
      painReport: plan.painReport || buildPainReport(pains, playable),
      performance: base.performance,
      voiceSummary: answers.lang === 'te' ? base.voiceSummary : (plan.voiceSummary || base.voiceSummary),
      notificationTitle,
      notificationBody,
      generatedBy: 'groq',
      groqStatus: 'ok',
    };
  } catch (e) {
    console.error('[ai] generation failed:', e.message);
    return { ...base, groqStatus: `error_${e.message}` };
  }
}

router.post('/plan', optionalAuth, async (req, res) => {
  const answers = req.body || {};
  const snap = await loadUserSnapshot(req, answers);
  const merged = { ...answers, ...snap };
  const exRows = await loadDbExercises();
  const plan = await generateSlotPlan(merged, exRows);
  return res.json(plan);
});

/** Generate personalized Morning & Evening AI plans + dynamic voice reminder scripts. */
router.post('/daily-brief', optionalAuth, async (req, res) => {
  const body = req.body || {};
  const snap = await loadUserSnapshot(req, body);
  const exRows = await loadDbExercises();
  const basePayload = { ...body, ...snap };

  const morning = await generateSlotPlan({ ...basePayload, slot: 'morning' }, exRows);
  const morningNames = (morning.exercises || []).map((e) => e.name);
  const evening = await generateSlotPlan(
    { ...basePayload, slot: 'evening', excludeExerciseNames: morningNames, excludeTitles: [morning.title] },
    exRows
  );
  const bmiInfo = computeBmiInfo(basePayload);

  return res.json({
    snapshot: {
      weightKg: bmiInfo.weightKg,
      heightCm: bmiInfo.heightCm,
      bmi: bmiInfo.bmi,
      bmiCategory: bmiInfo.bmiCategory,
      weightTrendKg: snap.weightTrendKg,
      completedToday: snap.completedToday,
      todayCalories: Math.round(snap.todayCalories),
      painAreas: morning.painAreas || [],
    },
    performance: morning.performance,
    morning,
    evening,
  });
});

/** Day-by-day AI performance monitor snapshot (7-day activity + progressive targets). */
router.all('/performance', optionalAuth, async (req, res) => {
  const body = req.method === 'GET' ? (req.query || {}) : (req.body || {});
  const snap = await loadUserSnapshot(req, body);
  const bmiInfo = computeBmiInfo({ ...body, ...snap });
  const pains = canonicalPain(body.concerns || body.painAreas || []);
  const perf = computePerformanceProgression(
    {
      ...(snap.performanceInput || {}),
      completedToday: snap.completedToday,
      todayCalories: snap.todayCalories,
      localDate: body.localDate,
      effort: body.effort || snap.performanceInput?.effort,
      painSeverity: body.painSeverity || snap.performanceInput?.painSeverity,
    },
    bmiInfo,
    pains
  );
  return res.json({
    bmi: bmiInfo.bmi,
    bmiCategory: bmiInfo.bmiCategory,
    performance: perf,
  });
});

function getClientLocalClock(tzOffsetMin = -330, clientLocalDate = null, clientLocalHour = null) {
  const tz = Number.isFinite(Number(tzOffsetMin)) ? Number(tzOffsetMin) : -330;
  const now = new Date(Date.now() - tz * 60_000);
  const localDate = /^\d{4}-\d{2}-\d{2}$/.test(String(clientLocalDate || ''))
    ? String(clientLocalDate)
    : now.toISOString().slice(0, 10);
  const localHour = clientLocalHour !== null && clientLocalHour !== undefined && Number.isFinite(Number(clientLocalHour))
    ? Number(clientLocalHour)
    : now.getUTCHours();
  return { localDate, localHour };
}

function parseJsonSafe(raw, fallback = null) {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(raw); } catch { return fallback; }
}

const MORNING_QUOTES = [
  {
    en: 'You do not have to be extreme, just consistent. Start with 10 minutes today!',
    te: 'రోజుకు 10 నిమిషాలైనా సరే — క్రమశిక్షణతో మొదలుపెడితే ఫలితం తప్పకుండా వస్తుంది!',
  },
  {
    en: 'Discipline beats motivation when mornings feel busy. Show up for your body today!',
    te: 'బిజీగా ఉన్నా సరే శరీరం కోసం 10 నిమిషాలు కేటాయించండి — ఆరోగ్యమే అసలైన సంపద!',
  },
  {
    en: 'Small morning efforts compound into massive strength week after week.',
    te: 'ప్రతిరోజు చేసే చిన్న ప్రయత్నమే మిమ్మల్ని బలంగా, ఆరోగ్యంగా మారుస్తుంది!',
  },
];

const EVENING_QUOTES = [
  {
    en: 'One evening workout beats zero regrets tomorrow. Finish strong before rest!',
    te: 'ఈరోజు మిస్ అవ్వకండి — నిద్రకు ముందే 10 నిమిషాలు వ్యాయామం చేసి రోజును గెలవండి!',
  },
  {
    en: 'The body achieves what the mind decides. A quick recovery session keeps your streak alive!',
    te: 'మనసు నిశ్చయించుకుంటే శరీరం సహకరిస్తుంది — ఇప్పుడే చిన్న సెషన్ పూర్తి చేయండి!',
  },
  {
    en: 'Never skip twice. Even light stretching tonight keeps your metabolism and momentum flowing.',
    te: 'వరుసగా రెండు రోజులు మిస్ అవ్వద్దు — ఈ రాత్రి తేలికపాటి స్ట్రెచింగ్ అయినా చేయండి!',
  },
];

function buildFriendlyTeluguReminder({ userName, missedSlot, pains = [], morningDone, eveningDone, dayNumber = 1, lang = 'en' }) {
  const name = String(userName || '').trim() || 'మిత్రమా';
  const enName = String(userName || '').trim() || 'friend';
  const painNoteTe = pains.length
    ? `మీ ${pains.map((p) => p.label).join(', ')} నొప్పికి ఇబ్బంది కలగని సులభమైన వ్యాయామాలు సిద్ధంగా ఉన్నాయి.`
    : 'మీ ఆరోగ్య పరిస్థితికి తగిన వ్యాయామాలు సిద్ధంగా ఉన్నాయి.';
  const qIdx = Math.max(0, (Number(dayNumber || 1) + new Date().getDate()) % 3);
  const mQuote = MORNING_QUOTES[qIdx];
  const eQuote = EVENING_QUOTES[qIdx];

  if (missedSlot === 'evening') {
    const en = morningDone
      ? `Hey ${enName}! You rocked your morning session, and your evening workout is waiting. ${pains.length ? `Let's ease your ${pains.map((p) => p.label).join(', ')} safely.` : 'Do a light evening stretch before rest!'}`
      : `Hey ${enName}! You missed today's workout. Do not let the day end without moving—even 10 minutes keeps your Day ${dayNumber} streak alive!`;
    const te = morningDone
      ? `హలో ${name} గారు! ఈరోజు ఉదయం మీరు వర్కౌట్ పూర్తి చేశారు, చాలా బాగుంది. కానీ సాయంత్రం వర్కౌట్ మిస్ అవుతున్నారు. ${painNoteTe} ఇప్పుడే చిన్న సెషన్ చేయండి!`
      : `నమస్తే ${name} గారు! ఈరోజు మీరు ఉదయం మరియు సాయంత్రం వర్కౌట్ మిస్ అయ్యారు. పర్వాలేదు! ${painNoteTe} రోజు ${dayNumber} కంటిన్యూ చేయడానికి చిన్న 10 నిమిషాల వర్కౌట్ ప్రారంభించండి.`;
    return {
      en,
      te,
      motivationalQuoteEn: eQuote.en,
      motivationalQuoteTe: eQuote.te,
      motivationalQuote: lang === 'te' ? eQuote.te : eQuote.en,
    };
  }
  if (missedSlot === 'morning') {
    const en = `Hey ${enName}! You missed your morning workout today — no worries, knock out a focused 10-minute session now to keep your Day ${dayNumber} streak going!`;
    const te = `నమస్తే ${name} గారు! ఈరోజు ఉదయం మీరు వర్కౌట్ మిస్ అయ్యారు. పర్వాలేదు! ${painNoteTe} మీ రోజు ${dayNumber} లక్ష్యం కోసం ఇప్పుడే 10 నిమిషాల సెషన్ చేయండి.`;
    return {
      en,
      te,
      motivationalQuoteEn: mQuote.en,
      motivationalQuoteTe: mQuote.te,
      motivationalQuote: lang === 'te' ? mQuote.te : mQuote.en,
    };
  }
  const en = `Welcome back ${enName}! Your Day ${dayNumber} AI coach tailored workouts to your health profile${pains.length ? ` and ${pains[0].label} care` : ''}.`;
  const te = `స్వాగతం ${name} గారు! మీ ఆరోగ్య స్థితికి తగ్గట్టుగా రోజు ${dayNumber} AI వర్కౌట్ సిద్ధంగా ఉంది. ${painNoteTe}`;
  const defaultQuote = (new Date().getHours() >= 16) ? eQuote : mQuote;
  return {
    en,
    te,
    motivationalQuoteEn: defaultQuote.en,
    motivationalQuoteTe: defaultQuote.te,
    motivationalQuote: lang === 'te' ? defaultQuote.te : defaultQuote.en,
  };
}

/** Search MySQL workout_plans + workout_plan_items for a safe DB workout matching user evening availability & pains. */
async function findMatchingDbEveningPlan({ availableMin = 15, energyLevel = 'medium', pains = [], healthConditions = [], isPro = false }) {
  try {
    const maxSec = Math.max(420, availableMin * 60 + 240);
    const maxLevel = energyLevel === 'low' ? 1 : energyLevel === 'high' ? 3 : 2;
    const proClause = isPro ? '' : 'AND is_pro = 0';
    const plans = await db.query(
      `SELECT id, code, name, description, category, level, duration_sec, total_exercises
       FROM workout_plans
       WHERE level <= ? AND (duration_sec = 0 OR duration_sec <= ?) ${proClause}
         AND code NOT LIKE 'diff/%' AND name NOT LIKE 'Difficulty Variant%' AND name NOT LIKE 'd_ch_%'
       ORDER BY (CASE WHEN category = 'stretch' THEN 0 ELSE 1 END), ABS(duration_sec - ?) ASC, level ASC
       LIMIT 18`,
      [maxLevel, maxSec, availableMin * 60]
    );
    const avoidPatterns = [
      ...pains.map((p) => PAIN_AVOID[p.key]).filter(Boolean),
      ...(energyLevel === 'low' || healthConditions.some((c) => /bp|heart|asthma|fatigue/i.test(c))
        ? [/jump|burpee|hop|high knee|sprint/i]
        : []),
    ];

    for (const p of plans) {
      const cleanPlanName = String(p.name || '').replace(/\bno[\s_-]+(?:jumping|jump|push[- ]?ups?|crunch(?:es)?)\b/gi, ' ');
      if (avoidPatterns.some((rx) => rx.test(cleanPlanName))) continue;
      const items = await db.query(
        `SELECT i.id, i.sequence, i.action_id, i.time_sec, i.rest_sec, i.rounds,
                e.id AS exercise_id, e.name, e.slug, e.unit, e.image_path, e.lottie_path, e.audio_url,
                e.primary_muscle, e.calories_per_unit
         FROM workout_plan_items i
         LEFT JOIN exercises e ON e.id = i.exercise_id
         WHERE i.plan_id = ?
         ORDER BY i.day_id, i.sequence
         LIMIT 12`,
        [p.id]
      );
      if (!items.length) continue;
      const unsafe = items.some((it) => avoidPatterns.some((rx) => rx.test(`${it.name || ''} ${it.slug || ''}`)));
      if (!unsafe) {
        return {
          planId: Number(p.id),
          planCode: p.code,
          title: String(p.name || 'Database Match').toUpperCase(),
          subtitle: `Matched from workout database · ${Math.max(5, Math.round((p.duration_sec || availableMin * 60) / 60))} min`,
          summary: p.description || 'Selected from your database as a safe workout matching today’s energy and joints.',
          slot: 'evening',
          source: 'database_match',
          exercises: items.map((it, idx) => ({
            id: Number(it.exercise_id || it.id),
            exercise_id: it.exercise_id ? Number(it.exercise_id) : null,
            action_id: Number(it.action_id ?? 15),
            sequence: idx + 1,
            slug: it.slug || `db-${idx + 1}`,
            name: it.name || `Exercise ${idx + 1}`,
            unit: it.unit || 's',
            time_sec: Number(it.time_sec || 30),
            rest_sec: Number(it.rest_sec || 15),
            rounds: Number(it.rounds || 1),
            lottie_path: it.lottie_path || null,
            audio_url: it.audio_url || null,
            note: 'Safe match from your workout database.',
          })),
        };
      }
    }
  } catch { /* fall back to Groq pain-relief generator */ }
  return null;
}

async function generateHomeFeedForUser(snap, exRows, options = {}) {
  const baseFocus = snap.focusAreas?.length ? snap.focusAreas : ['Full Body'];
  const effectiveConcerns = Array.from(new Set([
    ...(snap.concerns || []),
    ...(options.extraPains || []),
  ]));
  const morningInputs = {
    ...snap,
    concerns: effectiveConcerns,
    slot: options.activeSlot || 'morning',
    durationMin: options.durationMin || (snap.pushupLevel === 'advanced' ? 18 : snap.pushupLevel === 'intermediate' ? 15 : 12),
    variation: options.variation || 0,
    lockFocus: true,
  };
  const recoveryFocus = effectiveConcerns.some((c) => !/^(no pain|none)$/i.test(c))
    ? ['Stretch']
    : ['Abs', 'Stretch'];
  const morningPlan = options.morningOverride || await generateSlotPlan(morningInputs, exRows);
  const morningExNames = (morningPlan.exercises || []).map((e) => e.name);
  const eveningPlan = options.eveningOverride || await generateSlotPlan({
    ...snap,
    concerns: effectiveConcerns,
    focusAreas: recoveryFocus,
    slot: 'evening',
    durationMin: Math.min(15, morningInputs.durationMin),
    excludeExerciseNames: morningExNames,
    excludeTitles: [morningPlan.title],
    completedToday: 1,
    painSeverity: options.painSeverity || (effectiveConcerns.some((c) => !/^(no pain|none)$/i.test(c)) ? 'moderate' : 'mild'),
    energyLevel: options.energyLevel,
    issueNote: options.issueNote || snap.issueNote,
  }, exRows);

  const bmiInfo = computeBmiInfo(snap);
  const healthLabel = (snap.healthConditions || []).filter((c) => c && !/^(none|healthy)/i.test(c)).join(', ');
  const painLabel = canonicalPain(effectiveConcerns).map((p) => p.label).join(', ');
  const userName = snap.userName || 'Member';
  const heroPlan = options.preferEvening ? eveningPlan : morningPlan;

  return {
    generatedForUser: userName,
    dayNumber: Number(heroPlan?.performance?.dayNumber || options.dayNumber || 1),
    healthSummary: [
      bmiInfo.bmi > 0 ? `BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory})` : null,
      healthLabel || null,
      painLabel ? `Protecting: ${painLabel}` : null,
    ].filter(Boolean).join(' · ') || 'Personalized Smart Coach',
    heroPlan,
    dailyCards: [
      {
        key: 'morning',
        badge: 'MORNING AI PICK',
        source: morningPlan.generatedBy || 'groq',
        title: morningPlan.title,
        subtitle: morningPlan.summary,
        plan: morningPlan,
      },
      {
        key: 'evening',
        badge: eveningPlan.source === 'database_match' ? 'DB MATCHED EVENING' : 'EVENING ADAPTED PICK',
        source: eveningPlan.source || eveningPlan.generatedBy || 'groq',
        title: eveningPlan.title,
        subtitle: eveningPlan.summary,
        plan: eveningPlan,
      },
    ],
    personalizedExercises: (heroPlan.exercises || []).slice(0, 6).map((ex) => ({
      ...ex,
      healthReason: ex.note || `Selected by AI for ${userName}'s profile`,
    })),
    morningPlan,
    eveningPlan,
  };
}

/** Personalized per-user Home feed (never shared prebuilt catalog). */
router.all('/home-plan', optionalAuth, async (req, res, next) => {
  try {
    const body = req.method === 'GET' ? (req.query || {}) : (req.body || {});
    const forceRefresh = body.refresh === '1' || body.refresh === true || body.refresh === 'true';
    const snap = await loadUserSnapshot(req, body);
    const { localDate, localHour } = getClientLocalClock(snap.tzOffsetMin, body.localDate, body.localHour);

    let row = null;
    if (req.user?.id && !req.user.is_admin) {
      row = await db.one(
        'SELECT * FROM user_daily_ai_plans WHERE user_id = ? AND plan_date = ?',
        [req.user.id, localDate]
      ).catch(() => null);
    }

    if (!forceRefresh && row?.home_feed_json) {
      const cached = parseJsonSafe(row.home_feed_json);
      if (cached?.heroPlan) {
        return res.json({
          userId: req.user?.id || null,
          userName: snap.userName || 'Member',
          planDate: localDate,
          dayNumber: Number(row.day_number || cached.dayNumber || 1),
          morningDone: !!row.morning_done,
          eveningDone: !!row.evening_done,
          reliefAlert: parseJsonSafe(row.relief_alert_json),
          checkin: parseJsonSafe(row.morning_checkin_json),
          dayFeedback: parseJsonSafe(row.day_feedback_json),
          ...cached,
        });
      }
    }

    // Determine progressive dayNumber across prior active days
    let prevDaysCount = 0;
    if (req.user?.id && !req.user.is_admin) {
      const cntRow = await db.one(
        'SELECT COUNT(*) AS n FROM user_daily_ai_plans WHERE user_id = ? AND plan_date < ? AND (morning_done = 1 OR evening_done = 1)',
        [req.user.id, localDate]
      ).catch(() => null);
      prevDaysCount = Number(cntRow?.n || 0);
    }
    const dayNumber = Math.max(1, prevDaysCount + 1, Number(snap.performanceInput?.dayNumber || 1));

    const exRows = await loadDbExercises();
    const feed = await generateHomeFeedForUser(snap, exRows, {
      activeSlot: localHour >= 15 ? 'evening' : 'morning',
      preferEvening: !!row?.morning_done && !row?.evening_done,
      dayNumber,
    });

    if (req.user?.id && !req.user.is_admin) {
      await db.query(
        `INSERT INTO user_daily_ai_plans (user_id, plan_date, day_number, home_feed_json, morning_json, evening_json)
         VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           day_number = VALUES(day_number),
           home_feed_json = VALUES(home_feed_json),
           morning_json = COALESCE(morning_json, VALUES(morning_json)),
           evening_json = COALESCE(evening_json, VALUES(evening_json))`,
        [
          req.user.id,
          localDate,
          dayNumber,
          JSON.stringify(feed),
          JSON.stringify(feed.morningPlan),
          JSON.stringify(feed.eveningPlan),
        ]
      ).catch(() => {});
    }

    const [plans, planItems] = await Promise.all([
      db.query('SELECT * FROM workout_plans ORDER BY id').catch(() => []),
      db.query(
        `SELECT i.plan_id, e.name, e.slug, e.primary_muscle
         FROM workout_plan_items i
         JOIN exercises e ON e.id = i.exercise_id`
      ).catch(() => []),
    ]);
    const itemsByPlan = new Map();
    for (const it of planItems) {
      if (!itemsByPlan.has(it.plan_id)) itemsByPlan.set(it.plan_id, []);
      itemsByPlan.get(it.plan_id).push(it);
    }
    const personalized = buildPersonalizedCatalog(snap, plans, itemsByPlan, exRows);

    return res.json({
      userId: req.user?.id || null,
      userName: snap.userName || 'Member',
      planDate: localDate,
      dayNumber,
      morningDone: !!row?.morning_done,
      eveningDone: !!row?.evening_done,
      reliefAlert: parseJsonSafe(row?.relief_alert_json),
      checkin: parseJsonSafe(row?.morning_checkin_json),
      dayFeedback: parseJsonSafe(row?.day_feedback_json),
      filterProfile: personalized.filterProfile,
      personalizedSections: personalized.sections,
      filteredPlans: personalized.filteredPlans,
      intakeComplete: !!snap.intakeComplete,
      eatingSchedule: snap.eatingSchedule || null,
      bedtimeTime: snap.bedtimeTime || null,
      intakeQa: snap.intakeQa || null,
      ...feed,
    });
  } catch (e) { next(e); }
});

/** Check daily morning/evening completion, time-of-day check-in mode, app-open tracking & Telugu greetings. */
router.get('/coach-state', requireAuth, async (req, res, next) => {
  try {
    const snap = await loadUserSnapshot(req, req.query || {});
    const tzMin = Number.isFinite(Number(req.query?.tzOffsetMin)) ? Number(req.query.tzOffsetMin) : snap.tzOffsetMin;
    const { localDate, localHour } = getClientLocalClock(tzMin, req.query?.localDate, req.query?.localHour);
    const localNow = new Date(Date.now() - Number(tzMin || -330) * 60_000);
    const localMinute = Number.isFinite(Number(req.query?.localMinute)) ? Number(req.query.localMinute) : localNow.getUTCMinutes();
    const timeWindow = localHour < 12 ? 'morning' : localHour < 17 ? 'afternoon' : 'evening';

    // Log user's app-open clock pattern for 7-day habit & reminder time analysis
    db.query(
      `INSERT IGNORE INTO user_open_events (user_id, local_date, local_hour, local_minute, slot, event_type)
       VALUES (?, ?, ?, ?, ?, 'app_open')`,
      [req.user.id, localDate, localHour, localMinute, timeWindow]
    ).catch(() => {});

    const [settingsRow, todayRow] = await Promise.all([
      db.one(
        'SELECT focus_areas_json, health_conditions_json, concerns_json, afternoon_enabled, afternoon_time FROM user_settings WHERE user_id = ?',
        [req.user.id]
      ),
      db.one('SELECT * FROM user_daily_ai_plans WHERE user_id = ? AND plan_date = ?', [req.user.id, localDate]),
    ]);

    const hasFocus = parseJsonSafe(settingsRow?.focus_areas_json, []).length > 0;
    const hasHealth = parseJsonSafe(settingsRow?.health_conditions_json, []).length > 0
      || parseJsonSafe(settingsRow?.concerns_json, []).length > 0;
    const needsHealthOnboarding = !hasFocus || !hasHealth;

    const morningDone = !!todayRow?.morning_done || (snap.completedToday > 0 && localHour < 14);
    const eveningDone = !!todayRow?.evening_done || (snap.completedToday >= 2);
    const checkinDone = !!todayRow?.morning_checkin_json;
    const feedbackDone = !!todayRow?.day_feedback_json;
    const reliefAlert = parseJsonSafe(todayRow?.relief_alert_json);

    const morningHour = Number(String(snap.morningTime || '07:30').split(':')[0]) || 7;
    const eveningHour = Number(String(snap.eveningTime || '18:30').split(':')[0]) || 18;
    let missedSlot = null;
    if (localHour >= eveningHour + 1 && !eveningDone) {
      missedSlot = 'evening';
    } else if (localHour >= Math.max(10, morningHour + 2) && localHour < eveningHour && !morningDone) {
      missedSlot = 'morning';
    }

    let checkinPromptMode = null;
    if (!needsHealthOnboarding && !checkinDone && !eveningDone) {
      if (localHour < 11 && !morningDone) checkinPromptMode = 'morning_pre';
      else if (localHour >= 11 && localHour < 17) checkinPromptMode = 'afternoon';
      else if (localHour >= 17) checkinPromptMode = 'evening';
    }
    const needsMorningCheckin = !!checkinPromptMode;
    const needsDayFeedback = !needsHealthOnboarding && (morningDone || eveningDone || snap.completedToday > 0) && !feedbackDone && (eveningDone || localHour >= 20);
    const dayNumber = Number(todayRow?.day_number || snap.performanceInput?.dayNumber || 1);
    const pains = canonicalPain(snap.concerns || []);
    const activeLang = snap.language === 'te' ? 'te' : (snap.language || 'en');
    const reminderData = buildFriendlyTeluguReminder({
      userName: snap.userName || req.user.display_name,
      missedSlot,
      pains,
      morningDone,
      eveningDone,
      dayNumber,
      lang: activeLang,
    });

    return res.json({
      userName: snap.userName || req.user.display_name,
      planDate: localDate,
      localHour,
      timeWindow,
      dayNumber,
      needsHealthOnboarding,
      morningDone,
      eveningDone,
      checkinDone,
      feedbackDone,
      missedSlot,
      checkinPromptMode,
      needsMorningCheckin,
      needsDayFeedback,
      reliefAlert,
      friendlyMessageEn: reminderData.en,
      friendlyMessageTe: reminderData.te,
      motivationalQuote: reminderData.motivationalQuote,
      motivationalQuoteEn: reminderData.motivationalQuoteEn,
      motivationalQuoteTe: reminderData.motivationalQuoteTe,
      preferredVoiceLang: activeLang,
      morningTime: snap.morningTime || '07:30',
      afternoonEnabled: !!settingsRow?.afternoon_enabled,
      afternoonTime: settingsRow?.afternoon_time || '14:00',
      eveningTime: snap.eveningTime || '18:30',
    });
  } catch (e) { next(e); }
});

/** After morning workout or on app open: capture time, energy consumed & pains -> DB match OR Groq pain-relief alert. */
router.post('/morning-checkin', requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const snap = await loadUserSnapshot(req, b);
    const { localDate } = getClientLocalClock(b.tzOffsetMin ?? snap.tzOffsetMin, b.localDate);
    const minutesDone = Math.max(0, Number(b.minutesDone || 0));
    const availableTimeMin = Math.max(5, Math.min(45, Number(b.availableTimeMin || 15)));
    const energyLevel = ['low', 'medium', 'high'].includes(String(b.energyLevel || '').toLowerCase())
      ? String(b.energyLevel).toLowerCase()
      : 'medium';
    const reportedPains = canonicalPain([...(snap.concerns || []), ...(Array.isArray(b.pains) ? b.pains : [])]);
    const hasActivePain = canonicalPain(Array.isArray(b.pains) ? b.pains : []).length > 0 || !!String(b.issueNote || '').trim();
    const issueNote = String(b.issueNote || '').trim().slice(0, 300);

    const exRows = await loadDbExercises();
    let dbMatch = null;
    if (!hasActivePain) {
      dbMatch = await findMatchingDbEveningPlan({
        availableMin: availableTimeMin,
        energyLevel,
        pains: reportedPains,
        healthConditions: snap.healthConditions || [],
        isPro: !!(snap?.isPro || snap?.isAdmin),
      });
    }

    const painSeverity = hasActivePain || energyLevel === 'low' ? 'moderate' : 'mild';
    const mergedPainList = Array.from(new Set([...(snap.concerns || []), ...(Array.isArray(b.pains) ? b.pains : [])]));
    const eveningPlan = dbMatch || await generateSlotPlan({
      ...snap,
      concerns: mergedPainList,
      focusAreas: hasActivePain ? ['Stretch'] : (energyLevel === 'low' ? ['Stretch', 'Abs'] : snap.focusAreas || ['Full Body']),
      slot: 'evening',
      durationMin: availableTimeMin,
      painSeverity,
      energyLevel,
      issueNote,
      completedToday: Math.max(1, snap.completedToday),
    }, exRows);

    const userName = snap.userName || req.user.display_name || 'Friend';
    const painLabels = canonicalPain(b.pains || []).map((p) => p.label).join(' & ') || (issueNote ? issueNote : 'body discomfort');
    const reliefAlert = hasActivePain || !dbMatch
      ? {
        showAlert: true,
        source: dbMatch ? 'database_match' : 'ai_pain_relief',
        title: hasActivePain ? `Pain-Relief Suggestion for ${userName}` : `Evening Workout Ready (${availableTimeMin} min)`,
        message: hasActivePain
          ? `We checked your body status (${painLabels}). Suggestion: Do this gentle workout for relief of your body pains — "${eveningPlan.title}".`
          : `No prebuilt workout fit all constraints, so your Smart Coach built "${eveningPlan.title}" for your ${energyLevel} energy (${availableTimeMin} min).`,
        messageTe: hasActivePain
          ? `${userName} గారు! మీకు ${painLabels} నొప్పి ఉన్నందున, ఈ సులభమైన వర్కౌట్ చేయమని సూచిస్తున్నాము: "${eveningPlan.title}".`
          : `${userName} గారు! మీ శక్తికి (${energyLevel}) తగిన ${availableTimeMin} నిమిషాల సాయంత్రం AI వర్కౌట్ "${eveningPlan.title}" సిద్ధంగా ఉంది.`,
      }
      : {
        showAlert: false,
        source: 'database_match',
        title: `Matched DB Workout: ${eveningPlan.title}`,
        message: `Found a safe workout in our database matching your ${availableTimeMin}-min evening slot and ${energyLevel} energy!`,
        messageTe: `${userName} గారు! డేటాబేస్ నుండి మీకు సరిపోయే సేఫ్ సాయంత్రం వర్కౌట్ "${eveningPlan.title}" జోడించాము.`,
      };

    const existingRow = await db.one('SELECT * FROM user_daily_ai_plans WHERE user_id = ? AND plan_date = ?', [req.user.id, localDate]).catch(() => null);
    const feed = await generateHomeFeedForUser(snap, exRows, {
      extraPains: Array.isArray(b.pains) ? b.pains : [],
      eveningOverride: eveningPlan,
      preferEvening: true,
      painSeverity,
      energyLevel,
      issueNote,
      dayNumber: Number(existingRow?.day_number || 1),
    });

    const checkinObj = { minutesDone, availableTimeMin, energyLevel, pains: b.pains || [], issueNote, checkedAt: new Date().toISOString() };
    await db.query(
      `INSERT INTO user_daily_ai_plans
         (user_id, plan_date, morning_done, evening_json, home_feed_json, morning_checkin_json, relief_alert_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         morning_done = GREATEST(morning_done, VALUES(morning_done)),
         evening_json = VALUES(evening_json),
         home_feed_json = VALUES(home_feed_json),
         morning_checkin_json = VALUES(morning_checkin_json),
         relief_alert_json = VALUES(relief_alert_json)`,
      [
        req.user.id,
        localDate,
        minutesDone > 0 || b.morningCompleted ? 1 : 0,
        JSON.stringify(eveningPlan),
        JSON.stringify(feed),
        JSON.stringify(checkinObj),
        JSON.stringify(reliefAlert),
      ]
    );

    return res.json({
      ok: true,
      source: eveningPlan.source || (dbMatch ? 'database_match' : 'ai_pain_relief'),
      reliefAlert,
      eveningPlan,
      homeFeed: feed,
    });
  } catch (e) { next(e); }
});

/** Day N complete -> record feedback & pre-adapt tomorrow's Home recommendations cleanly. */
router.post('/day-feedback', requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const snap = await loadUserSnapshot(req, b);
    const { localDate } = getClientLocalClock(b.tzOffsetMin ?? snap.tzOffsetMin, b.localDate);
    const feedback = {
      feeling: b.feeling || 'good', // 'good' | 'tired' | 'pain' | 'easy'
      pains: Array.isArray(b.pains) ? b.pains : [],
      issueNote: String(b.issueNote || '').trim().slice(0, 300),
      submittedAt: new Date().toISOString(),
    };

    const existing = await db.one('SELECT day_number FROM user_daily_ai_plans WHERE user_id = ? AND plan_date = ?', [req.user.id, localDate]).catch(() => null);
    const dayNum = Number(existing?.day_number || 1);

    await db.query(
      `INSERT INTO user_daily_ai_plans (user_id, plan_date, day_number, day_feedback_json)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE day_feedback_json = VALUES(day_feedback_json)`,
      [req.user.id, localDate, dayNum, JSON.stringify(feedback)]
    );

    // Pre-build Day N+1 Home preview adapted to today's feedback
    const nextDt = new Date(`${localDate}T00:00:00Z`);
    nextDt.setUTCDate(nextDt.getUTCDate() + 1);
    const nextDate = nextDt.toISOString().slice(0, 10);
    const exRows = await loadDbExercises();
    const nextFeed = await generateHomeFeedForUser(
      { ...snap, effort: feedback.feeling === 'pain' || feedback.feeling === 'tired' ? 'hard' : feedback.feeling === 'easy' ? 'easy' : 'just_right' },
      exRows,
      {
        extraPains: feedback.pains,
        issueNote: feedback.issueNote,
        dayNumber: dayNum + 1,
        painSeverity: feedback.feeling === 'pain' ? 'moderate' : 'mild',
        variation: dayNum,
      }
    );

    await db.query(
      `INSERT INTO user_daily_ai_plans (user_id, plan_date, day_number, home_feed_json, morning_json, evening_json)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         day_number = VALUES(day_number),
         home_feed_json = VALUES(home_feed_json),
         morning_json = VALUES(morning_json),
         evening_json = VALUES(evening_json)`,
      [
        req.user.id,
        nextDate,
        dayNum + 1,
        JSON.stringify(nextFeed),
        JSON.stringify(nextFeed.morningPlan),
        JSON.stringify(nextFeed.eveningPlan),
      ]
    ).catch(() => {});

    return res.json({
      ok: true,
      nextDayNumber: dayNum + 1,
      nextDate,
      nextDayPreview: nextFeed,
      message: feedback.pains.length || feedback.issueNote
        ? `Thanks! Day ${dayNum + 1} on your Home page has been adjusted gently to ease ${feedback.pains.join(', ') || feedback.issueNote}.`
        : `Awesome Day ${dayNum}! Day ${dayNum + 1} step-up recommendations are ready on your Home page.`,
    });
  } catch (e) { next(e); }
});

function formatAvgTime(minutesArr, fallbackHHMM) {
  if (!minutesArr.length) return fallbackHHMM;
  const sorted = [...minutesArr].sort((a, b) => a - b);
  const med = sorted[Math.floor(sorted.length / 2)];
  const rounded = Math.round(med / 5) * 5;
  const hh = String(Math.floor(rounded / 60) % 24).padStart(2, '0');
  const mm = String(rounded % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** 7-day Usage Habit & Timing Pattern AI Report + Optimal Voice Reminder Suggestions. */
router.get('/weekly-report', requireAuth, async (req, res, next) => {
  try {
    const snap = await loadUserSnapshot(req, req.query || {});
    const tzMin = Number.isFinite(Number(req.query?.tzOffsetMin)) ? Number(req.query.tzOffsetMin) : snap.tzOffsetMin;
    const { localDate } = getClientLocalClock(tzMin, req.query?.localDate);
    const cutoffDt = new Date(`${localDate}T00:00:00Z`);
    cutoffDt.setUTCDate(cutoffDt.getUTCDate() - 6);
    const cutoffIso = cutoffDt.toISOString().slice(0, 10);

    const [openRows, sessionRows, dailyRows] = await Promise.all([
      db.query(
        'SELECT local_date, local_hour, local_minute, slot FROM user_open_events WHERE user_id = ? AND local_date >= ?',
        [req.user.id, cutoffIso]
      ).catch(() => []),
      db.query(
        `SELECT started_at, duration_sec, total_calories, title
         FROM workout_sessions
         WHERE user_id = ? AND status = 'completed' AND started_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)`,
        [req.user.id]
      ).catch(() => []),
      db.query(
        'SELECT plan_date, morning_done, evening_done FROM user_daily_ai_plans WHERE user_id = ? AND plan_date >= ?',
        [req.user.id, cutoffIso]
      ).catch(() => []),
    ]);

    const buckets = {
      morning: { opens: 0, workouts: 0, mins: [] },
      afternoon: { opens: 0, workouts: 0, mins: [] },
      evening: { opens: 0, workouts: 0, mins: [] },
    };

    for (const r of openRows || []) {
      const h = Number(r.local_hour);
      const m = Number(r.local_minute || 0);
      const key = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
      buckets[key].opens++;
      buckets[key].mins.push(h * 60 + m);
    }
    for (const s of sessionRows || []) {
      const dt = new Date(new Date(s.started_at).getTime() - Number(tzMin || -330) * 60_000);
      const h = dt.getUTCHours();
      const m = dt.getUTCMinutes();
      const key = h < 12 ? 'morning' : h < 17 ? 'afternoon' : 'evening';
      buckets[key].workouts++;
      buckets[key].mins.push(h * 60 + m);
    }

    const amActivity = buckets.morning.opens + buckets.morning.workouts * 2;
    const aftActivity = buckets.afternoon.opens + buckets.afternoon.workouts * 2;
    const pmActivity = buckets.evening.opens + buckets.evening.workouts * 2;
    const totalActivity = Math.max(1, amActivity + aftActivity + pmActivity);

    const suggestedMorningTime = formatAvgTime(buckets.morning.mins, snap.morningTime || '07:30');
    const suggestedAfternoonTime = formatAvgTime(buckets.afternoon.mins, '14:00');
    const suggestedEveningTime = formatAvgTime(buckets.evening.mins, snap.eveningTime || '18:30');
    const suggestedAfternoonEnabled = buckets.afternoon.opens > 0 || buckets.afternoon.workouts > 0;

    let habitPattern = 'Balanced Morning & Evening';
    if (amActivity > 0 && pmActivity > 0 && aftActivity > 0) {
      habitPattern = 'Morning & Evening Regular + Occasional Afternoon';
    } else if (aftActivity > amActivity && aftActivity >= pmActivity) {
      habitPattern = 'Afternoon Peak User';
    } else if (pmActivity > amActivity * 1.5) {
      habitPattern = 'Evening Preferred User';
    } else if (amActivity > pmActivity * 1.5) {
      habitPattern = 'Morning Focused User';
    }

    const userName = snap.userName || req.user.display_name || 'Friend';
    const workouts7d = (sessionRows || []).length;
    const activeDays = new Set([
      ...(openRows || []).map((r) => String(r.local_date).slice(0, 10)),
      ...(dailyRows || []).filter((d) => d.morning_done || d.evening_done).map((d) => String(d.plan_date).slice(0, 10)),
    ]).size;

    let reportEn = `${userName}, over the last 7 days you opened/trained ${buckets.morning.opens + buckets.morning.workouts}x in the morning, ${buckets.afternoon.opens + buckets.afternoon.workouts}x in the afternoon, and ${buckets.evening.opens + buckets.evening.workouts}x in the evening (${workouts7d} completed workouts). We recommend voice reminders at ${suggestedMorningTime}${suggestedAfternoonEnabled ? `, ${suggestedAfternoonTime} (afternoon check-in),` : ''} and ${suggestedEveningTime}.`;
    let reportTe = `గత 7 రోజులలో ${userName} గారు ఉదయం ${buckets.morning.opens + buckets.morning.workouts} సార్లు, మధ్యాహ్నం ${buckets.afternoon.opens + buckets.afternoon.workouts} సార్లు, సాయంత్రం ${buckets.evening.opens + buckets.evening.workouts} సార్లు యాప్/వర్కౌట్ చేశారు. మీ సమయాన్ని బట్టి ఉదయం ${suggestedMorningTime}${suggestedAfternoonEnabled ? `, మధ్యాహ్నం ${suggestedAfternoonTime},` : ''} మరియు సాయంత్రం ${suggestedEveningTime} కు తెలుగు వాయిస్ రిమైండర్లు సెట్ చేయడం ఉత్తమం!`;

    const apiKey = (process.env.GROQ_API_KEY || config.groq.apiKey || '').trim();
    const model = (process.env.GROQ_MODEL || config.groq.model || 'openai/gpt-oss-20b').trim();
    if (apiKey && totalActivity > 1) {
      try {
        const gRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model,
            messages: [{
              role: 'user',
              content: `Analyze ${userName}'s 7-day fitness app usage and workout history and return JSON {"reportEn":"2 concise personalized coaching sentences recommending best reminder times","reportTe":"warm natural Telugu 2 sentences with their name ${userName} explaining best reminder times"}. Data: Morning opens=${buckets.morning.opens} workouts=${buckets.morning.workouts} (typical ${suggestedMorningTime}); Afternoon opens=${buckets.afternoon.opens} workouts=${buckets.afternoon.workouts} (typical ${suggestedAfternoonTime}); Evening opens=${buckets.evening.opens} workouts=${buckets.evening.workouts} (typical ${suggestedEveningTime}); total workouts=${workouts7d}; pattern="${habitPattern}". Do not mention API or engine names.`,
            }],
            temperature: 0.4,
            max_completion_tokens: 450,
            response_format: { type: 'json_object' },
          }),
          signal: AbortSignal.timeout(12000),
        });
        if (gRes.ok) {
          const j = await gRes.json();
          const parsed = parseJsonSafe(j?.choices?.[0]?.message?.content);
          if (parsed?.reportEn) reportEn = parsed.reportEn;
          if (parsed?.reportTe) reportTe = parsed.reportTe;
        }
      } catch { /* keep deterministic analysis */ }
    }

    return res.json({
      userName,
      activeDays,
      workouts7d,
      habitPattern,
      windows: {
        morning: { opens: buckets.morning.opens, workouts: buckets.morning.workouts, avgTime: suggestedMorningTime, sharePct: Math.round((amActivity / totalActivity) * 100) },
        afternoon: { opens: buckets.afternoon.opens, workouts: buckets.afternoon.workouts, avgTime: suggestedAfternoonTime, sharePct: Math.round((aftActivity / totalActivity) * 100) },
        evening: { opens: buckets.evening.opens, workouts: buckets.evening.workouts, avgTime: suggestedEveningTime, sharePct: Math.round((pmActivity / totalActivity) * 100) },
      },
      suggestedSchedule: {
        morningTime: suggestedMorningTime,
        afternoonEnabled: suggestedAfternoonEnabled,
        afternoonTime: suggestedAfternoonTime,
        eveningTime: suggestedEveningTime,
      },
      reportEn,
      reportTe,
    });
  } catch (e) { next(e); }
});

/**
 * POST /api/ai/intake-questions
 * Checks internet + calls Groq AI to generate tailored follow-up questions
 * from the user's health, meal schedule, bedtime & fitness goal.
 */
router.post('/intake-questions', requireAuth, async (req, res, next) => {
  try {
    const snap = await loadUserSnapshot(req, req.body || {});
    const body = req.body || {};
    const profile = {
      gender: body.gender || 'other',
      age: body.age || null,
      goal: body.goal || snap.goal || 'keep_fit',
      focusAreas: Array.isArray(body.focusAreas) && body.focusAreas.length ? body.focusAreas : snap.focusAreas,
      pushupLevel: body.pushupLevel || body.level || snap.pushupLevel || 'beginner',
      weightKg: body.weightKg ?? snap.weightKg,
      heightCm: body.heightCm ?? snap.heightCm,
      healthConditions: Array.isArray(body.healthConditions) ? body.healthConditions : snap.healthConditions,
      concerns: Array.isArray(body.concerns) ? body.concerns : snap.concerns,
      dietType: body.dietType || snap.dietType || 'balanced',
      eatingSchedule: body.eatingSchedule || snap.eatingSchedule || {},
      bedtimeTime: body.bedtimeTime || snap.bedtimeTime || '23:00',
      wakeTime: body.wakeTime || snap.wakeTime || '06:30',
      preferredWorkoutSlot: body.preferredWorkoutSlot || 'flexible',
      trainingEquipment: body.trainingEquipment || body.eatingSchedule?.trainingEquipment || 'flexible',
      lifestyleType: body.lifestyleType || body.activityLevel || body.eatingSchedule?.lifestyleType || 'moderate',
      painSeverity: body.painSeverity || body.eatingSchedule?.painSeverity || 'mild',
      exerciseTriggers: Array.isArray(body.exerciseTriggers) ? body.exerciseTriggers : (body.eatingSchedule?.exerciseTriggers || []),
      stressLevel: body.stressLevel || body.eatingSchedule?.stressLevel || 'moderate',
      healthNote: body.healthNote || body.eatingSchedule?.healthNote || '',
      lang: body.lang || snap.language || 'en',
    };
    const out = await generateDynamicIntakeQuestions(profile, snap.userName || req.user.display_name || 'Member');
    res.json(out);
  } catch (e) { next(e); }
});

/**
 * POST /api/ai/intake-complete
 * Persists user's full health + eating schedule + bedtime + Groq Q&A in MySQL
 * strictly for req.user.id, derives ai_filter_profile_json, and returns their
 * filtered Day-1 homeFeed + personalized catalog sections.
 */
router.post('/intake-complete', requireAuth, async (req, res, next) => {
  try {
    const b = req.body || {};
    const uid = req.user.id;
    const rawGoal = String(b.goal || 'keep_fit').toLowerCase();
    const goal = rawGoal.includes('muscle')
      ? 'build_muscle'
      : (rawGoal.includes('lose') || rawGoal.includes('fat') || rawGoal.includes('weight'))
        ? 'lose_weight'
        : 'keep_fit';
    const storedGoalType = goal === 'keep_fit' ? 'stay_fit' : goal;
    const pushupLevel = b.pushupLevel || (Number(b.difficulty) === 3 ? 'advanced' : Number(b.difficulty) === 2 ? 'intermediate' : 'beginner');
    const diff = Number(b.difficulty) || (pushupLevel === 'advanced' ? 3 : pushupLevel === 'intermediate' ? 2 : 1);
    const focusAreas = Array.isArray(b.focusAreas) && b.focusAreas.length ? b.focusAreas : ['Full Body'];
    const concerns = Array.isArray(b.concerns) ? b.concerns : [];
    const healthConditions = Array.isArray(b.healthConditions) && b.healthConditions.length
      ? b.healthConditions
      : ['Healthy / No conditions'];
    const eatingSchedule = b.eatingSchedule && typeof b.eatingSchedule === 'object' ? b.eatingSchedule : null;
    const qaPairs = Array.isArray(b.qaPairs) ? b.qaPairs : [];
    const activeLang = b.lang === 'te' ? 'te' : (b.lang || 'en');

    const userRow = await db.one('SELECT display_name FROM users WHERE id = ?', [uid]);
    const userName = (userRow?.display_name || 'Member').trim();

    const filterProfile = await deriveUserFilterProfile({
      gender: b.gender || 'other',
      goal,
      focusAreas,
      pushupLevel,
      weightKg: b.weightKg,
      heightCm: b.heightCm,
      concerns,
      healthConditions,
      dietType: b.dietType || 'balanced',
      eatingSchedule,
      bedtimeTime: b.bedtimeTime || '23:00',
      wakeTime: b.wakeTime || '06:30',
      trainingEquipment: b.trainingEquipment || eatingSchedule?.trainingEquipment,
      lifestyleType: b.lifestyleType || b.activityLevel || eatingSchedule?.lifestyleType,
      painSeverity: b.painSeverity || eatingSchedule?.painSeverity,
      exerciseTriggers: b.exerciseTriggers || eatingSchedule?.exerciseTriggers,
      stressLevel: b.stressLevel || eatingSchedule?.stressLevel,
      healthNote: b.healthNote || eatingSchedule?.healthNote,
      lang: activeLang,
    }, qaPairs, userName);

    const morningTime = b.morningTime || filterProfile.suggestedMorningTime || '07:00';
    const eveningTime = b.eveningTime || filterProfile.suggestedEveningTime || '18:30';

    await db.query(
      `INSERT INTO user_settings (
         user_id, gender, age, goal_type, main_goal, pushup_level, difficulty,
         weight_kg, height_cm, focus_areas_json, concerns_json, health_conditions_json,
         activity_level, weekly_days, first_day_of_week,
         diet_type, eating_schedule_json, bedtime_time, wake_time,
         intake_qa_json, ai_filter_profile_json,
         language, preferred_voice_lang, morning_time, evening_time,
         onboarding_complete, intake_complete
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
       ON DUPLICATE KEY UPDATE
         gender = VALUES(gender),
         age = VALUES(age),
         goal_type = VALUES(goal_type),
         main_goal = VALUES(main_goal),
         pushup_level = VALUES(pushup_level),
         difficulty = VALUES(difficulty),
         weight_kg = VALUES(weight_kg),
         height_cm = VALUES(height_cm),
         focus_areas_json = VALUES(focus_areas_json),
         concerns_json = VALUES(concerns_json),
         health_conditions_json = VALUES(health_conditions_json),
         activity_level = VALUES(activity_level),
         weekly_days = VALUES(weekly_days),
         first_day_of_week = VALUES(first_day_of_week),
         diet_type = VALUES(diet_type),
         eating_schedule_json = VALUES(eating_schedule_json),
         bedtime_time = VALUES(bedtime_time),
         wake_time = VALUES(wake_time),
         intake_qa_json = VALUES(intake_qa_json),
         ai_filter_profile_json = VALUES(ai_filter_profile_json),
         language = VALUES(language),
         preferred_voice_lang = VALUES(preferred_voice_lang),
         morning_time = VALUES(morning_time),
         evening_time = VALUES(evening_time),
         onboarding_complete = 1,
         intake_complete = 1`,
      [
        uid,
        b.gender || 'other',
        b.age ? Number(b.age) : null,
        storedGoalType,
        goal,
        pushupLevel,
        diff,
        b.weightKg ? Number(b.weightKg) : null,
        b.heightCm ? Number(b.heightCm) : null,
        JSON.stringify(focusAreas),
        JSON.stringify(concerns),
        JSON.stringify(healthConditions),
        b.activityLevel || 'moderate',
        Number(b.weeklyDays || 4),
        b.firstDayOfWeek || 'Monday',
        b.dietType || 'balanced',
        eatingSchedule ? JSON.stringify(eatingSchedule) : null,
        b.bedtimeTime || '23:00',
        b.wakeTime || '06:30',
        JSON.stringify(qaPairs),
        JSON.stringify(filterProfile),
        activeLang,
        activeLang,
        morningTime,
        eveningTime,
      ],
    );

    const todayDate = new Date().toISOString().slice(0, 10);
    if (b.weightKg && Number(b.weightKg) > 0) {
      await db.query(
        'INSERT INTO health_records (user_id, weight_kg, record_date) VALUES (?, ?, ?)',
        [uid, Number(b.weightKg), todayDate],
      ).catch(() => {});
    }

    await db.query('DELETE FROM user_daily_ai_plans WHERE user_id = ? AND plan_date = ?', [uid, todayDate]).catch(() => {});

    const [snap, plans, planItems, exRows] = await Promise.all([
      loadUserSnapshot(req, {}),
      db.query('SELECT * FROM workout_plans ORDER BY id'),
      db.query(
        `SELECT i.plan_id, e.name, e.slug, e.primary_muscle
         FROM workout_plan_items i
         JOIN exercises e ON e.id = i.exercise_id`
      ).catch(() => []),
      loadDbExercises(),
    ]);

    const itemsByPlan = new Map();
    for (const it of planItems) {
      if (!itemsByPlan.has(it.plan_id)) itemsByPlan.set(it.plan_id, []);
      itemsByPlan.get(it.plan_id).push(it);
    }

    const personalized = buildPersonalizedCatalog(snap, plans, itemsByPlan, exRows);
    const homeFeed = await generateHomeFeedForUser(snap, exRows, { refresh: true });
    const savedSettings = await db.one('SELECT * FROM user_settings WHERE user_id = ?', [uid]);

    res.json({
      ok: true,
      filterProfile: personalized.filterProfile,
      personalizedSections: personalized.sections,
      filteredPlans: personalized.filteredPlans,
      homeFeed,
      settings: savedSettings,
    });
  } catch (e) { next(e); }
});

/**
 * GET /api/ai/personalized-catalog
 * Strict per-user filtered workouts & sections computed from req.user's saved DB profile.
 */
router.get('/personalized-catalog', requireAuth, async (req, res, next) => {
  try {
    const [snap, plans, planItems, exRows] = await Promise.all([
      loadUserSnapshot(req, {}),
      db.query('SELECT * FROM workout_plans ORDER BY id'),
      db.query(
        `SELECT i.plan_id, e.name, e.slug, e.primary_muscle
         FROM workout_plan_items i
         JOIN exercises e ON e.id = i.exercise_id`
      ).catch(() => []),
      loadDbExercises(),
    ]);
    const itemsByPlan = new Map();
    for (const it of planItems) {
      if (!itemsByPlan.has(it.plan_id)) itemsByPlan.set(it.plan_id, []);
      itemsByPlan.get(it.plan_id).push(it);
    }
    const result = buildPersonalizedCatalog(snap, plans, itemsByPlan, exRows);
    res.json({
      ok: true,
      userId: req.user.id,
      userName: snap.userName || 'Member',
      intakeComplete: !!snap.intakeComplete,
      ...result,
    });
  } catch (e) { next(e); }
});

/**
 * POST /api/ai/walk-plan
 * Asks AI / physiology engine before walk starts based on planned distance, mode & feeling.
 */
router.post('/walk-plan', requireAuth, async (req, res, next) => {
  try {
    const snap = await loadUserSnapshot(req, req.body || {});
    const preWalkPlan = await buildPreWalkPlan(req.body || {}, snap);
    res.json({ ok: true, preWalkPlan });
  } catch (e) { next(e); }
});

/**
 * POST /api/ai/walk-analysis
 * Evaluates a completed outdoor GPS walk using Compendium MET science, LISS
 * fat oxidation math, gym recovery research, and Groq AI coaching.
 */
router.post('/walk-analysis', requireAuth, async (req, res, next) => {
  try {
    const snap = await loadUserSnapshot(req, req.body || {});
    const out = await analyzeWalkPhysiology(req.body || {}, snap);
    res.json({ ok: true, ...out });
  } catch (e) { next(e); }
});

module.exports = router;
