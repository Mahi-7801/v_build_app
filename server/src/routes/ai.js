const express = require('express');
const db = require('../db');
const config = require('../config');

const router = express.Router();

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// Patterns of movements to exclude when a user reports pain in that joint/area.
const PAIN_AVOID = {
  knee: /jump|lunge|burpee|hop|skipping|split squat|plie/i,
  lower_back: /sit-up|v-up|windshield|hyperextension|twist/i,
  back: /sit-up|v-up|windshield|hyperextension|twist/i,
  shoulder: /pike push|handstand|decline push|diamond push|dip/i,
  ankle: /jump|hop|skipping|calf hop|burpee/i,
  wrist: /push-up|mountain climber|burpee|inchworm|plank leg|spiderman plank/i,
  neck: /crunch|sit-up/i,
};

// Gentle / supportive moves prioritized when a user reports pain in that joint/area.
const PAIN_PREFER = {
  knee: /bridge|wall sit|quad stretch|calf stretch|side-lying|child/i,
  lower_back: /cat cow|child|bridge|cobra|knee to chest|lumbar twist/i,
  back: /cat cow|child|bridge|cobra|knee to chest/i,
  shoulder: /arm circle|shoulder stretch|chest stretch|rhomboid|wall push|cat cow/i,
  ankle: /calf stretch|bridge|crunch|plank|arm|squat/i,
  wrist: /squat|lunge|crunch|bridge|leg raise|calf|stretch|wall/i,
  neck: /cat cow|shoulder|chest stretch|arm circle|child/i,
};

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

