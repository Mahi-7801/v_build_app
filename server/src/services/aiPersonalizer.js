/**
 * Per-user Groq AI Intake Question Generator, Lifestyle Filter Profile Builder,
 * and Strict Personalized Catalog / Home / Discover Filter Engine.
 */

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const DEFAULT_GROQ_MODEL = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';

const JOINT_AVOID = {
  knee: /squat|lunge|jump|burpee|hop|box|mountain climber|high knee|step[- ]?up|split squat|pistol|wall sit/i,
  lower_back: /superman|back extension|deadlift|sit[- ]?up|leg raise|bicycle|burpee|russian twist|scissor/i,
  shoulder: /push[- ]?up|dip|plank|pike|handstand|burpee|inchworm|shoulder tap|arm circle/i,
  wrist: /push[- ]?up|plank|burpee|mountain climber|dip|inchworm|handstand/i,
  ankle: /jump|hop|burpee|skipping|high knee|calf raise|lunge|mountain climber/i,
  hip: /lunge|squat|leg raise|flutter|scissor|high knee|jump|mountain climber|hip thrust/i,
  neck: /crunch|sit[- ]?up|bicycle|headstand|neck/i,
};

function norm(s) {
  return String(s || '').trim().toLowerCase();
}

function normalizeGoal(raw) {
  const g = norm(raw);
  if (/muscle|bulk|mass|gain|strength|gym|hypertrophy/.test(g)) return 'build_muscle';
  if (/lose|fat|weight|burn|slim|cardio|cut/.test(g)) return 'lose_weight';
  return 'keep_fit';
}

function canonicalPainList(rawList = [], healthConditions = []) {
  const out = [];
  const seen = new Set();
  const push = (key, label) => {
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ key, label });
  };

  for (const item of rawList || []) {
    const s = norm(item);
    if (!s || /no pain|none|healthy/.test(s)) continue;
    if (s.includes('knee')) push('knee', 'Knee');
    else if (s.includes('back') || s.includes('spine')) push('lower_back', 'Lower Back');
    else if (s.includes('shoulder')) push('shoulder', 'Shoulder');
    else if (s.includes('wrist')) push('wrist', 'Wrist');
    else if (s.includes('ankle') || s.includes('foot')) push('ankle', 'Ankle');
    else if (s.includes('hip') || s.includes('pelvis')) push('hip', 'Hip');
    else if (s.includes('neck')) push('neck', 'Neck');
  }

  for (const cond of healthConditions || []) {
    const s = norm(cond);
    if (!s || /healthy|none/.test(s)) continue;
    if (/bp|heart|asthma|breath|fatigue|diabet|thyroid|pcos|surgery|dizz|reflux/.test(s)) push('ankle', cond);
    else if (/back|spine|posture|sciatica|disc/.test(s)) push('lower_back', cond);
    else if (/knee|joint|injury|click/.test(s)) push('knee', cond);
    else if (/wrist/.test(s)) push('wrist', cond);
  }
  return out;
}

function computeBmi(weightKg, heightCm) {
  const w = Number(weightKg || 0);
  const h = Number(heightCm || 0);
  if (w <= 0 || h <= 0) return { bmi: 0, bmiCategory: 'Healthy Weight' };
  const m = h / 100;
  const bmi = Math.round((w / (m * m)) * 10) / 10;
  const bmiCategory = bmi < 18.5
    ? 'Underweight'
    : bmi < 25
      ? 'Healthy Weight'
      : bmi < 30
        ? 'Overweight'
        : 'Obese';
  return { bmi, bmiCategory };
}

function stripJsonFence(text) {
  const raw = String(text || '').trim();
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return fenced ? fenced[1].trim() : raw;
}

