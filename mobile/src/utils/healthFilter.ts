import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  type BmiProfile, type DailyPerfEntry, type PerformanceSummary,
  localDateString, normalizePainList,
} from './bmiPlan';

const WATER_KEY = '@homeworkout/water_v1';
const MUSCLE_LOG_KEY = '@homeworkout/muscle_log_v1';

export const PAIN_CONFLICT_RX: Record<string, RegExp> = {
  Knee: /jump|lunge|burpee|hop|skipping|high stepping|hiit|plie|squat|wall sit|knee push/i,
  'Lower back': /sit-up|v-up|windshield|hyperextension|twist|russian/i,
  Shoulder: /push-up|push up|plank|dip|burpee|mountain climber|arm circle|arm raise|pike|handstand|chest|upper body/i,
  Hip: /lunge|burpee|jump|hop|mountain climber|high stepping|butterfly|scissor|flutter|leg raise|split/i,
  Ankle: /jump|hop|skipping|calf hop|burpee|hiit|running/i,
  Wrist: /push-up|push up|plank|mountain climber|burpee|inchworm|dip/i,
};

export interface HealthExerciseItem {
  name: string;
  action_id: number;
  muscle: 'Legs' | 'Core' | 'Upper' | 'Stretch' | 'Full Body';
}

const SAFE_EXERCISE_LIBRARY: HealthExerciseItem[] = [
  { name: 'BUTT BRIDGE', action_id: 48, muscle: 'Legs' },
  { name: 'WALL SIT', action_id: 36, muscle: 'Legs' },
  { name: 'SQUATS', action_id: 21, muscle: 'Legs' },
  { name: 'LUNGES', action_id: 24, muscle: 'Legs' },
  { name: 'WALL PUSH-UPS', action_id: 17, muscle: 'Upper' },
  { name: 'PUSH-UPS', action_id: 20, muscle: 'Upper' },
  { name: 'TRICEPS DIPS', action_id: 18, muscle: 'Upper' },
  { name: 'ARM CIRCLES', action_id: 61, muscle: 'Upper' },
  { name: 'ABDOMINAL CRUNCHES', action_id: 0, muscle: 'Core' },
  { name: 'PLANK', action_id: 3, muscle: 'Core' },
  { name: 'HEEL TOUCH', action_id: 127, muscle: 'Core' },
  { name: 'JUMPING JACKS', action_id: 15, muscle: 'Full Body' },
  { name: 'CAT COW POSE', action_id: 141, muscle: 'Stretch' },
  { name: 'CHILD\'S POSE', action_id: 144, muscle: 'Stretch' },
  { name: 'COBRA STRETCH', action_id: 198, muscle: 'Stretch' },
  { name: 'CALF STRETCH LEFT', action_id: 201, muscle: 'Stretch' },
  { name: 'SHOULDER STRETCH', action_id: 155, muscle: 'Stretch' },
  { name: 'CHEST STRETCH', action_id: 143, muscle: 'Stretch' },
  { name: 'LEFT QUAD STRETCH WITH WALL', action_id: 218, muscle: 'Stretch' },
];

export function isExerciseSafeForHealth(
  nameOrDesc: string,
  concerns?: string[] | null,
  bmiCategory?: BmiProfile['category'],
  healthConditions?: string[] | null,
): boolean {
  const pains = normalizePainList(concerns);
  const conds = (healthConditions || []).filter((c) => !!c && !/^(healthy|none)/i.test(c.trim()));
  const raw = String(nameOrDesc || '');
  const explicitlyLowImpact = /\bno[\s-]+(?:jumping|jump)\b|\blow[\s-]+impact\b/i.test(raw);
  const text = raw
    .replace(/\bno[\s-]+(?:jumping|jump|push[- ]?ups?|crunch(?:es)?|equipment)\b/gi, ' ')
    .replace(/\blow[\s-]+impact\b/gi, ' ')
    .trim();
  if (!text) return true;
  if (bmiCategory === 'Obese' && (/jump|burpee|hop|running/i.test(text) || (!explicitlyLowImpact && /hiit|tabata/i.test(text)))) {
    return false;
  }
  if (conds.some((c) => /bp|heart|asthma|breath|fatigue|diabet/i.test(c))) {
    if (/burpee|tabata|explosive|sprinting|brutal ladder|\badvanced\b/i.test(text)) return false;
    if (!explicitlyLowImpact && /\bhiit\b|jump|hop|high knee/i.test(text)) return false;
  }
  for (const p of pains) {
    const rx = PAIN_CONFLICT_RX[p];
    if (rx && rx.test(text)) return false;
  }
  return true;
}