function buildVoiceSummary({ title, bmiInfo, pains, minutesText, focusLabel, exercises }) {
  const parts = [];
  if (bmiInfo.bmi > 0) {
    parts.push(`Your B M I is ${bmiInfo.bmi}, in the ${bmiInfo.bmiCategory} range, so this plan focuses on ${bmiInfo.goalBias}.`);
  } else {
    parts.push(`Here is your personalized workout plan: ${title.toLowerCase()}.`);
  }
  if (pains.length) {
    parts.push(`To protect your ${pains.map((p) => p.label.toLowerCase()).join(' and ')}, jumping and stressful movements were replaced with safer alternatives.`);
  } else {
    parts.push(`This session targets ${focusLabel} for about ${minutesText}, starting with ${exercises[0]?.name || 'your warm up'}.`);
  }
  parts.push('Keep steady breathing and tap Start Workout whenever you are ready.');
  return parts.join(' ');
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

function selectSafePool(exRows, areas, pains, impactMode, levelNum) {
  const avoidPatterns = pains.map((p) => PAIN_AVOID[p.key]).filter(Boolean);
  if (impactMode === 'low_impact') avoidPatterns.push(/jump|burpee|hop/i);
  const preferPatterns = pains.map((p) => PAIN_PREFER[p.key]).filter(Boolean);

  const areaRegex = areas.length && !areas.includes('Full Body')
    ? new RegExp(areas.map((a) => norm(a)).join('|'), 'i')
    : null;

  const safe = exRows.filter((ex) => {
    const label = `${ex.name} ${ex.slug || ''}`;
    if (avoidPatterns.some((rx) => rx.test(label))) return false;
    return Number(ex.level || 1) <= Math.max(1, levelNum + 1);
  });
  const pool = safe.length >= 6 ? safe : exRows;

  // Score exercises so preferred pain-safe & focus-area matches bubble to top.
  return [...pool].sort((a, b) => {
    const aText = `${a.name} ${a.primary_muscle || ''}`;
    const bText = `${b.name} ${b.primary_muscle || ''}`;
    const aPref = preferPatterns.some((rx) => rx.test(aText)) ? 3 : 0;
    const bPref = preferPatterns.some((rx) => rx.test(bText)) ? 3 : 0;
    const aArea = areaRegex && areaRegex.test(aText) ? 2 : 0;
    const bArea = areaRegex && areaRegex.test(bText) ? 2 : 0;
    return (bPref + bArea) - (aPref + aArea) || Number(a.level || 1) - Number(b.level || 1);
  });
}

function toPlayableExercise(row, fallbackName, i, bmiInfo, pains, customNote) {
  const painNote = pains.length && i < pains.length
    ? `Low-impact choice to protect your ${pains[i].label.toLowerCase()}.`
    : pains.length
      ? `Safe joint-friendly pace — protect your ${pains[0].label.toLowerCase()}.`
      : 'Controlled movement with steady breathing.';
  return {
    id: row ? Number(row.id) : 100000 + i,
    exercise_id: row ? Number(row.id) : null,
    action_id: row ? Number(row.action_id) : 15,
    sequence: i + 1,
    slug: row?.slug || `ai-${i + 1}`,
    name: row?.name || fallbackName,
    unit: row?.unit || 's',
    time_sec: bmiInfo.timeSec,
    rest_sec: bmiInfo.restSec,
    rounds: 1,
    image_path: row?.image_path || null,
    lottie_path: row?.lottie_path || null,
    audio_url: row?.audio_url || null,
    calories_per_unit: Number(row?.calories_per_unit || 0.12),
    sets: bmiInfo.sets,
    reps: bmiInfo.reps,
    note: customNote || painNote,
  };
}

/** Deterministic, BMI + pain + variation-aware plan builder using real DB exercises. */
function fallbackPlan(a, exRows = []) {
  const level = String(a.pushupLevel || a.level || 'beginner').toLowerCase();
  const levelNum = level === 'advanced' ? 3 : level === 'intermediate' ? 2 : 1;
  const levelLabel = levelNum === 3 ? 'Advanced' : levelNum === 2 ? 'Intermediate' : 'Beginner';
  const pains = canonicalPain(a.concerns || a.painAreas || []);
  const bmiInfo = computeBmiInfo(a);

  const variation = Math.max(0, Number(a.variation || 0));
  const rawAreas = a.focusAreas?.length ? [...a.focusAreas] : ['Full Body'];
  const allFocusPool = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'];
  const areas = variation > 0 && rawAreas.length === 1 && !a.lockFocus
    ? [rawAreas[0], allFocusPool[(allFocusPool.indexOf(rawAreas[0]) + variation) % allFocusPool.length]]
    : rawAreas;

  const durationMin = Number(a.durationMin) || (levelNum === 3 ? 20 : levelNum === 2 ? 15 : 10);
  const count = Math.min(9, Math.max(5, Math.round(durationMin / 2)));

  const sortedPool = selectSafePool(exRows, areas, pains, bmiInfo.impactMode, levelNum);
  const offset = sortedPool.length > count ? (variation * 3) % Math.max(1, sortedPool.length - count) : 0;
  const pickedRows = sortedPool.slice(offset, offset + count);

  const staticFallback = ['BUTT BRIDGE', 'PLANK', 'WALL PUSH-UPS', 'SQUATS', 'ARM CIRCLES', 'CAT COW POSE', 'CHILD\'S POSE'];
  const exercises = (pickedRows.length ? pickedRows : staticFallback.slice(0, count).map((n) => ({ name: n })))
    .map((row, i) => toPlayableExercise(row.id ? row : null, row.name, i, bmiInfo, pains));

  const days = Math.min(7, Math.max(1, Number(a.weeklyDays || 3)));
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const start = Math.max(0, dayNames.indexOf(a.firstDayOfWeek));
  const goalText = { lose_weight: 'fat loss', build_muscle: 'muscle gain', keep_fit: 'staying fit', stay_fit: 'staying fit' }[a.goal] || 'fitness';

  const variantPrefix = variation > 0 ? ['CUSTOM ', 'ALTERNATIVE ', 'FRESH ', 'BALANCED '][variation % 4] : '';
  const painTag = pains.length ? ` · ${pains[0].label.toUpperCase()} SAFE` : '';
  const bmiTag = bmiInfo.bmi > 0 ? ` (${bmiInfo.bmiCategory})` : '';
  const title = `${variantPrefix}${goalText} PLAN FOR ${areas.join(' + ')}${painTag}`.toUpperCase();
  const focusLabel = areas.join(', ');
  const minutesText = `${Math.max(4, Math.round(exercises.length * (bmiInfo.timeSec + bmiInfo.restSec) / 60))}–${durationMin} Min`;
  const voiceSummary = buildVoiceSummary({ title, bmiInfo, pains, minutesText, focusLabel, exercises });

  return {
    title,
    subtitle: `${levelLabel} · ${days} days/wk${bmiTag}${pains.length ? ` · Safe for ${pains.map((p) => p.label).join(', ')}` : ''}`,
    summary: bmiInfo.bmi > 0
      ? `Tailored for your BMI ${bmiInfo.bmi} (${bmiInfo.bmiCategory}) with focus on ${focusLabel}${pains.length ? `, protecting your ${pains.map((p) => p.label.toLowerCase()).join(', ')}` : ''}.`
      : `Built for your ${levelLabel.toLowerCase()} level targeting ${focusLabel}${pains.length ? ` with safe choices for your ${pains.map((p) => p.label.toLowerCase()).join(', ')}` : ''}.`,
    bmi: bmiInfo.bmi,
    bmiCategory: bmiInfo.bmiCategory,
    painAreas: pains.map((p) => p.label),
    safetyNote: pains.length
      ? `High-stress exercises affecting your ${pains.map((p) => p.label.toLowerCase()).join(', ')} were filtered out automatically.`
      : 'No pain restrictions active — standard joint-friendly pacing applied.',
    voiceSummary,
    stats: [
      { label: 'Daily Time', value: minutesText },
      { label: 'Level', value: levelLabel },
      { label: 'Target area', value: focusLabel },
      { label: 'BMI Focus', value: bmiInfo.bmi > 0 ? `${bmiInfo.bmi} · ${bmiInfo.bmiCategory}` : 'No Equipment' },
    ],
    exercises,
    weeklySchedule: Array.from({ length: days }, (_, i) => ({
      day: dayNames[(start + i) % 7],
      focus: areas[i % areas.length],
    })),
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
        `Rest ${bmiInfo.restSec}s between exercises and hydrate well`,
      ],
    },
    generatedBy: 'smart_engine',
  };
}

