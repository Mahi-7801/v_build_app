import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';

export const AI_PLAN_STORAGE_KEY = '@homeworkout/ai_plan_v1';
export const DAILY_AI_SCHEDULE_KEY = '@homeworkout/ai_daily_schedule_v1';
export const DAILY_BRIEF_STORAGE_KEY = '@homeworkout/ai_daily_brief_v1';
export const AI_PERF_HISTORY_KEY = '@homeworkout/ai_perf_history_v1';
export const AI_EFFORT_KEY = '@homeworkout/ai_effort_v1';

export type EffortLevel = 'easy' | 'just_right' | 'hard';
export type PainSeverity = 'mild' | 'moderate';

export interface DailyPerfEntry {
  date: string;
  label?: string;
  sessions: number;
  minutes: number;
  calories: number;
  completionPct: number;
  targetTimeSec?: number;
}

export interface Milestone7DayInfo {
  unlocked: boolean;
  daysDone: number;
  targetDays: number;
  badge: string;
  motivationQuote: string;
}

export interface PerformanceSummary {
  dayNumber: number;
  activeDays: number;
  streakDays: number;
  sessions7d: number;
  completionPct: number;
  score: number;
  effort: EffortLevel;
  painSeverity?: PainSeverity;
  milestone7Day?: Milestone7DayInfo;
  trend: 'increasing' | 'steady' | 'recover';
  badge: string;
  reason: string;
  timeBonusSec: number;
  repBonus: number;
  setsBonus: number;
  restDeltaSec: number;
  targetTimeSec: number;
  targetRestSec: number;
  targetSets: string;
  dailyLog: DailyPerfEntry[];
}

export type AiCoachSlot = 'morning' | 'midday' | 'evening' | 'bedtime' | 'daily';

export interface DailyAiScheduleConfig {
  morningEnabled: boolean;
  morningTime: string; // HH:MM
  afternoonEnabled?: boolean;
  afternoonTime?: string; // HH:MM
  eveningEnabled: boolean;
  eveningTime: string; // HH:MM
  autoSpeak: boolean;
}

export const DEFAULT_DAILY_AI_SCHEDULE: DailyAiScheduleConfig = {
  morningEnabled: true,
  morningTime: '07:30',
  afternoonEnabled: false,
  afternoonTime: '14:00',
  eveningEnabled: true,
  eveningTime: '18:30',
  autoSpeak: true,
};

