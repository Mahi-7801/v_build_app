const express = require('express');
const db = require('../db');
const config = require('../config');
const { optionalAuth } = require('../middleware/auth');

const router = express.Router();

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Patterns of movements to exclude when a user reports pain in that joint/area.
const PAIN_AVOID = {
  knee: /jump|lunge|burpee|hop|skipping|split squat|plie/i,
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

  const areaRegex = areas.length && !areas.includes('Full Body')
    ? new RegExp(areas.map((a) => norm(a)).join('|'), 'i')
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

  // Score exercises by pain safety, target muscle area, and Morning/Evening circadian suitability.
  return [...pool].sort((a, b) => {
    const aText = `${a.name} ${a.primary_muscle || ''}`;
    const bText = `${b.name} ${b.primary_muscle || ''}`;
    const aPref = preferPatterns.some((rx) => rx.test(aText)) ? 3 : 0;
    const bPref = preferPatterns.some((rx) => rx.test(bText)) ? 3 : 0;
    const aArea = areaRegex && areaRegex.test(aText) ? 2 : 0;
    const bArea = areaRegex && areaRegex.test(bText) ? 2 : 0;
    const morningRx = /warm|stretch|bridge|plank|arm circle|jack|squat|cat cow/i;
    const middayRx = /stretch|wall|crunch|arm circle|cat cow|child|plank/i;
    const eveningRx = /stretch|pose|cobra|bridge|plank|crunch|wall sit|calf|quad|shoulder/i;
    const bedtimeRx = /stretch|pose|child|cobra|cat cow|lumbar|quad|calf|butterfly/i;
    const slotRx = slot === 'morning' ? morningRx
      : slot === 'midday' ? middayRx
        : slot === 'bedtime' ? bedtimeRx
          : slot === 'evening' ? eveningRx
            : null;
    const aSlot = slotRx && slotRx.test(aText) ? 2 : 0;
    const bSlot = slotRx && slotRx.test(bText) ? 2 : 0;
    return (bPref + bArea + bSlot) - (aPref + aArea + aSlot) || Number(a.level || 1) - Number(b.level || 1);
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
  const pains = canonicalPain(a.concerns || a.painAreas || []);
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
  const slot = a.slot === 'morning' || a.slot === 'evening' ? a.slot : 'daily';
  const completedToday = Math.max(0, Number(a.completedToday || 0));
  const todayCalories = Math.max(0, Number(a.todayCalories || 0));
  return `You are a certified personal trainer designing a safe, personalized home workout plan.

USER PROFILE:
- Time slot: ${slot} (${slot === 'morning' ? 'energizing morning activation' : slot === 'evening' ? (completedToday > 0 ? 'evening recovery/stretch after daytime workout' : 'evening catch-up session') : 'general daily session'})
- Goal: ${a.goal || 'keep_fit'}
- Level: ${a.pushupLevel || a.level || 'beginner'}
- Day-by-Day Performance: ${perf ? `Day ${perf.dayNumber} · ${perf.score} Score · ${perf.trend} (${perf.timeBonusSec >= 0 ? `+${perf.timeBonusSec}` : perf.timeBonusSec}s/move, sets=${perf.targetSets})` : 'Day 1 Baseline'}
- Focus areas: ${(a.focusAreas || ['Full Body']).join(', ')}
- Pain / discomfort areas (MUST avoid aggravating moves): ${pains.length ? pains.map((p) => p.label).join(', ') : 'None (pain-free)'}
- Body Weight / BMI: ${bmiInfo.weightKg > 0 ? `${bmiInfo.weightKg} kg, ` : ''}${bmiInfo.bmi > 0 ? `BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory}) -> ${bmiInfo.goalBias}` : 'Not provided'}
- Completed workouts today: ${completedToday} (${Math.round(todayCalories)} kcal)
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
      db.one('SELECT weight_kg, height_cm, goal_type, difficulty, language FROM user_settings WHERE user_id = ?', [req.user.id]),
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
    if (!out.weightKg && healthRows[0]?.weight_kg) out.weightKg = Number(healthRows[0].weight_kg);
    if (!out.weightKg && settings?.weight_kg) out.weightKg = Number(settings.weight_kg);
    if (!out.heightCm && settings?.height_cm) out.heightCm = Number(settings.height_cm);
    if (healthRows.length >= 2) {
      out.weightTrendKg = Math.round((Number(healthRows[0].weight_kg) - Number(healthRows[1].weight_kg)) * 10) / 10;
    }
    if (!body.goal && settings?.goal_type) out.goal = settings.goal_type;
    if (!body.lang && settings?.language) out.lang = settings.language;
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

  if (!apiKey) return base;

  try {
    const pains = canonicalPain(answers.concerns || answers.painAreas || []);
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
      return base;
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    const plan = JSON.parse(content || '{}');
    if (!plan.title || !Array.isArray(plan.exercises) || !plan.exercises.length) {
      return base;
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
    };
  } catch (e) {
    console.error('[ai] generation failed:', e.message);
    return base;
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

module.exports = router;
