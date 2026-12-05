import type { OnboardingAnswers } from './answers';
import {
  computeBmiProfile, buildVoiceCoachScript, buildDailyReminderNotification,
  computeLocalPerformanceProgression, normalizePainList, type AiCoachSlot,
  type DailyPerfEntry, type EffortLevel, type PainSeverity,
} from '../utils/bmiPlan';

const LEVELS: Record<string, string> = {
  beginner: 'Beginner',
  intermediate: 'Intermediate',
  advanced: 'Advanced',
};

const GOALS: Record<string, string> = {
  lose_weight: 'fat loss',
  build_muscle: 'muscle gain',
  keep_fit: 'staying fit',
};

const EXERCISE_BANK: Record<string, Array<{ name: string; action_id: number }>> = {
  'Full Body': [
    { name: 'JUMPING JACKS', action_id: 15 },
    { name: 'SQUATS', action_id: 21 },
    { name: 'PUSH-UPS', action_id: 20 },
    { name: 'PLANK', action_id: 3 },
    { name: 'BUTT BRIDGE', action_id: 48 },
    { name: 'MOUNTAIN CLIMBER', action_id: 12 },
    { name: 'LUNGES', action_id: 24 },
  ],
  Arm: [
    { name: 'ARM CIRCLES', action_id: 61 },
    { name: 'WALL PUSH-UPS', action_id: 17 },
    { name: 'TRICEPS DIPS', action_id: 18 },
    { name: 'PUSH-UPS', action_id: 20 },
    { name: 'SIDE ARM RAISE', action_id: 128 },
    { name: 'SHOULDER STRETCH', action_id: 155 },
  ],
  Chest: [
    { name: 'INCLINE PUSH-UPS', action_id: 28 },
    { name: 'PUSH-UPS', action_id: 20 },
    { name: 'WIDE ARM PUSH-UPS', action_id: 25 },
    { name: 'KNEE PUSH-UPS', action_id: 34 },
    { name: 'WALL PUSH-UPS', action_id: 17 },
    { name: 'CHEST STRETCH', action_id: 143 },
  ],
  Abs: [
    { name: 'ABDOMINAL CRUNCHES', action_id: 0 },
    { name: 'PLANK', action_id: 3 },
    { name: 'RUSSIAN TWIST', action_id: 7 },
    { name: 'BICYCLE CRUNCHES', action_id: 8 },
    { name: 'HEEL TOUCH', action_id: 127 },
    { name: 'COBRA STRETCH', action_id: 198 },
  ],
  Leg: [
    { name: 'SQUATS', action_id: 21 },
    { name: 'WALL SIT', action_id: 36 },
    { name: 'BUTT BRIDGE', action_id: 48 },
    { name: 'LUNGES', action_id: 24 },
    { name: 'SIDE LUNGES', action_id: 22 },
    { name: 'CALF STRETCH LEFT', action_id: 201 },
  ],
  Stretch: [
    { name: 'CAT COW POSE', action_id: 141 },
    { name: 'CHILD\'S POSE', action_id: 144 },
    { name: 'COBRA STRETCH', action_id: 198 },
    { name: 'SHOULDER STRETCH', action_id: 155 },
    { name: 'CHEST STRETCH', action_id: 143 },
    { name: 'LYING BUTTERFLY STRETCH', action_id: 222 },
  ],
};

const PAIN_AVOID_RX: Record<string, RegExp> = {
  Knee: /jump|lunge|burpee|hop/i,
  'Lower back': /crunch|twist|v-up|sit-up/i,
  Shoulder: /push-up|push up|plank|dip|burpee|mountain climber|arm circle|arm raise|pike|decline/i,
  Hip: /lunge|burpee|jump|hop|mountain climber|high stepping|butterfly|scissor|flutter|side leg|split/i,
  Ankle: /jump|hop|calf hop/i,
  Wrist: /push-up|mountain climber/i,
};

