import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';

export const AI_PLAN_STORAGE_KEY = '@homeworkout/ai_plan_v1';
export const DAILY_AI_SCHEDULE_KEY = '@homeworkout/ai_daily_schedule_v1';
export const DAILY_BRIEF_STORAGE_KEY = '@homeworkout/ai_daily_brief_v1';

export type AiCoachSlot = 'morning' | 'evening' | 'daily';

export interface DailyAiScheduleConfig {
  morningEnabled: boolean;
  morningTime: string; // HH:MM
  eveningEnabled: boolean;
  eveningTime: string; // HH:MM
  autoSpeak: boolean;
}

export const DEFAULT_DAILY_AI_SCHEDULE: DailyAiScheduleConfig = {
  morningEnabled: true,
  morningTime: '07:30',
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

export function computeBmiProfile(weightKg?: number | null, heightCm?: number | null): BmiProfile {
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
  lang?: string;
}): string {
  const pains = normalizePainList(opts.painAreas);
  const slot = opts.slot || 'daily';
  const topMoves = (opts.exerciseNames || []).filter(Boolean).slice(0, 3).map((x) => x.toLowerCase());
  const firstOrList = topMoves.length
    ? topMoves.join(', ')
    : (opts.firstExercise ? opts.firstExercise.toLowerCase() : '');

  if (opts.lang === 'te') {
    const greet = slot === 'morning' ? 'శుభోదయం!' : slot === 'evening' ? 'శుభ సాయంత్రం!' : '';
    const donePart = slot === 'evening' && Number(opts.completedToday) > 0
      ? `ఈరోజు మీరు ${opts.completedToday} వర్కౌట్ పూర్తి చేసి ${Math.round(Number(opts.todayCalories || 0))} కేలరీలు బర్న్ చేశారు. రాత్రికి రికవరీ వ్యాయామాలు సిద్ధంగా ఉన్నాయి.`
      : '';
    const bmiPart = opts.bmiProfile.bmi > 0
      ? `${opts.weightKg ? `మీ బరువు ${Math.round(opts.weightKg * 10) / 10} కిలోలు, ` : ''}మీ బి ఎం ఐ ${opts.bmiProfile.bmi} (${opts.bmiProfile.category}).`
      : 'మీ కోసం ప్రత్యేక AI వర్కౌట్ ప్లాన్ సిద్ధంగా ఉంది.';
    const painPart = pains.length
      ? `${pains.join(', ')} నొప్పిని దృష్టిలో ఉంచుకొని సురక్షిత వ్యాయామాలు ఎంచుకున్నాము.`
      : 'నెమ్మదిగా మరియు స్థిరమైన శ్వాసతో ప్రారంభించండి.';
    return `${greet} ${bmiPart} ${donePart} ${painPart} మొత్తం ${opts.exerciseCount || 6} వ్యాయామాలు${firstOrList ? `: ${firstOrList}` : ''}.`
      .replace(/\s+/g, ' ').trim();
  }

  const parts: string[] = [];
  if (slot === 'morning') {
    parts.push('Good morning!');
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
    const wt = opts.weightKg && opts.weightKg > 20 ? `your body weight is ${Math.round(opts.weightKg * 10) / 10} kilograms and ` : '';
    parts.push(`Based on ${wt}your B M I is ${opts.bmiProfile.bmi} (${opts.bmiProfile.category}), focusing on ${opts.bmiProfile.goalBias}.`);
  } else if (opts.planTitle) {
    parts.push(`Your plan ${opts.planTitle.toLowerCase()} is ready.`);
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