export function getHealthSafeHomeExercises(opts: {
  focusAreas?: string[];
  concerns?: string[] | null;
  bmiCategory?: BmiProfile['category'];
  practicedNames?: string[];
  limit?: number;
}): HealthExerciseItem[] {
  const pains = normalizePainList(opts.concerns);
  const focus = opts.focusAreas?.length ? opts.focusAreas : ['Full Body'];
  const practicedSet = new Set((opts.practicedNames || []).map((n) => n.toUpperCase().trim()));

  const focusRx = focus.includes('Full Body')
    ? null
    : new RegExp(
        focus
          .map((f) => f === 'Abs' ? 'Core' : f === 'Arm' || f === 'Chest' ? 'Upper' : f === 'Leg' ? 'Legs' : f)
          .join('|'),
        'i'
      );

  const safe = SAFE_EXERCISE_LIBRARY.filter((ex) => isExerciseSafeForHealth(ex.name, pains, opts.bmiCategory));
  const pool = safe.length ? safe : SAFE_EXERCISE_LIBRARY.filter((ex) => ex.muscle === 'Stretch');

  const scored = [...pool].sort((a, b) => {
    const aFocus = focusRx && focusRx.test(a.muscle) ? 2 : 0;
    const bFocus = focusRx && focusRx.test(b.muscle) ? 2 : 0;
    const aNew = practicedSet.size > 0 && !practicedSet.has(a.name.toUpperCase()) ? 1 : 0;
    const bNew = practicedSet.size > 0 && !practicedSet.has(b.name.toUpperCase()) ? 1 : 0;
    return (bFocus + bNew) - (aFocus + aNew);
  });

  return scored.slice(0, opts.limit || 6);
}

export function filterWorkoutsForHealth<T extends Record<string, any>>(
  items: T[],
  opts: {
    concerns?: string[] | null;
    bmiCategory?: BmiProfile['category'];
    focusAreas?: string[];
    level?: string;
    goal?: string;
    maxCount?: number;
  },
): T[] {
  const pains = normalizePainList(opts.concerns);
  const focus = opts.focusAreas?.length ? opts.focusAreas : [];
  const safeOnly = items.filter((w) => {
    const titleOnly = `${w.name || w.title || ''} ${w.meta || ''} ${w.category || ''}`;
    if (!isExerciseSafeForHealth(titleOnly, pains, opts.bmiCategory)) return false;
    if (opts.bmiCategory === 'Obese' && Number(w.level) >= 3) return false;
    return true;
  });

  const pool = safeOnly.length ? safeOnly : items.filter((w) =>
    /stretch|warm|cool|relief|mobility/i.test(`${w.name || w.title || ''} ${w.category || ''}`)
  );
  const effective = pool;

  const focusRx = focus.length && !focus.includes('Full Body')
    ? new RegExp(focus.join('|'), 'i')
    : null;
  const userLvl = opts.level === 'advanced' ? 3 : opts.level === 'intermediate' ? 2 : 1;

  const sorted = [...effective].sort((a, b) => {
    const aText = `${a.name || a.title || ''} ${a.category || ''}`;
    const bText = `${b.name || b.title || ''} ${b.category || ''}`;
    const aIsStretch = /stretch|warm|cool|relief|mobility/i.test(aText);
    const bIsStretch = /stretch|warm|cool|relief|mobility/i.test(bText);
    const aFocus = focusRx && focusRx.test(aText) && (!aIsStretch || /stretch/i.test(focus.join(' '))) ? 3 : 0;
    const bFocus = focusRx && focusRx.test(bText) && (!bIsStretch || /stretch/i.test(focus.join(' '))) ? 3 : 0;
    const aStretch = (pains.length || opts.bmiCategory === 'Obese') && /stretch|mobility|core|bridge/i.test(aText) ? 2 : 0;
    const bStretch = (pains.length || opts.bmiCategory === 'Obese') && /stretch|mobility|core|bridge/i.test(bText) ? 2 : 0;
    const aLvl = Number(a.level) === userLvl ? 1 : 0;
    const bLvl = Number(b.level) === userLvl ? 1 : 0;
    return (bFocus + bStretch + bLvl) - (aFocus + aStretch + aLvl);
  });

  return opts.maxCount ? sorted.slice(0, opts.maxCount) : sorted;
}