export function localDateString(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const PAIN_OPTIONS = [
  'No pain',
  'Knee',
  'Lower back',
  'Shoulder',
  'Hip',
  'Ankle',
  'Wrist',
] as const;

export function normalizePainList(list?: string[] | null): string[] {
  return (list || []).filter((x) => !!x && !/^(no pain|none)$/i.test(x.trim()));
}

export function togglePainSelection(current: string[], picked: string): string[] {
  if (/^no pain$/i.test(picked)) return ['No pain'];
  const base = (current || []).filter((c) => !/^(no pain|none)$/i.test(c));
  return base.includes(picked) ? base.filter((c) => c !== picked) : [...base, picked];
}

export interface BmiProfile {
  bmi: number;
  category: 'Underweight' | 'Normal' | 'Overweight' | 'Obese' | 'Balanced';
  badgeBg: string;
  badgeColor: string;
  goalBias: string;
  recommendedGoal: 'lose_weight' | 'build_muscle' | 'keep_fit';
  focusHint: string;
  timeSec: number;
  restSec: number;
}

export function computeBmiProfile(weightKg?: string | number | null, heightCm?: string | number | null): BmiProfile {
  const w = Number(weightKg || 0);
  const h = Number(heightCm || 0);
  const valid = w > 20 && w < 300 && h > 90 && h < 260;
  const bmi = valid ? Math.round((w / ((h / 100) ** 2)) * 10) / 10 : 0;

  if (bmi > 0 && bmi < 18.5) {
    return {
      bmi,
      category: 'Underweight',
      badgeBg: '#EAF0FF',
      badgeColor: '#1D4ED8',
      goalBias: 'lean strength building with controlled sets and longer recovery',
      recommendedGoal: 'build_muscle',
      focusHint: 'Upper body, core & steady strength',
      timeSec: 30,
      restSec: 20,
    };
  }
  if (bmi >= 18.5 && bmi < 25) {
    return {
      bmi,
      category: 'Normal',
      badgeBg: '#E7F8EF',
      badgeColor: '#117A45',
      goalBias: 'balanced strength, core conditioning, and athletic endurance',
      recommendedGoal: 'keep_fit',
      focusHint: 'Balanced strength & core mix',
      timeSec: 35,
      restSec: 15,
    };
  }
  if (bmi >= 25 && bmi < 30) {
    return {
      bmi,
      category: 'Overweight',
      badgeBg: '#FFF3D9',
      badgeColor: '#B45309',
      goalBias: 'steady calorie burn and sustainable full-body circuits',
      recommendedGoal: 'lose_weight',
      focusHint: 'Metabolic fat burn & steady cardio',
      timeSec: 30,
      restSec: 15,
    };
  }
  if (bmi >= 30) {
    return {
      bmi,
      category: 'Obese',
      badgeBg: '#FFE9E9',
      badgeColor: '#B91C1C',
      goalBias: 'low-impact, zero-jump fat burn and joint mobility',
      recommendedGoal: 'lose_weight',
      focusHint: 'Low-impact no-jump & joint care',
      timeSec: 25,
      restSec: 20,
    };
  }
  return {
    bmi: 0,
    category: 'Balanced',
    badgeBg: '#EEF2FF',
    badgeColor: '#004AFF',
    goalBias: 'progressive bodyweight strength and daily mobility',
    recommendedGoal: 'keep_fit',
    focusHint: 'Log height & weight for BMI precision',
    timeSec: 30,
    restSec: 15,
  };
}

export function buildVoiceCoachScript(opts: {
  bmiProfile: BmiProfile;
  painAreas?: string[];
  planTitle?: string;
  firstExercise?: string;
  exerciseNames?: string[];
  exerciseCount?: number;
  slot?: AiCoachSlot;
  weightKg?: number;
  completedToday?: number;
  todayCalories?: number;
  performance?: Partial<PerformanceSummary> | null;
  lang?: string;
}): string {
  const pains = normalizePainList(opts.painAreas);
  const slot = opts.slot || 'daily';
  const perf = opts.performance;
  const topMoves = (opts.exerciseNames || []).filter(Boolean).slice(0, 3).map((x) => x.toLowerCase());
  const firstOrList = topMoves.length
    ? topMoves.join(', ')
    : (opts.firstExercise ? opts.firstExercise.toLowerCase() : '');

  if (opts.lang === 'te') {
    const greet = slot === 'morning' ? 'శుభోదయం!' : slot === 'evening' ? 'శుభ సాయంత్రం!' : '';
    const donePart = slot === 'evening' && Number(opts.completedToday) > 0
      ? `ఈరోజు మీరు ${opts.completedToday} వర్కౌట్ పూర్తి చేసి ${Math.round(Number(opts.todayCalories || 0))} కేలరీలు బర్న్ చేశారు. రాత్రికి రికవరీ వ్యాయామాలు సిద్ధంగా ఉన్నాయి.`
      : '';
    const progPart = perf && Number(perf.dayNumber || 1) > 1 && Number(perf.timeBonusSec || 0) > 0
      ? `రోజు ${perf.dayNumber} ప్రోగ్రెషన్‌తో ప్రతి వ్యాయామం ${perf.timeBonusSec} సెకన్లు పెరిగింది.`
      : '';
    const bmiPart = opts.bmiProfile.bmi > 0
      ? `${opts.weightKg ? `మీ బరువు ${Math.round(opts.weightKg * 10) / 10} కిలోలు, ` : ''}మీ బి ఎం ఐ ${opts.bmiProfile.bmi} (${opts.bmiProfile.category}).`
      : 'మీ కోసం ప్రత్యేక AI వర్కౌట్ ప్లాన్ సిద్ధంగా ఉంది.';
    const painPart = pains.length
      ? `${pains.join(', ')} నొప్పిని దృష్టిలో ఉంచుకొని సురక్షిత వ్యాయామాలు ఎంచుకున్నాము.`
      : 'నెమ్మదిగా మరియు స్థిరమైన శ్వాసతో ప్రారంభించండి.';
    return `${greet} ${bmiPart} ${progPart} ${donePart} ${painPart} మొత్తం ${opts.exerciseCount || 6} వ్యాయామాలు${firstOrList ? `: ${firstOrList}` : ''}.`
      .replace(/\s+/g, ' ').trim();
  }

  const parts: string[] = [];
  if (slot === 'morning') {
    parts.push('Good morning!');
  } else if (slot === 'midday') {
    parts.push('Quick midday reset!');
  } else if (slot === 'bedtime') {
    parts.push('Time to unwind with soothing evening stretches before rest.');
  } else if (slot === 'evening') {
    if (Number(opts.completedToday) > 0) {
      parts.push(
        `Good evening! You finished ${opts.completedToday} session${Number(opts.completedToday) > 1 ? 's' : ''} and burned ${Math.round(Number(opts.todayCalories || 0))} calories today, so tonight shifts to recovery and core alignment.`
      );
    } else {
      parts.push('Good evening! No workout is logged yet today, so your evening AI routine is ready.');
    }
  }

  if (opts.bmiProfile.bmi > 0) {
    const wt = opts.weightKg && opts.weightKg > 20 ? `your body weight of ${Math.round(opts.weightKg * 10) / 10} kilograms and ` : '';
    parts.push(`Based on ${wt}your B M I is ${opts.bmiProfile.bmi} (${opts.bmiProfile.category}), focusing on ${opts.bmiProfile.goalBias}.`);
  } else if (opts.planTitle) {
    parts.push(`Your plan ${opts.planTitle.toLowerCase()} is ready.`);
  }
  if (perf && perf.trend === 'increasing' && Number(perf.timeBonusSec) > 0) {
    parts.push(`On Day ${perf.dayNumber || 2} with ${perf.completionPct || 85}% completion, AI Coach increased exercise time by +${perf.timeBonusSec} seconds.`);
  } else if (perf && perf.trend === 'recover') {
    parts.push(`On Day ${perf.dayNumber || 1}, AI Coach eased today's workout pace to support recovery.`);
  }
  if (pains.length) {
    parts.push(`To protect your ${pains.join(' and ').toLowerCase()}, jumping and stressful moves were swapped for safer joint-friendly exercises.`);
  }
  if (opts.exerciseCount || firstOrList) {
    const slotWord = slot === 'daily' ? '' : `${slot} `;
    parts.push(`Today's ${opts.exerciseCount || 6}-exercise ${slotWord}plan includes ${firstOrList || 'guided bodyweight moves'}. Press Start Workout when ready.`);
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function buildDailyReminderNotification(opts: {
  slot: 'morning' | 'evening';
  plan?: any;
  bmiProfile: BmiProfile;
  painAreas?: string[];
  weightKg?: number;
  completedToday?: number;
}) {
  const pains = normalizePainList(opts.painAreas);
  const exercises = Array.isArray(opts.plan?.exercises) ? opts.plan.exercises : [];
  const names = exercises.slice(0, 2).map((e: any) => e.name).filter(Boolean).join(', ');
  const more = exercises.length > 2 ? ` +${exercises.length - 2} more` : '';
  const bmiLabel = opts.bmiProfile.bmi > 0 ? `BMI ${opts.bmiProfile.bmi} (${opts.bmiProfile.category})` : 'Smart AI Plan';

  const title = opts.plan?.notificationTitle || (
    opts.slot === 'morning'
      ? `Morning Coach · ${bmiLabel}`
      : (Number(opts.completedToday) > 0 ? 'Evening Recovery & Core Coach' : `Evening Coach · ${bmiLabel}`)
  );
  const painTag = pains.length ? `${pains[0]}-safe · ` : '';
  const weightTag = opts.weightKg && opts.weightKg > 20 ? `${Math.round(opts.weightKg * 10) / 10} kg · ` : '';
  const body = opts.plan?.notificationBody || (
    names
      ? `${weightTag}${painTag}${names}${more}. Tap to hear your personalized voice routine.`
      : `${weightTag}${painTag}Tap to hear your personalized ${opts.slot} BMI workout brief.`
  );
  return { title, body };
}

export function speakCoachText(text: string, lang = 'en', ratePercent = 100, onDone?: () => void) {
  if (!text) return;
  try {
    const speechLang = lang === 'te' ? 'te-IN' : String(lang || 'en').replace('_', '-');
    Speech.stop();
    Speech.speak(text, {
      language: speechLang,
      rate: Math.max(0.6, Math.min(1.8, Number(ratePercent || 100) / 100)),
      pitch: 1,
      onDone,
      onStopped: onDone,
      onError: onDone,
    });
  } catch {
    onDone?.();
  }
}

export function stopCoachSpeech() {
  try { Speech.stop(); } catch { /* ignore */ }
}

export async function saveActiveAiPlan(plan: any) {
  try {
    if (!plan) return;
    await AsyncStorage.setItem(AI_PLAN_STORAGE_KEY, JSON.stringify({ ...plan, savedAt: Date.now() }));
  } catch { /* non-fatal */ }
}

export async function loadActiveAiPlan(): Promise<any | null> {
  try {
    const raw = await AsyncStorage.getItem(AI_PLAN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function loadDailyAiSchedule(): Promise<DailyAiScheduleConfig> {
  try {
    const raw = await AsyncStorage.getItem(DAILY_AI_SCHEDULE_KEY);
    return raw ? { ...DEFAULT_DAILY_AI_SCHEDULE, ...JSON.parse(raw) } : DEFAULT_DAILY_AI_SCHEDULE;
  } catch {
    return DEFAULT_DAILY_AI_SCHEDULE;
  }
}

export async function saveDailyAiSchedule(next: Partial<DailyAiScheduleConfig>): Promise<DailyAiScheduleConfig> {
  const merged = { ...(await loadDailyAiSchedule()), ...next };
  try {
    await AsyncStorage.setItem(DAILY_AI_SCHEDULE_KEY, JSON.stringify(merged));
  } catch { /* non-fatal */ }
  return merged;
}

export async function saveDailyBriefBundle(bundle: any) {
  try {
    if (!bundle) return;
    await AsyncStorage.setItem(DAILY_BRIEF_STORAGE_KEY, JSON.stringify({ ...bundle, savedAt: Date.now() }));
  } catch { /* non-fatal */ }
}

export async function loadDailyBriefBundle(): Promise<any | null> {
  try {
    const raw = await AsyncStorage.getItem(DAILY_BRIEF_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export async function loadLocalPerfHistory(): Promise<{ days: DailyPerfEntry[]; effort: EffortLevel }> {
  try {
    const [rawDays, rawEffort] = await Promise.all([
      AsyncStorage.getItem(AI_PERF_HISTORY_KEY),
      AsyncStorage.getItem(AI_EFFORT_KEY),
    ]);
    const days = rawDays ? JSON.parse(rawDays) : [];
    const effort: EffortLevel = rawEffort === 'easy' || rawEffort === 'hard' ? rawEffort : 'just_right';
    return { days: Array.isArray(days) ? days : [], effort };
  } catch {
    return { days: [], effort: 'just_right' };
  }
}

export async function saveLocalEffort(effort: EffortLevel) {
  try {
    await AsyncStorage.setItem(AI_EFFORT_KEY, effort);
  } catch { /* non-fatal */ }
}

export async function recordLocalPerfSession(opts: {
  calories?: number;
  durationSec?: number;
  completedExercises?: number;
  totalExercises?: number;
}): Promise<DailyPerfEntry[]> {
  const { days } = await loadLocalPerfHistory();
  const today = localDateString();
  const total = Math.max(1, Number(opts.totalExercises || 1));
  const done = Math.max(0, Math.min(total, Number(opts.completedExercises ?? total)));
  const sessionPct = Math.round((done / total) * 100);
  const mins = Math.max(1, Math.round(Number(opts.durationSec || 0) / 60));
  const kcal = Math.max(0, Math.round(Number(opts.calories || 0)));

  const existing = days.find((d) => d.date === today);
  const nextEntry: DailyPerfEntry = existing
    ? {
        date: today,
        sessions: Number(existing.sessions || 0) + 1,
        minutes: Number(existing.minutes || 0) + mins,
        calories: Number(existing.calories || 0) + kcal,
        completionPct: Math.round(
          ((Number(existing.completionPct || 100) * Number(existing.sessions || 1)) + sessionPct)
          / (Number(existing.sessions || 1) + 1)
        ),
      }
    : { date: today, sessions: 1, minutes: mins, calories: kcal, completionPct: sessionPct };

  const updated = [...days.filter((d) => d.date !== today), nextEntry]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);
  try {
    await AsyncStorage.setItem(AI_PERF_HISTORY_KEY, JSON.stringify(updated));
  } catch { /* non-fatal */ }
  return updated;
}

export function computeLocalPerformanceProgression(
  bmiProfile: BmiProfile,
  painAreas?: string[],
  completedToday = 0,
  todayCalories = 0,
  perfInput?: {
    dailyLog?: DailyPerfEntry[];
    effort?: EffortLevel;
    painSeverity?: PainSeverity;
    activeDays?: number;
    streakDays?: number;
    completionPct?: number;
  },
): PerformanceSummary {
  const daysArr = perfInput?.dailyLog || [];
  const trainedDaysFromArr = daysArr.filter((d) => Number(d.sessions || 0) > 0).length;
  const activeDays = Math.max(trainedDaysFromArr, Number(perfInput?.activeDays || 0), completedToday > 0 ? 1 : 0);
  const streakDays = Math.max(0, Number(perfInput?.streakDays ?? activeDays));
  const sessions7d = Math.max(
    daysArr.reduce((acc, d) => acc + Number(d.sessions || 0), 0),
    completedToday
  );
  const avgPct = daysArr.length
    ? Math.round(daysArr.reduce((a, d) => a + Number(d.completionPct || 100), 0) / daysArr.length)
    : Number(perfInput?.completionPct ?? 100);
  const completionPct = sessions7d > 0 ? Math.max(10, Math.min(100, avgPct)) : 100;
  const effort: EffortLevel = perfInput?.effort === 'easy' || perfInput?.effort === 'hard' ? perfInput.effort : 'just_right';
  const dayNumber = Math.max(1, activeDays + (completedToday > 0 ? 0 : 1));
  const pains = normalizePainList(painAreas);
  const cap = bmiProfile.category === 'Obese' || pains.length > 0 ? 12 : 20;

  let trend: 'increasing' | 'steady' | 'recover' = 'steady';
  let timeBonusSec = 0;
  let repBonus = 0;
  let setsBonus = 0;
  let restDeltaSec = 0;
  let badge = `DAY ${dayNumber} · BASELINE`;
  let reason = 'Day 1 baseline calibrated to your BMI & pain profile. Complete today cleanly to unlock daily increases.';

  if (effort === 'hard' || (sessions7d > 0 && completionPct < 60)) {
    trend = 'recover';
    timeBonusSec = -4;
    repBonus = -2;
    restDeltaSec = 5;
    badge = `DAY ${dayNumber} · RECOVERY`;
    reason = 'Eased work duration and added +5s rest for smart recovery.';
  } else if ((activeDays >= 1 || effort === 'easy') && (completionPct >= 75 || effort === 'easy')) {
    trend = 'increasing';
    const step = Math.min(7, activeDays + (effort === 'easy' ? 2 : 0));
    timeBonusSec = Math.min(cap, Math.max(3, step * 3));
    repBonus = Math.min(8, Math.floor(step / 2) * 2 + (effort === 'easy' ? 2 : 0));
    setsBonus = dayNumber >= 5 && !pains.length ? 1 : 0;
    restDeltaSec = dayNumber >= 4 && completionPct >= 90 && !pains.length ? -2 : 0;
    badge = `DAY ${dayNumber} · +${timeBonusSec}S BOOST`;
    reason = `Strong ${completionPct}% completion across ${activeDays || 1} active day(s) — +${timeBonusSec}s and +${repBonus} reps progression.`;
  }

  const targetTimeSec = Math.max(20, bmiProfile.timeSec + timeBonusSec);
  const rawRest = Math.max(10, bmiProfile.restSec + restDeltaSec);
  const painSeverity: PainSeverity = perfInput?.painSeverity === 'moderate' ? 'moderate' : 'mild';
  const targetRestSec = pains.length > 0 && painSeverity === 'moderate' ? Math.min(35, rawRest + 5) : rawRest;
  const rawSets = Math.min(5, Math.max(2, (bmiProfile.category === 'Obese' ? 2 : 3) + setsBonus));
  const targetSets = pains.length > 0 && painSeverity === 'moderate' ? String(Math.max(2, rawSets - 1)) : String(rawSets);
  const milestone7Day: Milestone7DayInfo = {
    unlocked: activeDays >= 7 || streakDays >= 7,
    daysDone: activeDays,
    targetDays: 7,
    badge: activeDays >= 7 ? '7-DAY COMPLETE · WEEK 2 LEVEL-UP' : `${Math.min(7, activeDays)}/7 DAYS COMPLETED`,
    motivationQuote: activeDays >= 7
      ? `7 Days Completed! ${sessions7d} sessions done — your body is ready for Week 2 progressive step-up.`
      : 'Every day adds strength and confidence. Hit 7 days to unlock your Week 2 AI Plan!',
  };
  const score = sessions7d === 0 && activeDays === 0
    ? 65
    : Math.max(25, Math.min(100, Math.round(
      completionPct * 0.55 + Math.min(30, activeDays * 5) + Math.min(15, streakDays * 3) + (effort === 'easy' ? 5 : effort === 'hard' ? -8 : 3)
    )));

  const weekdayShort = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const byDate = new Map(daysArr.map((d) => [d.date, d]));
  const now = new Date();
  const dailyLog: DailyPerfEntry[] = [];
  for (let offset = -6; offset <= 0; offset++) {
    const d = new Date(now.getTime() + offset * 86400000);
    const iso = localDateString(d);
    const hit = byDate.get(iso);
    dailyLog.push({
      date: iso,
      label: offset === 0 ? 'Today' : weekdayShort[d.getDay()],
      sessions: Number(hit?.sessions || (offset === 0 ? completedToday : 0)),
      minutes: Math.round(Number(hit?.minutes || 0)),
      calories: Math.round(Number(hit?.calories || (offset === 0 ? todayCalories : 0))),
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
    painSeverity,
    milestone7Day,
    trend,
    badge,
    reason,
    timeBonusSec,
    repBonus,
    setsBonus,
    restDeltaSec,
    targetTimeSec,
    targetRestSec,
    targetSets,
    dailyLog,
  };
}