const PAIN_SAFE_ADDS: Record<string, Array<{ name: string; action_id: number }>> = {
  Knee: [{ name: 'BUTT BRIDGE', action_id: 48 }, { name: 'WALL SIT', action_id: 36 }, { name: 'LEFT QUAD STRETCH WITH WALL', action_id: 218 }],
  'Lower back': [{ name: 'CAT COW POSE', action_id: 141 }, { name: 'BUTT BRIDGE', action_id: 48 }, { name: 'CHILD\'S POSE', action_id: 144 }],
  Shoulder: [{ name: 'SQUATS', action_id: 21 }, { name: 'WALL SIT', action_id: 36 }, { name: 'BUTT BRIDGE', action_id: 48 }, { name: 'ABDOMINAL CRUNCHES', action_id: 0 }, { name: 'LUNGES', action_id: 24 }, { name: 'CALF STRETCH LEFT', action_id: 201 }],
  Hip: [{ name: 'WALL PUSH-UPS', action_id: 17 }, { name: 'ARM CIRCLES', action_id: 61 }, { name: 'TRICEPS DIPS', action_id: 18 }, { name: 'PLANK', action_id: 3 }, { name: 'SHOULDER STRETCH', action_id: 155 }, { name: 'CHEST STRETCH', action_id: 143 }],
  Ankle: [{ name: 'CALF STRETCH LEFT', action_id: 201 }, { name: 'BUTT BRIDGE', action_id: 48 }, { name: 'ABDOMINAL CRUNCHES', action_id: 0 }],
  Wrist: [{ name: 'WALL PUSH-UPS', action_id: 17 }, { name: 'SQUATS', action_id: 21 }, { name: 'BUTT BRIDGE', action_id: 48 }],
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function kg(a: OnboardingAnswers): number {
  return a.weightUnit === 'kg' ? a.weight : Math.round((a.weight / 2.20462) * 10) / 10;
}

function cm(a: OnboardingAnswers): number {
  return a.heightUnit === 'cm' ? Math.round(a.heightInches) : Math.round(a.heightInches * 2.54);
}

/**
 * Builds a complete, pain-aware, BMI-tailored & AM/PM slot-aware playable plan on device.
 * Accepts `variation` to cycle alternatives for "Show another plan".
 */
export function buildLocalPlan(
  a: OnboardingAnswers,
  opts?: {
    variation?: number;
    durationMin?: number;
    lang?: string;
    slot?: AiCoachSlot;
    completedToday?: number;
    todayCalories?: number;
    excludeExerciseNames?: string[];
    performanceInput?: { dailyLog?: DailyPerfEntry[]; effort?: EffortLevel; painSeverity?: PainSeverity; activeDays?: number; streakDays?: number; completionPct?: number };
  },
) {
  const slot: AiCoachSlot = opts?.slot || 'daily';
  const completedToday = Math.max(0, Number(opts?.completedToday || 0));
  const todayCalories = Math.max(0, Number(opts?.todayCalories || 0));
  const excludeSet = new Set((opts?.excludeExerciseNames || []).map((n) => n.toUpperCase().trim()));
  const level = a.pushupLevel || 'beginner';
  const levelLabel = LEVELS[level] || 'Beginner';
  const pains = normalizePainList(a.concerns);
  const variation = Math.max(0, Number(opts?.variation || 0));
  const areaOrder = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'];
  const baseAreas = a.focusAreas?.length ? [...a.focusAreas] : ['Full Body'];
  const areas = slot === 'bedtime'
    ? ['Stretch']
    : slot === 'midday'
      ? ['Stretch', 'Abs']
      : slot === 'evening' && completedToday > 0
        ? ['Stretch', 'Abs']
        : variation > 0 && baseAreas.length === 1
          ? [baseAreas[0], areaOrder[(areaOrder.indexOf(baseAreas[0]) + variation) % areaOrder.length]]
          : baseAreas;

  const days = a.weeklyDays || 3;
  const goalText = GOALS[a.goal || ''] || 'better fitness';
  const start = Math.max(0, DAY_NAMES.indexOf(a.firstDayOfWeek));

  const weight = kg(a);
  const height = cm(a);
  const bmiProfile = computeBmiProfile(weight, height);
  const perf = computeLocalPerformanceProgression(bmiProfile, pains, completedToday, todayCalories, opts?.performanceInput);

  const sets = perf.targetSets || (level === 'advanced' ? '4' : level === 'intermediate' ? '3' : '2');
  const reps = level === 'advanced'
    ? `${Math.max(8, 15 + perf.repBonus)}–${Math.max(12, 20 + perf.repBonus)} reps`
    : level === 'intermediate'
      ? `${Math.max(8, 10 + perf.repBonus)}–${Math.max(12, 15 + perf.repBonus)} reps`
      : `${Math.max(6, 8 + perf.repBonus)}–${Math.max(10, 12 + perf.repBonus)} reps`;
  const targetMin = opts?.durationMin
    || (slot === 'bedtime' ? 8 : slot === 'midday' ? 7 : slot === 'evening' && completedToday > 0 ? 10 : level === 'advanced' ? 22 : level === 'intermediate' ? 16 : 12);

  // Combine focus exercises + pain-safe replacements, excluding high-stress movements & already-used AM exercises.
  const avoidPatterns = pains.map((p) => PAIN_AVOID_RX[p]).filter(Boolean);
  if (bmiProfile.category === 'Obese') avoidPatterns.push(/jump|burpee/i);

  const rawPool: Array<{ name: string; action_id: number }> = [];
  for (const p of pains) rawPool.push(...(PAIN_SAFE_ADDS[p] || []));
  for (const area of areas) rawPool.push(...(EXERCISE_BANK[area] || []));
  rawPool.push(...EXERCISE_BANK['Full Body'], ...EXERCISE_BANK.Stretch);

  const unique: Array<{ name: string; action_id: number }> = [];
  for (const item of rawPool) {
    if (unique.some((x) => x.action_id === item.action_id)) continue;
    if (avoidPatterns.some((rx) => rx.test(item.name))) continue;
    if (excludeSet.has(item.name.toUpperCase())) continue;
    unique.push(item);
  }
  if (unique.length < 4) {
    for (const item of rawPool) {
      if (unique.some((x) => x.action_id === item.action_id)) continue;
      if (avoidPatterns.some((rx) => rx.test(item.name))) continue;
      unique.push(item);
    }
  }

  const desiredCount = Math.min(8, Math.max(3, Math.round(targetMin / 2.2)));
  const shift = unique.length > desiredCount ? (variation * 2) % (unique.length - desiredCount + 1) : 0;
  const picked = unique.slice(shift, shift + desiredCount);

  const slotTag = slot === 'morning'
    ? 'MORNING '
    : slot === 'midday'
      ? 'MIDDAY RESET '
      : slot === 'bedtime'
        ? 'BEDTIME RELIEF '
        : slot === 'evening'
          ? (completedToday > 0 ? 'EVENING RECOVERY ' : 'EVENING ')
          : '';
  const variantTag = variation > 0 ? ['FRESH ', 'ALTERNATIVE ', 'BALANCED '][variation % 3] : '';
  const painTag = pains.length ? ` · ${pains[0].toUpperCase()} SAFE` : '';
  const title = `${slotTag}${variantTag}${goalText} plan${painTag}`.toUpperCase();
  const minutesText = `${Math.max(5, targetMin - 3)}–${targetMin} Min`;
  const voiceSummary = buildVoiceCoachScript({
    bmiProfile,
    painAreas: pains,
    planTitle: title,
    firstExercise: picked[0]?.name,
    exerciseNames: picked.map((p) => p.name),
    exerciseCount: picked.length,
    slot,
    weightKg: weight,
    completedToday,
    todayCalories,
    performance: perf,
    lang: opts?.lang,
  });
  const notif = slot === 'morning' || slot === 'evening'
    ? buildDailyReminderNotification({
        slot,
        plan: { exercises: picked },
        bmiProfile,
        painAreas: pains,
        weightKg: weight,
        completedToday,
      })
    : { title, body: voiceSummary };

  return {
    slot,
    title,
    notificationTitle: notif.title,
    notificationBody: notif.body,
    completedToday,
    todayCalories: Math.round(todayCalories),
    subtitle: `${levelLabel} · ${areas.join(' + ')} · ${days} days/wk${bmiProfile.bmi ? ` · BMI ${bmiProfile.bmi} (${bmiProfile.category})` : ''}`,
    summary: bmiProfile.bmi
      ? `Tailored for BMI ${bmiProfile.bmi} (${bmiProfile.category}) with focus on ${bmiProfile.goalBias}${pains.length ? `, protecting ${pains.join(', ').toLowerCase()}` : ''}.`
      : `Built for ${levelLabel.toLowerCase()} level targeting ${areas.join(', ')}${pains.length ? `, protecting ${pains.join(', ').toLowerCase()}` : ''}.`,
    bmi: bmiProfile.bmi,
    bmiCategory: bmiProfile.category,
    painAreas: pains,
    safetyNote: pains.length
      ? `Low-impact plan tailored to protect your ${pains.join(', ').toLowerCase()}.`
      : 'Joint-safe bodyweight pacing.',
    painReport: pains.length
      ? `AI Pain Report (${pains.join(', ')}): Excluded high-strain exercises affecting your ${pains.join(', ').toLowerCase()}; selected ${picked.slice(0, 3).map((x) => x.name).join(', ')} for safe relief and training.`
      : `AI Report: Day ${perf.dayNumber} · ${perf.reason}`,
    performance: perf,
    voiceSummary,
    stats: [
      { label: 'Daily Time', value: minutesText },
      { label: 'Level', value: levelLabel },
      { label: 'Target area', value: areas.join(', ') },
      { label: 'BMI Focus', value: bmiProfile.bmi ? `${bmiProfile.bmi} · ${bmiProfile.category}` : 'No Equipment' },
    ],
    exercises: picked.map((ex, i) => ({
      id: 90000 + ex.action_id,
      action_id: ex.action_id,
      name: ex.name,
      time_sec: perf.targetTimeSec,
      rest_sec: perf.targetRestSec,
      sets,
      reps,
      note: pains.length
        ? `Joint-safe pacing — protect your ${pains[0].toLowerCase()}.`
        : perf.trend === 'increasing' && perf.timeBonusSec > 0
          ? `Day ${perf.dayNumber} AI progression (+${perf.timeBonusSec}s per move).`
          : 'Controlled movement with steady breathing.',
    })),
    weeklySchedule: Array.from({ length: 7 }, (_, i) => {
      const rotation = pains.length
        ? ['Low-Impact Burn', 'Core & Stability', 'Gentle Mobility', 'Upper / Core Mix', 'Active Stretch', 'Joint-Safe Circuit', 'Recovery Rest']
        : ['Full Body Burn', 'Abs & Core', 'Upper Body', 'Active Stretch', 'Leg Power', 'Cardio Circuit', 'Recovery Rest'];
      const focusItem = rotation[i % rotation.length];
      const dayStepMin = Math.min(30, targetMin + (perf.milestone7Day?.unlocked ? 4 : 0) + (i === 6 ? -5 : Math.floor(i / 2)));
      return {
        day: DAY_NAMES[(start + i) % 7],
        dayNumber: i + 1 + (perf.milestone7Day?.unlocked ? 7 : 0),
        focus: focusItem,
        minutes: Math.max(6, dayStepMin),
        isRest: i === 6,
        badge: i === 6 ? 'Active Rest' : perf.milestone7Day?.unlocked ? 'Week 2 Step-Up' : `Day ${i + 1}`,
      };
    }),
    report: {
      assessment: voiceSummary,
      strengths: [
        `Clear ${goalText} focus`,
        bmiProfile.bmi ? `BMI ${bmiProfile.bmi} (${bmiProfile.category}) calibration` : `${levelLabel} intensity match`,
        pains.length ? `Pain-safe exercises protecting ${pains.join(', ')}` : `Ready for ${days} sessions weekly`,
      ],
      focusPoints: [...areas, ...pains].filter((v, i, arr) => arr.indexOf(v) === i),
      recommendations: [
        `Train on ${DAY_NAMES[start % 7]} and keep ${days} sessions each week`,
        pains.length ? `Stop immediately if you feel sharp pain in ${pains.join(', ').toLowerCase()}` : 'Warm up before every session',
        `Rest ${bmiProfile.restSec}s between exercises and breathe steadily`,
      ],
    },
    generatedBy: 'on-device',
  };
}
