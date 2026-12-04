import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Speech from 'expo-speech';

export const AI_PLAN_STORAGE_KEY = '@homeworkout/ai_plan_v1';

export const PAIN_OPTIONS = [
  'No pain',
  'Knee',
  'Lower back',
  'Shoulder',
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
  exerciseCount?: number;
  lang?: string;
}): string {
  const pains = normalizePainList(opts.painAreas);
  if (opts.lang === 'te') {
    const bmiPart = opts.bmiProfile.bmi > 0
      ? `మీ బి ఎం ఐ ${opts.bmiProfile.bmi}, ఇది ${opts.bmiProfile.category} స్థితిలో ఉంది.`
      : 'మీ కోసం ప్రత్యేక AI వర్కౌట్ ప్లాన్ సిద్ధంగా ఉంది.';
    const painPart = pains.length
      ? `${pains.join(', ')} నొప్పిని దృష్టిలో ఉంచుకొని తక్కువ ఒత్తిడి ఉన్న సురక్షిత వ్యాయామాలు ఎంచుకున్నాము.`
      : 'నెమ్మదిగా మరియు స్థిరమైన శ్వాసతో ప్రారంభించండి.';
    return `${bmiPart} ${painPart} మొత్తం ${opts.exerciseCount || 6} వ్యాయామాలు ఉన్నాయి.`;
  }
  const parts: string[] = [];
  if (opts.bmiProfile.bmi > 0) {
    parts.push(`Your B M I is ${opts.bmiProfile.bmi}, which is ${opts.bmiProfile.category}. This plan prioritizes ${opts.bmiProfile.goalBias}.`);
  } else if (opts.planTitle) {
    parts.push(`Your plan ${opts.planTitle.toLowerCase()} is ready.`);
  }
  if (pains.length) {
    parts.push(`To protect your ${pains.join(' and ').toLowerCase()}, high-impact jumping moves were swapped for safer joint-friendly exercises.`);
  }
  if (opts.exerciseCount) {
    parts.push(`There are ${opts.exerciseCount} exercises${opts.firstExercise ? `, starting with ${opts.firstExercise.toLowerCase()}` : ''}. Press Start Workout when ready.`);
  }
  return parts.join(' ');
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