function buildPrompt(a, candidateNames, bmiInfo, pains) {
  const excludes = Array.isArray(a.excludeTitles) ? a.excludeTitles.slice(0, 6) : [];
  return `You are a certified personal trainer designing a safe, personalized home workout plan.

USER PROFILE:
- Goal: ${a.goal || 'keep_fit'}
- Level: ${a.pushupLevel || a.level || 'beginner'}
- Focus areas: ${(a.focusAreas || ['Full Body']).join(', ')}
- Pain / discomfort areas (MUST avoid aggravating moves): ${pains.length ? pains.map((p) => p.label).join(', ') : 'None (pain-free)'}
- BMI: ${bmiInfo.bmi > 0 ? `${bmiInfo.bmi} (${bmiInfo.bmiCategory}) -> ${bmiInfo.goalBias}` : 'Not provided'}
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

router.post('/plan', async (req, res) => {
  const answers = req.body || {};
  const exRows = await loadDbExercises();
  const base = fallbackPlan(answers, exRows);
  const apiKey = (process.env.GROQ_API_KEY || config.groq.apiKey || '').trim();
  const model = (process.env.GROQ_MODEL || config.groq.model || 'openai/gpt-oss-20b').trim();

  if (!apiKey) return res.json(base);

  try {
    const pains = canonicalPain(answers.concerns || answers.painAreas || []);
    const bmiInfo = computeBmiInfo(answers);
    const levelNum = String(answers.pushupLevel || answers.level || 'beginner') === 'advanced'
      ? 3
      : String(answers.pushupLevel || answers.level || 'beginner') === 'intermediate' ? 2 : 1;
    const safePool = selectSafePool(exRows, answers.focusAreas || ['Full Body'], pains, bmiInfo.impactMode, levelNum);
    const candidateNames = safePool.slice(0, 45).map((e) => e.name);

    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: buildPrompt(answers, candidateNames, bmiInfo, pains) }],
        temperature: 0.45,
        max_completion_tokens: 1500,
        response_format: { type: 'json_object' },
      }),
      signal: AbortSignal.timeout(25000),
    });

    if (!response.ok) {
      const text = await response.text();
      console.error('[ai] groq error', response.status, text.slice(0, 300));
      return res.json(base);
    }

    const payload = await response.json();
    const content = payload?.choices?.[0]?.message?.content;
    const plan = JSON.parse(content || '{}');
    if (!plan.title || !Array.isArray(plan.exercises) || !plan.exercises.length) {
      return res.json(base);
    }

    // Hydrate every AI-picked exercise against real DB exercise rows so animations & audio play.
    const playable = plan.exercises.map((item, i) => {
      const hit = matchExerciseRow(safePool, item.name) || safePool[i % Math.max(1, safePool.length)] || null;
      return toPlayableExercise(hit, item.name || hit?.name || `Exercise ${i + 1}`, i, bmiInfo, pains, item.note);
    });

    return res.json({
      ...base,
      ...plan,
      exercises: playable,
      bmi: bmiInfo.bmi,
      bmiCategory: bmiInfo.bmiCategory,
      painAreas: pains.map((p) => p.label),
      voiceSummary: plan.voiceSummary || base.voiceSummary,
      generatedBy: 'groq',
    });
  } catch (e) {
    console.error('[ai] generation failed:', e.message);
    return res.json(base);
  }
});

module.exports = router;