export function findConflictingExercises(items: any[], concerns?: string[] | null, bmiCategory?: BmiProfile['category']) {
  return (items || []).filter((ex) => !isExerciseSafeForHealth(String(ex?.name || ''), concerns, bmiCategory));
}

export function replaceConflictingExercises(
  items: any[],
  concerns?: string[] | null,
  bmiCategory?: BmiProfile['category'],
) {
  const safeChoices = SAFE_EXERCISE_LIBRARY.filter((x) => isExerciseSafeForHealth(x.name, concerns, bmiCategory));
  let repIdx = 0;
  return (items || []).map((ex, i) => {
    if (isExerciseSafeForHealth(String(ex?.name || ''), concerns, bmiCategory)) return ex;
    const sub = safeChoices[repIdx % Math.max(1, safeChoices.length)] || SAFE_EXERCISE_LIBRARY[12];
    repIdx++;
    return {
      ...ex,
      action_id: sub.action_id,
      exercise_id: null,
      name: sub.name,
      lottie_path: null,
      audio_url: null,
      sequence: ex.sequence || i + 1,
    };
  });
}

export function buildPersonalizedHomeMotivation(opts: {
  baseQuote?: string;
  perf: PerformanceSummary;
  bmiProfile: BmiProfile;
  concerns?: string[] | null;
  todaySessions?: number;
  todayCalories?: number;
}) {
  const pains = normalizePainList(opts.concerns);
  const { perf, bmiProfile } = opts;

  if (perf.activeDays >= 7 || perf.streakDays >= 7) {
    return {
      headline: '7-DAY MILESTONE UNLOCKED',
      message: `Amazing discipline! You completed ${perf.activeDays} active days (${perf.sessions7d} sessions, ${perf.completionPct}% completion). Based on your exercises, your Week 2 Step-Up Plan is now recommended on Home.`,
      quote: opts.baseQuote || 'Discipline turns daily effort into lasting transformation.',
    };
  }
  if (Number(opts.todaySessions || 0) > 0) {
    return {
      headline: `DAY ${perf.dayNumber} PROGRESS LOGGED`,
      message: `You finished ${opts.todaySessions} workout(s) (${Math.round(Number(opts.todayCalories || 0))} kcal) today! Keep protecting your ${pains.length ? pains.join(', ').toLowerCase() : 'energy'} and stay hydrated for tomorrow's boost.`,
      quote: opts.baseQuote || 'Every completed session compounds your strength day by day.',
    };
  }
  return {
    headline: `DAY ${perf.dayNumber} · ${bmiProfile.category.toUpperCase()} COACH`,
    message: pains.length
      ? `Your Home feed is health-filtered for ${pains.join(' & ').toLowerCase()} comfort at BMI ${bmiProfile.bmi || '--'}. Even 7 gentle minutes today moves your streak forward!`
      : `Your Day ${perf.dayNumber} ${bmiProfile.focusHint.toLowerCase()} pick is ready. Finish today's session to unlock your next AI progression!`,
    quote: opts.baseQuote || 'The body achieves what the mind believes.',
  };
}

export async function loadTodayHydration(weightKg = 70): Promise<{ date: string; glasses: number; ml: number; targetMl: number }> {
  const today = localDateString();
  const targetMl = Math.max(1800, Math.min(4000, Math.round(Number(weightKg || 70) * 35)));
  try {
    const raw = await AsyncStorage.getItem(WATER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.date === today) {
        return {
          date: today,
          glasses: Math.max(0, Number(parsed.glasses || 0)),
          ml: Math.max(0, Number(parsed.ml || 0)),
          targetMl,
        };
      }
    }
  } catch { /* ignore */ }
  return { date: today, glasses: 0, ml: 0, targetMl };
}