async function groqJsonRequest(systemPrompt, userPrompt, opts = {}) {
  const apiKey = String(process.env.GROQ_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, internetOk: false, groqStatus: 'missing_key', error: 'GROQ_API_KEY not configured', data: null };
  }
  const ac = new AbortController();
  const timeoutMs = Number(opts.timeoutMs || 14000);
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetch(GROQ_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: opts.model || DEFAULT_GROQ_MODEL,
        temperature: opts.temperature ?? 0.45,
        max_tokens: opts.maxTokens || 1400,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
      signal: ac.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        ok: false,
        internetOk: true,
        groqStatus: `http_${res.status}`,
        error: errText.slice(0, 200) || `HTTP ${res.status}`,
        data: null,
      };
    }
    const payload = await res.json();
    const content = payload?.choices?.[0]?.message?.content;
    if (!content) {
      return { ok: false, internetOk: true, groqStatus: 'empty_response', error: 'Empty Groq response', data: null };
    }
    const parsed = JSON.parse(stripJsonFence(content));
    return { ok: true, internetOk: true, groqStatus: 'ok', error: null, data: parsed };
  } catch (err) {
    const msg = String(err?.message || err);
    return {
      ok: false,
      internetOk: false,
      groqStatus: err?.name === 'AbortError' ? 'timeout' : 'network_error',
      error: msg,
      data: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

function summarizeEating(es = {}) {
  if (!es || typeof es !== 'object') return 'Flexible meals';
  const parts = [];
  if (es.breakfastTime) parts.push(`Breakfast ${es.breakfastTime}`);
  if (es.lunchTime) parts.push(`Lunch ${es.lunchTime}`);
  if (es.dinnerTime) parts.push(`Dinner ${es.dinnerTime}`);
  if (es.mealsPerDay) parts.push(`${es.mealsPerDay} meals/day`);
  return parts.length ? parts.join(', ') : 'Standard daily meals';
}

function buildContextFallbackQuestions(profile = {}, userName = 'Member') {
  const goal = normalizeGoal(profile.goal);
  const pains = canonicalPainList(profile.concerns, profile.healthConditions);
  const eating = profile.eatingSchedule || {};
  const bedtime = profile.bedtimeTime || '23:00';
  const dinnerTime = eating.dinnerTime || '20:30';
  const breakfastTime = eating.breakfastTime || '08:00';
  const focusStr = (profile.focusAreas || ['Full Body']).slice(0, 3).join(', ');
  const isMuscle = goal === 'build_muscle';
  const isWeightLoss = goal === 'lose_weight';

  const questions = [];

  if (isMuscle) {
    questions.push({
      id: 'equipment_style',
      category: 'Training Gear',
      question: `${userName}, to build size & definition in ${focusStr}, what gear do you have access to?`,
      whyAsked: 'Filters bodyweight mass vs weighted dumbbell workouts across your entire app.',
      options: [
        { value: 'bodyweight_only', label: 'No equipment (Bodyweight only at home)', tag: 'No Equipment' },
        { value: 'dumbbells_available', label: 'Have dumbbells / home gym weights', tag: 'Gym Weights' },
        { value: 'mixed_resistance', label: 'Mix of bodyweight & gym sessions', tag: 'Hybrid' },
      ],
    });
    questions.push({
      id: 'meal_training_gap',
      category: 'Nutrition & Pump',
      question: `Around your eating times (Breakfast ${breakfastTime}, Dinner ${dinnerTime}), when can you fuel & train best?`,
      whyAsked: 'Aligns high-protein workout intensity with your actual food digestion window.',
      options: [
        { value: 'pre_meal_fasted', label: `Morning before ${breakfastTime} (fasted light fuel)`, tag: 'Morning Peak' },
        { value: 'post_meal_energy', label: '60-90 mins after a main meal for max pump', tag: 'Fed Hypertrophy' },
        { value: 'evening_pre_dinner', label: `Evening before ${dinnerTime} dinner`, tag: 'Evening Strength' },
      ],
    });
  } else if (isWeightLoss) {
    questions.push({
      id: 'cardio_style',
      category: 'Fat Burn Style',
      question: `${userName}, which fat-burn pace suits your joints & daily energy (${pains.length ? `protecting ${pains[0].label}` : 'full range'})?`,
      whyAsked: 'Removes incompatible jumps or sprints so every screen matches your comfort.',
      options: [
        { value: 'low_impact_steady', label: 'Low-impact & joint-friendly fat burn (No jumping)', tag: 'Joint Safe' },
        { value: 'brisk_circuits', label: 'Brisk intervals & core circuits', tag: 'HIIT Burn' },
        { value: 'short_consistent', label: 'Short 10-15 min daily calorie burners', tag: 'Quick Burn' },
      ],
    });
    questions.push({
      id: 'dinner_digestion',
      category: 'Meal & Sleep Rhythm',
      question: `With dinner at ${dinnerTime} and bedtime at ${bedtime}, how does your stomach feel at night?`,
      whyAsked: 'Schedules intense burn earlier and gentle digestion/recovery stretch near bedtime.',
      options: [
        { value: 'early_burn_late_stretch', label: 'Prefer morning burn & gentle night stretch', tag: 'AM Burn / PM Relax' },
        { value: 'evening_before_dinner', label: `Train 45 min before ${dinnerTime} dinner`, tag: 'Pre-Dinner' },
        { value: 'late_recovery_only', label: 'Busy day — keep evenings light & calming', tag: 'Stress Relief' },
      ],
    });
  } else {
    questions.push({
      id: 'fitness_priority',
      category: 'Daily Fitness Focus',
      question: `${userName}, what outcome matters most for your ${focusStr} routine?`,
      whyAsked: 'Tailors Home and Discover sections to match mobility, toning, or stamina.',
      options: [
        { value: 'toned_core_energy', label: 'Toned core & steady daily energy', tag: 'Toned Fit' },
        { value: 'flexibility_posture', label: 'Flexibility, posture & pain relief', tag: 'Mobility' },
        { value: 'balanced_stamina', label: 'Balanced strength & cardiovascular health', tag: 'All-Round' },
      ],
    });
  }

  questions.push({
    id: 'sleep_recovery',
    category: 'Sleep & Recovery',
    question: `Going to bed around ${bedtime}, how many quality hours of sleep do you usually get?`,
    whyAsked: 'Protects your recovery by capping session stress if sleep is under 6.5 hours.',
    options: [
      { value: '7_plus_hours', label: '7-8+ hours (Ready for higher intensity)', tag: 'Full Recovery' },
      { value: '6_hours', label: '6-7 hours (Balanced moderate volume)', tag: 'Moderate' },
      { value: 'under_6_hours', label: 'Under 6 hours (Keep stress & fatigue controlled)', tag: 'Recovery Guard' },
    ],
  });

  questions.push({
    id: 'daily_time_budget',
    category: 'Session Length',
    question: 'How long can you realistically train without skipping on busy days?',
    whyAsked: 'Filters workout durations across Home and Discover so plans fit your schedule.',
    options: [
      { value: 'quick_10_15', label: '10 - 15 minutes focused session', tag: 'Express' },
      { value: 'standard_15_25', label: '15 - 25 minutes solid session', tag: 'Standard' },
      { value: 'extended_25_plus', label: '25 - 35+ minutes full training', tag: 'Deep Session' },
    ],
  });

  return {
    greeting: `Welcome ${userName}! Let's lock in your personalized workouts around your health, meals & ${bedtime} bedtime.`,
    questions: questions.slice(0, 4),
  };
}

/**
 * Ask Groq AI to dynamically generate personalized intake follow-up questions
 * from the user's goal, gender, body stats, health conditions, meal times & bedtime.
 */
async function generateDynamicIntakeQuestions(profile = {}, userName = 'Member') {
  const goal = normalizeGoal(profile.goal);
  const pains = canonicalPainList(profile.concerns, [
    ...(profile.healthConditions || []),
    ...(Array.isArray(profile.exerciseTriggers) ? profile.exerciseTriggers : []),
    profile.healthNote || '',
  ]);
  const { bmi, bmiCategory } = computeBmi(profile.weightKg, profile.heightCm);
  const eatingStr = summarizeEating(profile.eatingSchedule);
  const bedtime = profile.bedtimeTime || '23:00';
  const wakeTime = profile.wakeTime || '06:30';
  const focusList = Array.isArray(profile.focusAreas) && profile.focusAreas.length ? profile.focusAreas : ['Full Body'];
  const healthList = Array.isArray(profile.healthConditions) ? profile.healthConditions : [];
  const triggersList = Array.isArray(profile.exerciseTriggers) ? profile.exerciseTriggers : [];
  const langLabel = profile.lang === 'te' ? 'English (simple natural terms)' : 'English';

  const systemPrompt = `You are an elite personal trainer & sports nutritionist interviewing a newly registered app user to strictly filter every workout they will see in the app.
Generate 4 highly relevant, concise multiple-choice follow-up questions specifically referencing their gender, goal, body stats, health issues, exact eating schedule, and bedtime.
Return ONLY valid JSON:
{
  "greeting": "1 short motivating sentence greeting the user by name",
  "questions": [
    {
      "id": "snake_case_id",
      "category": "2-3 word badge",
      "question": "Clear tailored question referencing their specific meal time, bedtime, goal, or health",
      "whyAsked": "1 short sentence explaining how their answer filters workouts",
      "options": [
        { "value": "snake_value_1", "label": "Clear user-friendly choice", "tag": "Short Tag" },
        { "value": "snake_value_2", "label": "Clear user-friendly choice", "tag": "Short Tag" },
        { "value": "snake_value_3", "label": "Clear user-friendly choice", "tag": "Short Tag" }
      ]
    }
  ]
}`;

  const userPrompt = `NEW MEMBER PROFILE:
- Name: ${userName}
- Gender: ${profile.gender || 'not specified'}, Age: ${profile.age || 'adult'}
- Goal: ${goal} (${goal === 'build_muscle' ? 'muscle gain / physique building' : goal === 'lose_weight' ? 'fat loss / weight reduction' : 'fitness, mobility & daily vitality'})
- Focus Body Areas: ${focusList.join(', ')}
- Level: ${profile.pushupLevel || 'beginner'}, Equipment: ${profile.trainingEquipment || 'flexible'}, Lifestyle: ${profile.lifestyleType || 'moderate'}
- Body Metrics: Weight=${profile.weightKg || '?'} kg, Height=${profile.heightCm || '?'} cm${bmi ? ` (BMI ${bmi} - ${bmiCategory})` : ''}
- Health Conditions: ${healthList.length ? healthList.join(', ') : 'None reported'}
- Joint Pain Areas (${profile.painSeverity || 'mild'}): ${pains.length ? pains.map((p) => p.label).join(', ') : 'None reported'}
- Exercise Triggers / Stress: ${triggersList.length ? triggersList.join(', ') : 'None'}; Stress=${profile.stressLevel || 'moderate'}${profile.healthNote ? `; Note="${profile.healthNote}"` : ''}
- Diet Type: ${profile.dietType || 'balanced'}; Habits: ${profile.eatingSchedule?.eatingHabit || 'balanced'}; Water: ${profile.eatingSchedule?.waterIntake || '2-2.5L'}
- Eating / Meal Schedule: ${eatingStr}; Workout Meal Timing: ${profile.eatingSchedule?.workoutMealTiming || 'flexible'}
- Wake Time: ${wakeTime}, Bedtime: ${bedtime}, Sleep Hours: ${profile.eatingSchedule?.sleepHours || '7-8'}
- Preferred Workout Window: ${profile.preferredWorkoutSlot || 'flexible'}; Daily Walk Goal: ${profile.eatingSchedule?.walkTargetKm || '2.0'} km
- Output Language: ${langLabel}

Make each question hyper-specific to THIS person (e.g., if gym/muscle builder, probe weights vs calisthenics, pre/post-meal protein window around ${profile.eatingSchedule?.lunchTime || '13:30'} & ${profile.eatingSchedule?.dinnerTime || '20:30'}, hypertrophy split & sleep recovery before ${bedtime}; if weight loss or pain/health issue, probe joint impact, energy peaks, meal-to-bedtime gap & sustainable stamina). Every option array must have 3 distinct choices.`;

  const res = await groqJsonRequest(systemPrompt, userPrompt, { temperature: 0.45, maxTokens: 1200 });
  if (res.ok && Array.isArray(res.data?.questions) && res.data.questions.length >= 3) {
    const cleanQuestions = res.data.questions
      .slice(0, 5)
      .map((q, idx) => ({
        id: String(q.id || `q_${idx + 1}`).replace(/[^a-zA-Z0-9_]/g, '_'),
        category: String(q.category || 'Personalization').slice(0, 32),
        question: String(q.question || '').trim(),
        whyAsked: String(q.whyAsked || 'Used to filter matching workouts across your app.').trim(),
        options: Array.isArray(q.options) && q.options.length >= 2
          ? q.options.slice(0, 4).map((o, oi) => ({
            value: String(o.value || `opt_${oi + 1}`),
            label: String(o.label || `Option ${oi + 1}`),
            tag: String(o.tag || '').slice(0, 24),
          }))
          : [
            { value: 'yes', label: 'Yes', tag: 'Yes' },
            { value: 'moderate', label: 'Sometimes', tag: 'Balanced' },
            { value: 'no', label: 'No', tag: 'Light' },
          ],
      }))
      .filter((q) => q.question.length > 8);

    if (cleanQuestions.length >= 3) {
      return {
        ok: true,
        internetOk: true,
        groqStatus: 'ok',
        source: 'groq',
        greeting: String(res.data?.greeting || `Hi ${userName}! Let's customize your entire workout plan.`).trim(),
        questions: cleanQuestions,
      };
    }
  }

  const fb = buildContextFallbackQuestions(profile, userName);
  return {
    ok: true,
    internetOk: res.internetOk,
    groqStatus: res.groqStatus,
    groqError: res.error || null,
    source: 'smart_engine',
    greeting: fb.greeting,
    questions: fb.questions,
  };
}

function parseClockMinutes(t) {
  const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

function formatClockMinutes(total) {
  const mins = ((total % 1440) + 1440) % 1440;
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

function buildDeterministicFilterSpec(profile = {}, qaPairs = [], userName = 'Member') {
  const goal = normalizeGoal(profile.goal);
  const eatingObj = (profile.eatingSchedule && typeof profile.eatingSchedule === 'object') ? profile.eatingSchedule : {};
  const pains = canonicalPainList(profile.concerns, [
    ...(profile.healthConditions || []),
    ...(Array.isArray(profile.exerciseTriggers) ? profile.exerciseTriggers : []),
    ...(Array.isArray(eatingObj.exerciseTriggers) ? eatingObj.exerciseTriggers : []),
    profile.healthNote || eatingObj.healthNote || '',
  ]);
  const focusAreas = Array.isArray(profile.focusAreas) && profile.focusAreas.length
    ? profile.focusAreas.map((f) => String(f).trim())
    : ['Full Body'];
  const levelStr = norm(profile.pushupLevel || profile.level || 'beginner');
  const baseLevelNum = levelStr === 'advanced' ? 3 : levelStr === 'intermediate' ? 2 : 1;

  const qaMap = {};
  const qaText = [];
  for (const item of qaPairs || []) {
    if (!item) continue;
    const k = norm(item.id || item.category);
    const v = norm(item.selectedValue || item.value);
    const lbl = norm(item.selectedLabel || item.label);
    if (k) qaMap[k] = { v, lbl };
    qaText.push(`${v} ${lbl}`);
  }
  const combinedQa = qaText.join(' ');
  const eqPref = norm(profile.trainingEquipment || eatingObj.trainingEquipment || '');
  const painSeverity = norm(profile.painSeverity || eatingObj.painSeverity || 'mild');
  const sleepHours = norm(profile.sleepHours || eatingObj.sleepHours || '');
  const stressLevel = norm(profile.stressLevel || eatingObj.stressLevel || '');
  const lifestyleType = norm(profile.lifestyleType || profile.activityLevel || eatingObj.lifestyleType || '');
  const waterIntake = norm(eatingObj.waterIntake || '');
  const workoutMealTiming = norm(eatingObj.workoutMealTiming || '');
  const healthNoteStr = norm(profile.healthNote || eatingObj.healthNote || '');

  const bodyweightOnly = eqPref === 'bodyweight_only'
    || /bodyweight|no equipment|without equipment/.test(combinedQa)
    || qaMap.equipment_style?.v === 'bodyweight_only';
  const lowImpactOnly = pains.length > 0
    || /moderate|strict/.test(painSeverity) && pains.length > 0
    || /under_6|< 6/.test(sleepHours)
    || /high/.test(stressLevel)
    || /reflux|dizz|shortness|surgery|sciatica|disc/.test(`${healthNoteStr} ${combinedQa}`)
    || /low[- ]?impact|no jumping|joint[- ]?friendly|recovery guard|under_6|asthma|heart|bp/.test(combinedQa)
    || (profile.healthConditions || []).some((c) => /bp|heart|asthma|breath|fatigue|diabet|joint|injury|thyroid|pcos|sciatica|disc|surgery/i.test(c));
  const quickDurationOnly = /quick_10_15|10\s*-\s*15|express|under 6|under_6/.test(combinedQa);
  const preferExtended = /extended_25|25\s*-\s*35/.test(combinedQa);

  let maxLevelNum = baseLevelNum;
  if (lowImpactOnly && (pains.length >= 2 || /strict|moderate/.test(painSeverity))) maxLevelNum = Math.min(maxLevelNum, 2);
  if (/under_6|< 6|under 6/.test(sleepHours) || /high/.test(stressLevel) || /under 6|under_6|fatigue|heart|bp/.test(combinedQa) || (profile.healthConditions || []).some((c) => /heart|bp|asthma|surgery|sciatica/i.test(c))) {
    maxLevelNum = Math.min(maxLevelNum, 2);
  }
  if (goal === 'build_muscle' && !lowImpactOnly && baseLevelNum >= 2) {
    maxLevelNum = 3;
  }

  const preferKeywords = new Set();
  const excludeKeywords = new Set(['postpartum', 'pregnancy']);

  for (const f of focusAreas) {
    const lf = norm(f);
    if (lf.includes('arm')) ['arm', 'bicep', 'tricep', 'upper', 'push'].forEach((k) => preferKeywords.add(k));
    if (lf.includes('chest')) ['chest', 'pec', 'push', 'upper'].forEach((k) => preferKeywords.add(k));
    if (lf.includes('abs') || lf.includes('core')) ['abs', 'core', 'six pack', 'crunch', 'plank'].forEach((k) => preferKeywords.add(k));
    if (lf.includes('leg')) ['leg', 'lower', 'thigh', 'calf', 'glute', 'squat'].forEach((k) => preferKeywords.add(k));
    if (lf.includes('shoulder') || lf.includes('back')) ['shoulder', 'back', 'upper', 'posture'].forEach((k) => preferKeywords.add(k));
    if (lf.includes('full')) ['full body', 'total', 'challenge'].forEach((k) => preferKeywords.add(k));
  }

  if (goal === 'build_muscle') {
    ['muscle', 'strength', 'mass', 'chest', 'arm', 'bigger', 'upper', 'abs', 'power', 'hypertrophy', 'toning']
      .forEach((k) => preferKeywords.add(k));
    if (!focusAreas.some((f) => /belly|fat/i.test(f))) {
      ['lose belly', 'fat burn only', 'man boobs', 'weight loss', 'slimming', 'height increase']
        .forEach((k) => excludeKeywords.add(k));
    }
  } else if (goal === 'lose_weight') {
    ['fat', 'burn', 'lose', 'belly', 'cardio', 'hiit', 'full body', 'slim', 'low impact', 'stretch']
      .forEach((k) => preferKeywords.add(k));
    ['bigger arms', 'mass gain', 'bulk', 'chest mass', 'bodybuilder']
      .forEach((k) => excludeKeywords.add(k));
  } else {
    ['keep fit', 'fit', 'stretch', 'mobility', 'posture', 'morning', 'core', 'full body', 'recovery', 'balance']
      .forEach((k) => preferKeywords.add(k));
    ['mass gain', 'bulk', 'man boobs', 'extreme']
      .forEach((k) => excludeKeywords.add(k));
  }

  if (bodyweightOnly) {
    ['dumbbell', 'barbell', 'kettlebell', 'with equipment', 'gym'].forEach((k) => excludeKeywords.add(k));
  }
  if (/desk|sitting|student/.test(lifestyleType)) {
    ['stretch', 'posture', 'neck', 'back'].forEach((k) => preferKeywords.add(k));
  }
  if (lowImpactOnly) {
    ['hiit', 'jump', 'burpee', 'tabata', 'explosive'].forEach((k) => excludeKeywords.add(k));
    preferKeywords.add('stretch');
    preferKeywords.add('low impact');
  }
  if (/low|<1\.5|< 1\.5/.test(waterIntake)) {
    preferKeywords.add('hydration');
  }
  if (/reflux/.test(`${workoutMealTiming} ${healthNoteStr}`)) {
    excludeKeywords.add('crunch');
  }

  const eating = profile.eatingSchedule || {};
  const wakeMin = parseClockMinutes(profile.wakeTime || '06:30') ?? 390;
  const bedMin = parseClockMinutes(profile.bedtimeTime || '23:00') ?? 1380;
  const breakfastMin = parseClockMinutes(eating.breakfastTime || '08:00') ?? 480;
  const dinnerMin = parseClockMinutes(eating.dinnerTime || '20:30') ?? 1230;

  // Smart workout times anchored around wake, meals & bedtime (never too close to sleep!)
  const morningMin = Math.max(wakeMin + 20, Math.min(breakfastMin - 30, 420));
  const safeEveningLatest = (bedMin >= 1080 ? bedMin : bedMin + 1440) - 90;
  const preDinnerMin = dinnerMin - 60;
  const eveningMin = Math.min(preDinnerMin, safeEveningLatest);
  const suggestedMorningTime = formatClockMinutes(morningMin);
  const suggestedEveningTime = formatClockMinutes(Math.max(1020, Math.min(1260, eveningMin)));

  const nutritionAdvice = goal === 'build_muscle'
    ? `Target 25-30g protein after workouts aligned with your ${eating.breakfastTime || '08:00'} breakfast & ${eating.dinnerTime || '20:30'} dinner${waterIntake ? ` (${waterIntake} water daily)` : ''}.`
    : goal === 'lose_weight'
      ? `Keep dinner light around ${eating.dinnerTime || '20:00'} with a 2-3 hour digestion gap before ${profile.bedtimeTime || '23:00'} sleep${waterIntake ? ` & ${waterIntake} water` : ''}.`
      : `Stay hydrated (${waterIntake || '2.5L'}) before ${eating.breakfastTime || '08:00'} and finish dinner by ${eating.dinnerTime || '20:30'} for clean energy.`;

  const sleepAdvice = `Finish active workouts at least 90 mins before your ${profile.bedtimeTime || '23:00'} bedtime (${sleepHours || '7-8'} sleep); gentle stretching fits evenings.`;

  return {
    userName,
    goal,
    focusAreas,
    targetLevel: levelStr || 'beginner',
    maxLevelNum,
    maxDurationMin: quickDurationOnly ? 16 : preferExtended ? 45 : 30,
    equipmentMode: bodyweightOnly ? 'bodyweight_only' : 'flexible',
    lowImpactOnly,
    painSeverity,
    lifestyleType: lifestyleType || 'moderate',
    walkTargetKm: eatingObj.walkTargetKm || '2.0',
    pains: pains.map((p) => p.label),
    painKeys: pains.map((p) => p.key),
    preferKeywords: [...preferKeywords],
    excludeKeywords: [...excludeKeywords],
    nutritionAdvice,
    sleepAdvice,
    suggestedMorningTime,
    suggestedEveningTime,
    filterTag: `${goal.toUpperCase()}_${focusAreas[0]?.toUpperCase().replace(/\s+/g, '_') || 'FULL'}`,
    headline: `${goal === 'build_muscle' ? 'Muscle & Strength' : goal === 'lose_weight' ? 'Fat Burn & Slimming' : 'Fit & Mobility'} · Tailored for ${userName}`,
    coachingSummary: `Curated strictly for ${userName}'s ${focusAreas.join(' + ')} focus, ${lifestyleType || 'daily'} routine, ${summarizeEating(eating)}, bedtime ${profile.bedtimeTime || '23:00'}${pains.length ? `, and health safety (${pains.map((p) => p.label).join(', ')})` : ''}.`,
  };
}

/**
 * Use Groq AI + deterministic guardrails to derive the user's strict filter profile
 * from all onboarding answers + follow-up Q&A.
 */
async function deriveUserFilterProfile(profile = {}, qaPairs = [], userName = 'Member') {
  const base = buildDeterministicFilterSpec(profile, qaPairs, userName);
  const qaLines = (qaPairs || []).map((q, i) => `${i + 1}. ${q.question} -> "${q.selectedLabel || q.selectedValue}"`).join('\n');

  const systemPrompt = `You synthesize a user's fitness intake + follow-up Q&A into strict workout filtering rules and personalized advice.
Return ONLY valid JSON:
{
  "headline": "Short 4-7 word personalized badge headline",
  "coachingSummary": "2 crisp sentences explaining what workouts ARE shown and what IS excluded for this user",
  "nutritionAdvice": "1 actionable sentence tied to their exact eating schedule and goal",
  "sleepAdvice": "1 actionable sentence tied to their exact bedtime & recovery",
  "extraPreferKeywords": ["2-5 short lowercase workout title keywords to prioritize"],
  "extraExcludeKeywords": ["2-5 short lowercase workout title keywords to hide as off-goal"]
}`;

  const userPrompt = `User: ${userName}
Goal: ${base.goal}, Focus: ${base.focusAreas.join(', ')}, Level: ${base.targetLevel}
Pains/Conditions: ${base.pains.length ? base.pains.join(', ') : 'None'}; Health: ${(profile.healthConditions || []).join(', ') || 'None'}
Diet: ${profile.dietType || 'balanced'}, Meals: ${summarizeEating(profile.eatingSchedule)}, Bedtime: ${profile.bedtimeTime || '23:00'}, Wake: ${profile.wakeTime || '06:30'}
Q&A Answers:
${qaLines || 'None'}`;

  const res = await groqJsonRequest(systemPrompt, userPrompt, { temperature: 0.3, maxTokens: 500 });
  if (res.ok && res.data) {
    const extraPref = Array.isArray(res.data.extraPreferKeywords)
      ? res.data.extraPreferKeywords.map((k) => norm(k)).filter((k) => k.length >= 3 && k.length <= 24)
      : [];
    const extraExcl = Array.isArray(res.data.extraExcludeKeywords)
      ? res.data.extraExcludeKeywords.map((k) => norm(k)).filter((k) => k.length >= 3 && k.length <= 24)
      : [];
    return {
      ...base,
      headline: String(res.data.headline || base.headline).trim().slice(0, 72),
      coachingSummary: String(res.data.coachingSummary || base.coachingSummary).trim().slice(0, 260),
      nutritionAdvice: String(res.data.nutritionAdvice || base.nutritionAdvice).trim().slice(0, 220),
      sleepAdvice: String(res.data.sleepAdvice || base.sleepAdvice).trim().slice(0, 220),
      preferKeywords: [...new Set([...base.preferKeywords, ...extraPref])],
      excludeKeywords: [...new Set([...base.excludeKeywords, ...extraExcl])],
      filterSource: 'groq',
    };
  }
  return { ...base, filterSource: 'smart_engine' };
}

function buildEffectiveFilterSpec(snap = {}) {
  const saved = snap.aiFilterProfile && typeof snap.aiFilterProfile === 'object'
    ? snap.aiFilterProfile
    : null;
  const fresh = buildDeterministicFilterSpec(
    {
      goal: snap.goal,
      focusAreas: snap.focusAreas,
      pushupLevel: snap.pushupLevel || snap.level,
      concerns: snap.concerns,
      healthConditions: snap.healthConditions,
      dietType: snap.dietType,
      eatingSchedule: snap.eatingSchedule,
      bedtimeTime: snap.bedtimeTime,
      wakeTime: snap.wakeTime,
      trainingEquipment: snap.trainingEquipment || snap.eatingSchedule?.trainingEquipment,
      lifestyleType: snap.lifestyleType || snap.activityLevel || snap.eatingSchedule?.lifestyleType,
      painSeverity: snap.painSeverity || snap.eatingSchedule?.painSeverity,
      exerciseTriggers: snap.exerciseTriggers || snap.eatingSchedule?.exerciseTriggers,
      stressLevel: snap.stressLevel || snap.eatingSchedule?.stressLevel,
      healthNote: snap.healthNote || snap.eatingSchedule?.healthNote,
    },
    Array.isArray(snap.intakeQa) ? snap.intakeQa : [],
    snap.userName || 'Member',
  );
  if (!saved) return fresh;
  return {
    ...fresh,
    ...saved,
    // Always enforce current pain safety + latest goal constraints deterministically
    painKeys: fresh.painKeys,
    pains: fresh.pains,
    lowImpactOnly: fresh.lowImpactOnly || saved.lowImpactOnly,
    preferKeywords: [...new Set([...(fresh.preferKeywords || []), ...(saved.preferKeywords || [])])],
    excludeKeywords: [...new Set([...(fresh.excludeKeywords || []), ...(saved.excludeKeywords || [])])],
  };
}

function getPlanLevelNum(plan) {
  const l = norm(plan.level);
  if (l === '3' || l === 'advanced') return 3;
  if (l === '2' || l === 'intermediate') return 2;
  return 1;
}

function isStretchPlanObj(plan = {}) {
  const cat = norm(plan.category || '');
  const title = norm(`${plan.name || ''} ${plan.code || ''} ${plan.focus_area || ''}`);
  return cat === 'stretch' || /\bstretch|\bstretching\b|warm[- ]?up|warmup|mobility|\brelief\b|posture|cool[- ]?down|sleepy/.test(title);
}

function isInternalVariantPlan(plan = {}) {
  const n = norm(plan.name || '');
  const code = norm(plan.code || '');
  return /^difficulty variant|^d_ch_1_|^l\d+\/d_ch_|^exercise \d+/.test(n) || /^diff\//.test(code);
}

function scorePlanForUser(plan, planExercises, spec) {
  if (isInternalVariantPlan(plan)) {
    return { allowed: false, hardBlocked: false, reason: 'internal_variant', score: -999 };
  }
  const titleText = norm(`${plan.name || ''} ${plan.category || ''} ${plan.code || ''} ${plan.focus_area || ''}`);
  const safeTitleText = titleText.replace(/\bno[\s_-]+(?:jumping|jump|push[- ]?ups?|crunch(?:es)?|equipment)\b/g, ' ');
  const isStretch = isStretchPlanObj(plan);
  const explicitlyLowImpact = /\blow[\s_-]?impact\b|\bno[\s_-]+jumping\b/.test(titleText);

  // 1. Strict Pain & Health Safety Gate
  for (const pk of spec.painKeys || []) {
    const rx = JOINT_AVOID[pk];
    if (rx && (rx.test(safeTitleText) || (planExercises || []).some((e) => rx.test(`${e.name || ''} ${e.slug || ''}`)))) {
      if (!isStretch) {
        return { allowed: false, hardBlocked: true, reason: `unsafe_${pk}`, score: -999 };
      }
    }
  }
  const hasHighImpactExercise = (planExercises || []).some((e) => /\bjump|burpee|\bhop\b|high knee|skipping/i.test(`${e.name || ''} ${e.slug || ''}`));
  if (spec.lowImpactOnly && !isStretch && (hasHighImpactExercise || (!explicitlyLowImpact && /hiit|tabata|jump|burpee|explosive/i.test(safeTitleText)))) {
    return { allowed: false, hardBlocked: true, reason: 'high_impact_blocked', score: -500 };
  }

  // Health conditions safety: never allow L3 advanced extreme intensity for heart/BP/asthma/diabetes/fatigue
  const pLevel = getPlanLevelNum(plan);
  if (spec.lowImpactOnly && pLevel >= 3 && !isStretch) {
    return { allowed: false, hardBlocked: true, reason: 'intense_health_guard', score: -450 };
  }

  // 2. Strict Opposite-Goal & Equipment Exclusion Gate
  if (spec.goal === 'build_muscle' && !isStretch) {
    if (/lose belly|weight loss|man boobs|slimming|fat burn|height increase/i.test(safeTitleText)) {
      return { allowed: false, hardBlocked: false, reason: 'off_goal_fat_loss', score: -120 };
    }
  } else if (spec.goal === 'lose_weight' && !isStretch) {
    if (/bigger arms|chest mass|chest muscle|muscle builder|bulk|mass gain|muscle gain|bodybuilder/i.test(safeTitleText)) {
      return { allowed: false, hardBlocked: false, reason: 'off_goal_bulk', score: -120 };
    }
  }

  if (spec.equipmentMode === 'bodyweight_only' && /barbell|kettlebell|gym/i.test(safeTitleText)) {
    return { allowed: false, hardBlocked: false, reason: 'requires_equipment', score: -200 };
  }

  // Additional AI exclude keywords (soft/hard exclusion)
  for (const kw of spec.excludeKeywords || []) {
    const nkw = norm(kw);
    if (!nkw || isStretch) continue;
    if (/^(hiit|jump)$/.test(nkw) && explicitlyLowImpact) continue;
    if (safeTitleText.includes(nkw)) {
      return { allowed: false, hardBlocked: false, reason: `exclude_${kw}`, score: -100 };
    }
  }

  // Level preference (Discover still keeps health-safe L1/L2 plans for filter chips)
  if (pLevel > (spec.maxLevelNum || 3) && !isStretch) {
    return { allowed: false, hardBlocked: false, reason: 'above_level', score: -40 };
  }

  // Duration check (normalize multi-day aggregate durations)
  const rawMins = Math.round(Number(plan.duration_sec || 600) / 60);
  const mins = rawMins > 55 ? Math.min(25, Math.max(7, Math.round(rawMins / 14))) : rawMins;
  if (spec.maxDurationMin && mins > spec.maxDurationMin + 8 && !isStretch) {
    return { allowed: false, hardBlocked: false, reason: 'too_long', score: -50 };
  }

  // Positive Relevance Scoring (match against plan title/category, never marketing descriptions)
  let score = isStretch ? 4 : 12;
  for (const f of spec.focusAreas || []) {
    const lf = norm(f);
    if (isStretch && lf !== 'stretch' && !lf.includes('stretch')) continue;
    if (lf === 'full body' && (/full body|total|7 minute 4 moves/.test(titleText) || norm(plan.category) === 'full_body')) score += 22;
    else if (lf === 'arm' && (norm(plan.category) === 'arms' || /\barm\b|\barms\b|bicep|tricep|forearm/.test(titleText))) score += 28;
    else if (lf === 'chest' && (norm(plan.category) === 'chest' || /chest|\bpec\b/.test(titleText))) score += 28;
    else if (lf === 'abs' && (norm(plan.category) === 'abs' || /\babs\b|\bcore\b|plank|six[- ]?pack/.test(titleText))) score += 28;
    else if (lf === 'leg' && (norm(plan.category) === 'legs' || /\bleg\b|\blegs\b|lower|thigh|glute|\bbutt\b/.test(titleText))) score += 28;
    else if (lf && titleText.includes(lf)) score += 24;
  }

  for (const kw of spec.preferKeywords || []) {
    if (kw && titleText.includes(norm(kw))) score += 11;
  }

  const targetNum = spec.targetLevel === 'advanced' ? 3 : spec.targetLevel === 'intermediate' ? 2 : 1;
  if (pLevel === targetNum) score += 10;
  else if (Math.abs(pLevel - targetNum) === 1) score += 4;

  // Prefer standalone single-session workouts over numbered multi-day Day 2..28 duplicates
  const dayMatch = norm(plan.name || '').match(/\bday\s*(\d+)$/i);
  if (dayMatch) {
    score += Number(dayMatch[1]) === 1 ? 0 : -8;
  }

  return { allowed: true, hardBlocked: false, reason: 'matched', score };
}

function formatPlanCard(p) {
  const lvl = getPlanLevelNum(p);
  const rawSec = Number(p.duration_sec || 600);
  const rawMins = Math.round(rawSec / 60);
  const minutes = rawMins > 55
    ? Math.min(25, Math.max(7, Math.round(rawMins / 14)))
    : Math.max(5, rawMins);
  const rawEx = Number(p.total_exercises || p.exercises_count || 8);
  const totalExercises = rawEx > 40 ? Math.min(24, Math.max(8, Math.round(rawEx / 14))) : rawEx;
  return {
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description || '',
    category: p.category || 'workout',
    level: lvl === 3 ? 'Advanced' : lvl === 2 ? 'Intermediate' : 'Beginner',
    levelNum: lvl,
    durationSec: minutes * 60,
    minutes,
    totalExercises,
    isPro: !!p.is_pro,
    coverImage: p.cover_image || null,
    matchReason: p._matchReason || 'Matched to your AI profile',
    matchScore: p._matchScore || 10,
  };
}

/**
 * Shared DB loader for a user's saved filter spec (used consistently by Home, Discover, Explore & Plans).
 */
async function loadUserFilterSpecForUserId(db, userId, fallbackName = 'Member') {
  if (!userId) return null;
  const us = await db.one(
    `SELECT goal_type, main_goal, pushup_level, difficulty, focus_areas_json,
            concerns_json, health_conditions_json, diet_type, eating_schedule_json,
            bedtime_time, wake_time, intake_qa_json, ai_filter_profile_json
     FROM user_settings WHERE user_id = ?`,
    [userId],
  ).catch(() => null);
  if (!us) return null;
  const diffNum = Number(us.difficulty || 1);
  return buildEffectiveFilterSpec({
    userName: fallbackName,
    goal: us.main_goal || us.goal_type || 'keep_fit',
    pushupLevel: us.pushup_level || (diffNum >= 3 ? 'advanced' : diffNum === 2 ? 'intermediate' : 'beginner'),
    focusAreas: db.parseJson(us.focus_areas_json, ['Full Body']),
    concerns: db.parseJson(us.concerns_json, []),
    healthConditions: db.parseJson(us.health_conditions_json, []),
    dietType: us.diet_type,
    eatingSchedule: db.parseJson(us.eating_schedule_json, null),
    bedtimeTime: us.bedtime_time,
    wakeTime: us.wake_time,
    intakeQa: db.parseJson(us.intake_qa_json, null),
    aiFilterProfile: db.parseJson(us.ai_filter_profile_json, null),
  });
}

/**
 * Filter real database workout_plans & exercises strictly for the active user's profile,
 * goal, health conditions, eating schedule, bedtime, and Groq Q&A.
 * Hides is_pro plans before PRO payment clears (!isPro) and unlocks all health-safe
 * PRO workouts across all sections once isPro === true.
 */
function buildPersonalizedCatalog(snap, plans = [], itemsByPlan = new Map(), exRows = [], opts = {}) {
  const isPro = !!(snap.isPro || snap.isAdmin || opts.isPro);
  const spec = buildEffectiveFilterSpec(snap);
  const scored = (plans || []).map((p) => {
    const pItems = itemsByPlan.get(p.id) || [];
    const evalRes = scorePlanForUser(p, pItems, spec);
    return { plan: p, items: pItems, ...evalRes };
  });

  let matchedAll = scored
    .filter((s) => s.allowed)
    .sort((a, b) => b.score - a.score);

  // Discover catalog: strictly enforce health/pain safety, off-goal & excludeKeywords & PRO gate,
  // while keeping health-safe L1/L2 levels and >=15 min durations available for filter chips.
  const discoverAll = scored
    .filter((s) => {
      if (s.allowed) return true;
      if (s.hardBlocked) return false;
      if (s.reason === 'above_level' || s.reason === 'too_long') {
        const lvl = getPlanLevelNum(s.plan);
        if (spec.lowImpactOnly && lvl >= 3 && !isStretchPlanObj(s.plan)) return false;
        return true;
      }
      return false;
    })
    .sort((a, b) => (b.allowed ? 1000 : 0) + b.score - ((a.allowed ? 1000 : 0) + a.score));

  if (matchedAll.length < 4) {
    const existingIds = new Set(matchedAll.map((m) => m.plan.id));
    const safeExtra = discoverAll.filter((s) => !existingIds.has(s.plan.id));
    matchedAll = [...matchedAll, ...safeExtra.slice(0, 4 - matchedAll.length)];
  }

  const proLockedCount = discoverAll.filter((m) => !!m.plan.is_pro).length;
  const matched = isPro ? matchedAll : matchedAll.filter((m) => !m.plan.is_pro);
  const discoverMatched = isPro ? discoverAll : discoverAll.filter((m) => !m.plan.is_pro);

  const cards = matched.map((m) => formatPlanCard({
    ...m.plan,
    _matchReason: `Matched for ${spec.goal.replace('_', ' ')} (${spec.focusAreas.slice(0, 2).join(', ')})`,
    _matchScore: m.score,
  }));

  const discoverCards = discoverMatched.map((m) => formatPlanCard({
    ...m.plan,
    _matchReason: `Health-safe for ${spec.pains.length ? spec.pains.join(', ') : spec.goal.replace('_', ' ')}`,
    _matchScore: m.score,
  }));

  const hasHealthIntake = !!(
    snap.intakeComplete
    || (Array.isArray(snap.concerns) && snap.concerns.some((c) => c && !/no pain|none/i.test(c)))
    || (Array.isArray(snap.healthConditions) && snap.healthConditions.some((c) => c && !/healthy|none/i.test(c)))
    || (snap.aiFilterProfile && typeof snap.aiFilterProfile === 'object')
  );

  const nonStretchCards = cards.filter((c) => !isStretchPlanObj(c));
  const nonStretchDiscover = discoverCards.filter((c) => !isStretchPlanObj(c));
  const heroChallenge = nonStretchCards.find((c) => /full[\s_-]?body|challenge|chest|\barm\b|fat burn|sculpt/i.test(c.name)) || nonStretchCards[0] || cards[0] || null;
  const challenges = (nonStretchCards.length ? nonStretchCards : nonStretchDiscover).filter((c) => /challenge|28|days|chest|\barm\b|fat burn|full body|sculpt/i.test(`${c.name} ${c.category}`)).slice(0, 4);
  const picksBase = nonStretchCards.filter((c) => !c.isPro || c.matchScore >= 25).length ? nonStretchCards : nonStretchDiscover;
  const picksWithoutHero = picksBase.filter((c) => c.id !== heroChallenge?.id);
  const picksForYou = (picksWithoutHero.length >= 3 ? picksWithoutHero : picksBase).slice(0, 4);
  const forBeginners = nonStretchDiscover.filter((c) => c.levelNum === 1 && !/no jumping/i.test(c.name)).slice(0, 4);
  const fastWorkouts = (nonStretchCards.filter((c) => c.minutes <= 16).length ? nonStretchCards.filter((c) => c.minutes <= 16) : nonStretchDiscover.filter((c) => c.minutes <= 16)).slice(0, 4);
  const stretchPlans = discoverCards.filter((c) => isStretchPlanObj(c)).slice(0, 6);

  // Order Body Focus tabs starting with the user's chosen focusAreas (never static order for everyone!)
  const canonicalTabs = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'];
  const userTabs = [];
  for (const fa of spec.focusAreas || []) {
    const match = canonicalTabs.find((t) => norm(t) === norm(fa) || norm(fa).includes(norm(t)));
    if (match && !userTabs.includes(match)) userTabs.push(match);
  }
  const candidateTabs = [...userTabs, ...canonicalTabs.filter((t) => !userTabs.includes(t))];

  const matchTabPlan = (c, tab) => {
    const cat = norm(c.category || '');
    const title = norm(`${c.name || ''} ${c.code || ''}`);
    if (isInternalVariantPlan(c)) return false;

    // Strict isolation: stretching / pain-relief / warm-up ONLY belongs in Stretch tab!
    const isStretchPlan = isStretchPlanObj(c);
    if (isStretchPlan) return tab === 'Stretch';
    if (tab === 'Stretch') return false;

    if (tab === 'Arm') {
      return cat === 'arms' || cat === 'arm' || /\barm\b|\barms\b|bicep|tricep|forearm/.test(title);
    }
    if (tab === 'Chest') {
      return cat === 'chest' || /\bchest\b|\bpec\b|man boobs/.test(title);
    }
    if (tab === 'Abs') {
      return cat === 'abs' || /\babs\b|\bcore\b|belly|plank|six[- ]?pack|abdominal/.test(title);
    }
    if (tab === 'Leg') {
      return cat === 'legs' || cat === 'leg' || cat === 'lower' || /\bleg\b|\blegs\b|lower body|thigh|glute|calf|\bbutt\b/.test(title);
    }
    if (tab === 'Full Body') {
      // Never mix single-muscle Arms, Chest, Abs, Leg, Shoulder or stamina_core_pelvic into Full Body
      if (cat === 'arms' || cat === 'arm' || cat === 'chest' || cat === 'abs' || cat === 'legs' || cat === 'leg' || cat === 'shoulder') {
        return false;
      }
      if (/stamina_core_pelvic|last longer/.test(title)) return false;
      if (/full[\s_-]?body|total[\s_-]?body|7[\s_-]?min|7 minute 4 moves/.test(title)) return true;
      if (cat === 'full_body' && !/\bupper body\b/.test(title)) return true;
      if (cat === 'hiit' && /burn|fat|calorie|7[\s_-]?min|stay in shape/.test(title)) return true;
      return false;
    }
    return title.includes(norm(tab));
  };

  const dedupeSeries = (list = []) => {
    const out = [];
    const seenSeries = new Set();
    for (const item of list) {
      const seriesKey = norm(item.name || '').replace(/\s*-\s*day\s*\d+$/i, '').trim();
      if (/\s*-\s*day\s*\d+$/i.test(item.name || '')) {
        if (seenSeries.has(seriesKey)) continue;
        seenSeries.add(seriesKey);
      }
      out.push(item);
    }
    return out;
  };

  // Safe pool across levels/durations (still NEVER bypassing pain safety, equipment, off-goal or PRO gate)
  const tabSafePool = scored
    .filter((s) => (isPro || !s.plan.is_pro) && !s.hardBlocked && s.reason !== 'internal_variant' && !String(s.reason || '').startsWith('off_goal_') && s.reason !== 'requires_equipment')
    .sort((a, b) => b.score - a.score)
    .map((m) => formatPlanCard({
      ...m.plan,
      _matchReason: `Matched for ${spec.focusAreas.slice(0, 2).join(', ')}`,
      _matchScore: m.score,
    }));

  const bodyFocusWorkouts = {};
  for (const tab of candidateTabs) {
    let hit = dedupeSeries(cards.filter((c) => matchTabPlan(c, tab)));
    if (hit.length < 2) {
      const existingIds = new Set(hit.map((h) => h.id));
      const extra = dedupeSeries(tabSafePool.filter((c) => !existingIds.has(c.id) && matchTabPlan(c, tab)));
      hit = [...hit, ...extra];
    }
    if (tab === 'Full Body' && hit.length < 2) {
      const existingIds = new Set(hit.map((h) => h.id));
      const upperRep = dedupeSeries(tabSafePool.filter((c) => !existingIds.has(c.id) && norm(c.category) === 'full_body' && !/last longer/.test(norm(c.name)))).slice(0, 1);
      hit = [...hit, ...upperRep];
    }
    bodyFocusWorkouts[tab] = hit.slice(0, 6);
  }
  const orderedTabs = candidateTabs.filter((t) => (bodyFocusWorkouts[t] || []).length > 0);
  const safeTabs = orderedTabs.length ? orderedTabs : candidateTabs;

  const popularGoals = cards
    .filter((c) => /fat|muscle|abs|arm|chest|leg|fit|hiit|posture|stretch/i.test(c.name))
    .slice(0, 6);

  // Safe & goal-aligned individual exercises for "Just For You"
  const safeExercises = (exRows || []).filter((ex) => {
    const label = `${ex.name || ''} ${ex.slug || ''}`;
    for (const pk of spec.painKeys || []) {
      const rx = JOINT_AVOID[pk];
      if (rx && rx.test(label)) return false;
    }
    if (spec.lowImpactOnly && /jump|burpee|hop|high knee/i.test(label)) return false;
    return Number(ex.level || 1) <= Math.min(3, (spec.maxLevelNum || 2) + 1);
  }).map((ex) => {
    const text = norm(`${ex.name || ''} ${ex.primary_muscle || ''}`);
    let exScore = 10;
    for (const fa of spec.focusAreas || []) {
      if (norm(fa) === 'arm' && /arm|tricep|bicep|push|dip/.test(text)) exScore += 15;
      else if (norm(fa) === 'chest' && /chest|push|dip/.test(text)) exScore += 15;
      else if (norm(fa) === 'abs' && /abs|crunch|plank|core/.test(text)) exScore += 15;
      else if (norm(fa) === 'leg' && /leg|squat|bridge|calf|lunge/.test(text)) exScore += 15;
    }
    if (spec.goal === 'build_muscle' && /push|dip|plank|squat|bridge|tricep/.test(text)) exScore += 10;
    if (spec.goal === 'lose_weight' && /jack|plank|mountain|crunch|step|bridge/.test(text)) exScore += 10;
    return { ...ex, _score: exScore };
  }).sort((a, b) => b._score - a._score);

  return {
    proActive: isPro,
    proLockedCount,
    hasHealthIntake,
    filterProfile: spec,
    filteredPlans: discoverCards,
    sections: {
      heroChallenge,
      challenges: challenges.length ? challenges : nonStretchDiscover.slice(0, 3),
      picksForYou: picksForYou.length ? picksForYou : nonStretchDiscover.slice(0, 4),
      forBeginners: forBeginners.length ? forBeginners : nonStretchDiscover.slice(0, 4),
      fastWorkouts: fastWorkouts.length ? fastWorkouts : nonStretchDiscover.slice(0, 4),
      stretchPlans,
      popularGoals: popularGoals.length ? popularGoals : nonStretchDiscover.slice(0, 4),
      bodyFocusTabs: safeTabs,
      bodyFocusWorkouts,
      justForYouExercises: safeExercises.slice(0, 12),
    },
  };
}

/**
 * Research-grounded Walking Physiology & Body Composition Analyzer
 * (Compendium of Physical Activities METs + LISS Zone-2 Fat Oxidation + Gym Recovery Science + Groq AI).
 */
async function analyzeWalkPhysiology(walk = {}, snap = {}) {
  const durationSec = Math.max(1, Math.round(Number(walk.durationSec || 0)));
  const distanceMeters = Math.max(0, Math.round(Number(walk.distanceMeters || 0)));
  const steps = Math.max(0, Math.round(Number(walk.steps || 0)));
  const weightKg = Math.max(35, Number(walk.weightKg || snap.weightKg || 68));
  const hours = durationSec / 3600;
  const km = distanceMeters / 1000;
  const avgSpeedKmh = walk.avgSpeedKmh !== undefined
    ? Number(walk.avgSpeedKmh)
    : (hours > 0 ? Math.round((km / hours) * 10) / 10 : 0);

  let met = 3.5;
  let paceTier = 'Moderate Walk';
  if (avgSpeedKmh < 3.5) { met = 2.8; paceTier = 'Light Stroll'; }
  else if (avgSpeedKmh < 4.8) { met = 3.5; paceTier = 'Steady Walk'; }
  else if (avgSpeedKmh <= 6.0) { met = 4.3; paceTier = 'Brisk LISS (Compendium Optimal)'; }
  else { met = 5.0; paceTier = 'Fast Power Walk'; }

  const totalCalories = Math.max(1, Math.round(met * weightKg * hours));
  const activeCalories = Math.max(0, Math.round(Math.max(0, met - 1) * weightKg * hours));
  const fatOxidationPct = avgSpeedKmh >= 5.6 ? 55 : 64;
  const fatBurnGrams = Math.round(((totalCalories * (fatOxidationPct / 100)) / 9) * 10) / 10;
  const mins = Math.round((durationSec / 60) * 10) / 10;
  const cardioBoostPct = Math.min(100, Math.round((mins / 30) * 65 + (avgSpeedKmh >= 4.5 ? 20 : 10)));

  const goal = normalizeGoal(snap.goal);
  const userName = snap.userName || 'Athlete';
  const breakfast = snap.eatingSchedule?.breakfastTime || '08:00';
  const bedtime = snap.bedtimeTime || '23:00';

  const fallbackResult = {
    source: 'physiology_engine',
    metrics: {
      durationSec,
      minutes: mins,
      distanceMeters,
      distanceKm: Math.round(km * 100) / 100,
      steps,
      avgSpeedKmh,
      met,
      paceTier,
      totalCalories,
      activeCalories,
      fatOxidationPct,
      fatBurnGrams,
      cardioBoostPct,
      weightKg,
    },
    headline: `${paceTier} Complete · ${totalCalories} kcal (${fatBurnGrams}g Fat)`,
    caloriesSummary: `At ${weightKg} kg bodyweight & ${avgSpeedKmh} km/h (${met} MET), you burned ${totalCalories} total kcal (${activeCalories} active kcal) in ${mins} mins—~${fatOxidationPct}% sourced from fatty acids (~${fatBurnGrams}g fat).`,
    gymPhysiqueGain: goal === 'build_muscle'
      ? `Ideal gym-boy LISS zone: boosts capillary blood flow & clears leg lactate for muscle recovery without spiking cortisol or triggering high-intensity AMPK interference against your hypertrophy gains.`
      : `Steady oxidative Zone 1-2 fat burn spares muscle glycogen while increasing daily calorie expenditure and improving vascular conditioning cleanly.`,
    improvementSummary: `Cardio & Recovery Index: +${cardioBoostPct}% daily LISS credit (${steps.toLocaleString()} steps, ${km.toFixed(2)} km). Consistent 4-6 days/week builds lean definition.`,
    improvementSuggestion: mins < 20
      ? `Next target: extend toward 25-30 mins at 4.8-5.6 km/h (4.3 MET brisk pace) after leaving home to double daily fat-loss yield while staying muscle-safe.`
      : `Strong ${mins}-min session! Maintain this brisk 4.3 MET pace and hydrate before your ${breakfast} breakfast.`,
    postWalkNutrition: `Drink 300-400ml water now and pair a balanced protein-rich meal around ${breakfast} (finishing evening food well before ${bedtime} sleep).`,
    voiceSummary: `Great walk ${userName}! You walked ${(km).toFixed(2)} kilometers in ${Math.max(1, Math.round(mins))} minutes, burning ${totalCalories} calories and ${fatBurnGrams} grams of fat cleanly for your ${goal === 'build_muscle' ? 'muscle recovery' : 'fat burn'}.`,
  };

  const sysPrompt = `You are a sports physiologist and strength coach summarizing a user's completed GPS morning walk using Compendium MET & LISS fat oxidation science.
Return ONLY valid JSON:
{
  "headline": "Short 5-8 word celebratory headline",
  "caloriesSummary": "1-2 sentences citing their exact calories, fat grams & MET rate",
  "gymPhysiqueGain": "2 sentences explaining LISS active recovery, capillary blood flow, low cortisol & zero muscle interference for gym workouts/physique",
  "improvementSummary": "1 sentence summarizing cardio/conditioning improvement",
  "improvementSuggestion": "1 concrete pace/duration target for tomorrow's walk",
  "postWalkNutrition": "1 practical meal/hydration tip tied to their eating time & bedtime"
}`;

  const usrPrompt = `User: ${userName} (Goal: ${goal}, Weight: ${weightKg} kg)
Walk Stats: Distance=${km.toFixed(2)} km, Duration=${mins} min, Speed=${avgSpeedKmh} km/h (${met} MET - ${paceTier}), Steps=${steps}
Calculated Output: Total=${totalCalories} kcal, Active=${activeCalories} kcal, LISS Fat Oxidation=~${fatOxidationPct}% (${fatBurnGrams}g fat)
Lifestyle: Breakfast=${breakfast}, Bedtime=${bedtime}, Health/Pains=${(snap.concerns || []).join(', ') || 'None'}`;

  const ai = await groqJsonRequest(sysPrompt, usrPrompt, { temperature: 0.4, maxTokens: 650 });
  if (ai.ok && ai.data) {
    return {
      ...fallbackResult,
      source: 'groq',
      headline: String(ai.data.headline || fallbackResult.headline).trim(),
      caloriesSummary: String(ai.data.caloriesSummary || fallbackResult.caloriesSummary).trim(),
      gymPhysiqueGain: String(ai.data.gymPhysiqueGain || fallbackResult.gymPhysiqueGain).trim(),
      improvementSummary: String(ai.data.improvementSummary || fallbackResult.improvementSummary).trim(),
      improvementSuggestion: String(ai.data.improvementSuggestion || fallbackResult.improvementSuggestion).trim(),
      postWalkNutrition: String(ai.data.postWalkNutrition || fallbackResult.postWalkNutrition).trim(),
    };
  }
  return fallbackResult;
}

/**
 * Pre-Walk AI & Compendium MET Planning before GPS tracking starts.
 */
async function buildPreWalkPlan(input = {}, snap = {}) {
  const targetDistanceMeters = Math.max(200, Math.round(Number(input.targetDistanceMeters || 2000)));
  const km = targetDistanceMeters / 1000;
  const walkMode = String(input.walkMode || 'brisk_liss');
  const feeling = String(input.feeling || 'fresh');
  const pains = Array.isArray(input.pains) ? input.pains : [];
  const weightKg = Math.max(35, Number(input.weightKg || snap.weightKg || 68));
  const goal = normalizeGoal(snap.goal);
  const userName = snap.userName || 'Athlete';
  const lang = input.lang === 'te' || snap.language === 'te' ? 'te' : 'en';

  const targetSpeedKmh = walkMode === 'light_stroll' || pains.length > 0 || feeling === 'sore'
    ? 3.8
    : walkMode === 'gym_recovery'
      ? 4.6
      : 5.2;
  const met = targetSpeedKmh >= 4.8 ? 4.3 : targetSpeedKmh >= 3.8 ? 3.5 : 2.8;
  const estHours = km / targetSpeedKmh;
  const estMinutes = Math.max(3, Math.round(estHours * 60));
  const expectedCalories = Math.max(8, Math.round(met * weightKg * estHours));
  const fatPct = targetSpeedKmh >= 5.5 ? 55 : 64;
  const expectedFatGrams = Math.round(((expectedCalories * (fatPct / 100)) / 9) * 10) / 10;

  const fallback = {
    source: 'physiology_engine',
    targetDistanceMeters,
    targetDistanceKm: Math.round(km * 100) / 100,
    estMinutes,
    targetSpeedKmh,
    met,
    expectedCalories,
    expectedFatGrams,
    headline: lang === 'te'
      ? `${km.toFixed(1)} కి.మీ లక్ష్యం · సుమారు ${expectedCalories} kcal బర్న్`
      : `${km.toFixed(1)} km Plan · ~${expectedCalories} kcal & ${expectedFatGrams}g Fat Target`,
    coachTip: lang === 'te'
      ? `${userName}, ${targetSpeedKmh} km/h వేగంతో ${estMinutes} నిమిషాలు నడిస్తే మీ కండరాలకు ఇబ్బంది లేకుండా కొవ్వు తగ్గుతుంది.`
      : `Walk steady at ${targetSpeedKmh} km/h (~${estMinutes} mins) to oxidize ~${expectedFatGrams}g fat with ${goal === 'build_muscle' ? 'zero muscle loss interference' : 'steady heart rate fat burn'}.`,
    postureNote: pains.length
      ? `Protect ${pains.join(', ')}: use shorter strides & cushioned shoes.`
      : 'Keep chest tall, relax shoulders, and land lightly mid-foot.',
  };

  const sysPrompt = `You are a fitness walking coach giving a concise 2-field pre-walk briefing BEFORE GPS tracking begins.
Return ONLY valid JSON:
{
  "headline": "Short 5-8 word goal headline",
  "coachTip": "1 concise encouraging sentence explaining how this ${km.toFixed(1)} km walk benefits their ${goal} goal"
}`;
  const usrPrompt = `User: ${userName}, Weight: ${weightKg}kg, Goal: ${goal}, Planned Distance: ${km.toFixed(1)} km, Walk Mode: ${walkMode}, Feeling: ${feeling}, Pains: ${pains.join(', ') || 'None'}, Language: ${lang === 'te' ? 'Natural Telugu script' : 'English'}`;

  const ai = await groqJsonRequest(sysPrompt, usrPrompt, { temperature: 0.4, maxTokens: 250 });
  if (ai.ok && ai.data) {
    return {
      ...fallback,
      source: 'groq',
      headline: String(ai.data.headline || fallback.headline).trim(),
      coachTip: String(ai.data.coachTip || fallback.coachTip).trim(),
    };
  }
  return fallback;
}

module.exports = {
  normalizeGoal,
  canonicalPainList,
  generateDynamicIntakeQuestions,
  deriveUserFilterProfile,
  buildEffectiveFilterSpec,
  loadUserFilterSpecForUserId,
  buildPersonalizedCatalog,
  scorePlanForUser,
  buildPreWalkPlan,
  analyzeWalkPhysiology,
};