export async function addHydrationGlass(deltaGlasses = 1, weightKg = 70) {
  const cur = await loadTodayHydration(weightKg);
  const nextGlasses = Math.max(0, Math.min(20, cur.glasses + deltaGlasses));
  const next = { date: cur.date, glasses: nextGlasses, ml: nextGlasses * 250, targetMl: cur.targetMl };
  try {
    await AsyncStorage.setItem(WATER_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}

export type MuscleBucket = 'Legs' | 'Core' | 'Upper' | 'Stretch' | 'Full Body';

export async function recordCompletedMuscles(exerciseNames: string[]) {
  const today = localDateString();
  try {
    const raw = await AsyncStorage.getItem(MUSCLE_LOG_KEY);
    const list: Array<{ date: string; counts: Record<MuscleBucket, number> }> = raw ? JSON.parse(raw) : [];
    const curCounts: Record<MuscleBucket, number> = { Legs: 0, Core: 0, Upper: 0, Stretch: 0, 'Full Body': 0 };
    for (const name of exerciseNames) {
      const n = String(name || '').toLowerCase();
      if (/stretch|pose|cobra|cat cow|child|calf|quad/.test(n)) curCounts.Stretch++;
      else if (/squat|lunge|bridge|wall sit|leg/.test(n)) curCounts.Legs++;
      else if (/crunch|plank|twist|abs|heel|bicycle/.test(n)) curCounts.Core++;
      else if (/push|dip|arm|shoulder|chest|tricep/.test(n)) curCounts.Upper++;
      else curCounts['Full Body']++;
    }
    const existing = list.find((d) => d.date === today);
    if (existing) {
      (Object.keys(curCounts) as MuscleBucket[]).forEach((k) => {
        existing.counts[k] = (existing.counts[k] || 0) + curCounts[k];
      });
    } else {
      list.push({ date: today, counts: curCounts });
    }
    await AsyncStorage.setItem(MUSCLE_LOG_KEY, JSON.stringify(list.slice(-14)));
  } catch { /* non-fatal */ }
}

export async function load7DayMuscleBalance(): Promise<Array<{ label: MuscleBucket; count: number }>> {
  const totals: Record<MuscleBucket, number> = { Legs: 0, Core: 0, Upper: 0, Stretch: 0, 'Full Body': 0 };
  try {
    const raw = await AsyncStorage.getItem(MUSCLE_LOG_KEY);
    const list: Array<{ date: string; counts: Record<MuscleBucket, number> }> = raw ? JSON.parse(raw) : [];
    const cutoff = localDateString(new Date(Date.now() - 6 * 86400000));
    for (const row of list) {
      if (row.date >= cutoff) {
        (Object.keys(totals) as MuscleBucket[]).forEach((k) => {
          totals[k] += Number(row.counts?.[k] || 0);
        });
      }
    }
  } catch { /* ignore */ }
  return (Object.keys(totals) as MuscleBucket[]).map((label) => ({ label, count: totals[label] }));
}

export function buildSevenDayMilestonePlan(opts: {
  perf: PerformanceSummary;
  bmiProfile: BmiProfile;
  concerns?: string[] | null;
  practicedNames?: string[];
  level?: string;
}) {
  const safeExercises = getHealthSafeHomeExercises({
    focusAreas: ['Full Body'],
    concerns: opts.concerns,
    bmiCategory: opts.bmiProfile.category,
    practicedNames: opts.practicedNames,
    limit: 6,
  });
  return {
    title: opts.perf.activeDays >= 7
      ? 'WEEK 2 LEVEL-UP · HEALTH MATCHED'
      : `DAY ${opts.perf.dayNumber} ADAPTIVE CIRCUIT`,
    subtitle: opts.perf.activeDays >= 7
      ? `7 Days Complete · Next-step exercises built from your progress (${opts.perf.targetTimeSec}s/move)`
      : `Tailored for BMI ${opts.bmiProfile.bmi || '--'} (${opts.bmiProfile.category})`,
    exercises: safeExercises,
  };
}
