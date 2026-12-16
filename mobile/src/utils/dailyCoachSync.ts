import AsyncStorage from '@react-native-async-storage/async-storage';
import { aiApi, getToken, healthApi, historyApi, remindersApi } from '../api/client';
import { buildLocalPlan } from '../onboarding/plan';
import { cancelMissedSlotAlarm, syncAiRoutineReminders } from '../notifications';
import { useAppStore } from '../store/useAppStore';
import {
  buildVoiceCoachScript, computeBmiProfile, computeLocalPerformanceProgression,
  loadDailyAiSchedule, loadDailyBriefBundle, loadLocalPerfHistory, localDateString,
  normalizePainList, recordLocalPerfSession, saveDailyBriefBundle,
  type DailyAiScheduleConfig, type EffortLevel,
} from './bmiPlan';
import { recordCompletedMuscles } from './healthFilter';

const TODAY_ACTIVITY_KEY = '@homeworkout/today_activity_v1';

export interface TodayActivitySummary {
  date: string;
  count: number;
  calories: number;
  completedNames: string[];
}

export async function loadTodayWorkoutActivity(): Promise<TodayActivitySummary> {
  const today = localDateString();
  try {
    const raw = await AsyncStorage.getItem(TODAY_ACTIVITY_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.date === today) {
        return {
          date: today,
          count: Math.max(0, Number(parsed.count || 0)),
          calories: Math.max(0, Number(parsed.calories || 0)),
          completedNames: Array.isArray(parsed.completedNames) ? parsed.completedNames : [],
        };
      }
    }
  } catch { /* ignore */ }
  return { date: today, count: 0, calories: 0, completedNames: [] };
}

export async function recordTodayWorkoutCompletion(opts: {
  calories?: number;
  durationSec?: number;
  completedExercises?: number;
  totalExercises?: number;
  exerciseNames?: string[];
}): Promise<TodayActivitySummary> {
  const cur = await loadTodayWorkoutActivity();
  const mergedNames = Array.from(new Set([
    ...cur.completedNames,
    ...(opts.exerciseNames || []).map((n) => String(n || '').trim()).filter(Boolean),
  ])).slice(0, 30);

  const next: TodayActivitySummary = {
    date: cur.date,
    count: cur.count + 1,
    calories: Math.round(cur.calories + Math.max(0, Number(opts.calories || 0))),
    completedNames: mergedNames,
  };
  try {
    await AsyncStorage.setItem(TODAY_ACTIVITY_KEY, JSON.stringify(next));
  } catch { /* non-fatal */ }
  await Promise.all([
    recordLocalPerfSession({
      calories: opts.calories,
      durationSec: opts.durationSec,
      completedExercises: opts.completedExercises,
      totalExercises: opts.totalExercises,
    }),
    recordCompletedMuscles(opts.exerciseNames || []),
    cancelMissedSlotAlarm(new Date().getHours() < 14 ? 'morning' : 'evening'),
  ]);
  return next;
}

export async function syncDailyAiCoach(opts?: {
  variation?: number;
  durationMin?: number;
  focusAreas?: string[];
  level?: string;
  pains?: string[];
  weightKg?: number;
  heightCm?: number;
  effort?: EffortLevel;
  scheduleOverride?: DailyAiScheduleConfig;
  syncServerSlots?: boolean;
}) {
  const state = useAppStore.getState();
  const { user, profile, settings, lang } = state;
  const [schedule, localPerf] = await Promise.all([
    opts?.scheduleOverride ? Promise.resolve(opts.scheduleOverride) : loadDailyAiSchedule(),
    loadLocalPerfHistory(),
  ]);

  let weightKg = Number(opts?.weightKg || profile.weightKg || settings.weight_kg || 70);
  const heightCm = Number(opts?.heightCm || profile.heightCm || settings.height_cm || 172);
  let activity = await loadTodayWorkoutActivity();

  if (user && getToken()) {
    try {
      const [hRes, sRes] = await Promise.all([
        healthApi.list().catch(() => ({ data: { records: [] } })),
        historyApi.list({ limit: 12 }).catch(() => ({ data: { items: [] } })),
      ]);
      const weights = (hRes.data?.records || []).filter((r: any) => Number(r.weight_kg) > 0);
      if (!opts?.weightKg && weights.length) {
        weightKg = Number(weights[weights.length - 1].weight_kg);
      }
      const todayPrefix = localDateString();
      const todaySessions = (sRes.data?.items || []).filter((s: any) =>
        s.status === 'completed' && String(s.completed_at || s.started_at || '').slice(0, 10) === todayPrefix
      );
      if (todaySessions.length > activity.count) {
        activity = {
          ...activity,
          count: todaySessions.length,
          calories: Math.round(todaySessions.reduce((acc: number, s: any) => acc + Number(s.total_calories || 0), 0)),
        };
      }
    } catch { /* ignore offline */ }
  }

  const bmiProfile = computeBmiProfile(weightKg, heightCm);
  const focusAreas = opts?.focusAreas?.length
    ? opts.focusAreas
    : profile.focusAreas?.length ? profile.focusAreas : ['Full Body'];
  const level = opts?.level || profile.pushupLevel || 'beginner';
  const pains = opts?.pains?.length
    ? opts.pains
    : profile.concerns?.length ? profile.concerns : ['No pain'];
  const durationMin = opts?.durationMin || 15;
  const variation = Number(opts?.variation || 0);
  const perfEffort: EffortLevel = opts?.effort || localPerf.effort;
  const performanceInput = {
    dailyLog: localPerf.days,
    effort: perfEffort,
    activeDays: localPerf.days.filter((d) => Number(d.sessions || 0) > 0).length,
    sessions7d: localPerf.days.reduce((a, d) => a + Number(d.sessions || 0), 0),
    completionPct: localPerf.days.length
      ? Math.round(localPerf.days.reduce((a, d) => a + Number(d.completionPct || 100), 0) / localPerf.days.length)
      : 100,
  };

  const requestPayload = {
    gender: profile.gender || settings.gender || 'other',
    goal: profile.mainGoal || profile.goal || settings.goal_type || bmiProfile.recommendedGoal,
    focusAreas,
    pushupLevel: level,
    concerns: pains,
    painAreas: normalizePainList(pains),
    weeklyDays: profile.weeklyDays || 4,
    firstDayOfWeek: profile.firstDayOfWeek || 'SUNDAY',
    weight: weightKg,
    weightKg,
    weightUnit: 'kg' as const,
    heightCm,
    heightInches: Math.round(heightCm / 2.54),
    heightUnit: 'cm' as const,
    durationMin,
    variation,
    completedToday: activity.count,
    todayCalories: activity.calories,
    effort: perfEffort,
    performanceInput,
    localDate: localDateString(),
    lang,
    lockFocus: !!opts?.focusAreas?.length,
  };

  let bundle: any = null;
  try {
    const res = await aiApi.dailyBrief(requestPayload);
    if (res.data?.morning?.exercises?.length && res.data?.evening?.exercises?.length) {
      bundle = res.data;
    }
  } catch { /* offline fallback below */ }

  if (!bundle) {
    const morning = buildLocalPlan(requestPayload as any, {
      variation,
      durationMin,
      lang,
      slot: 'morning',
      completedToday: 0,
      todayCalories: 0,
      performanceInput,
    });
    const morningNames = (morning.exercises || []).map((e: any) => e.name);
    const evening = buildLocalPlan(requestPayload as any, {
      variation,
      durationMin: activity.count > 0 ? Math.min(durationMin, 12) : durationMin,
      lang,
      slot: 'evening',
      completedToday: activity.count,
      todayCalories: activity.calories,
      excludeExerciseNames: morningNames,
      performanceInput,
    });
    bundle = {
      snapshot: {
        weightKg,
        heightCm,
        bmi: bmiProfile.bmi,
        bmiCategory: bmiProfile.category,
        completedToday: activity.count,
        todayCalories: activity.calories,
        painAreas: normalizePainList(pains),
      },
      performance: morning.performance,
      morning,
      evening,
    };
  }

  // Ensure both plans carry localized spoken scripts matching current voice language.
  for (const slotKey of ['morning', 'evening'] as const) {
    const p = bundle[slotKey];
    if (p && (!p.voiceSummary || lang === 'te')) {
      p.voiceSummary = buildVoiceCoachScript({
        bmiProfile,
        painAreas: pains,
        planTitle: p.title,
        firstExercise: p.exercises?.[0]?.name,
        exerciseNames: (p.exercises || []).map((e: any) => e.name),
        exerciseCount: p.exercises?.length,
        slot: slotKey,
        weightKg,
        completedToday: activity.count,
        todayCalories: activity.calories,
        performance: p.performance || bundle.performance,
        lang,
      });
    }
  }

  await saveDailyBriefBundle(bundle);
  await syncAiRoutineReminders({
    schedule,
    morning: bundle.morning,
    evening: bundle.evening,
    weightKg,
    heightCm,
    painAreas: pains,
    completedToday: activity.count,
    lang,
    voiceRate: settings?.voice_rate,
    userName: user?.display_name || profile?.name,
    morningDone: activity.count > 0 && new Date().getHours() < 14,
    eveningDone: activity.count >= 2 || (activity.count > 0 && new Date().getHours() >= 14),
  });

  if (opts?.syncServerSlots && user && getToken()) {
    remindersApi.syncDailySlots({
      morningEnabled: schedule.morningEnabled,
      morningTime: schedule.morningTime,
      afternoonEnabled: !!schedule.afternoonEnabled,
      afternoonTime: schedule.afternoonTime || '14:00',
      eveningEnabled: schedule.eveningEnabled,
      eveningTime: schedule.eveningTime,
      voiceEnabled: schedule.autoSpeak,
      morningTitle: bundle.morning?.notificationTitle || 'Morning AI Coach',
      afternoonTitle: 'Afternoon Smart Check-In',
      eveningTitle: bundle.evening?.notificationTitle || 'Evening AI Coach',
    }).catch(() => {});
  }

  return bundle;
}

export async function getCachedOrSyncDailyCoach() {
  const saved = await loadDailyBriefBundle();
  if (saved?.morning?.exercises?.length && saved?.evening?.exercises?.length) {
    return saved;
  }
  return await syncDailyAiCoach();
}

export async function fetchAiPerformanceMonitor() {
  const state = useAppStore.getState();
  const { profile, settings } = state;
  const weightKg = Number(profile.weightKg || settings.weight_kg || 70);
  const heightCm = Number(profile.heightCm || settings.height_cm || 172);
  const pains = profile.concerns || ['No pain'];
  const bmiProfile = computeBmiProfile(weightKg, heightCm);
  const [activity, localPerf] = await Promise.all([
    loadTodayWorkoutActivity(),
    loadLocalPerfHistory(),
  ]);
  const performanceInput = {
    dailyLog: localPerf.days,
    effort: localPerf.effort,
    activeDays: localPerf.days.filter((d) => Number(d.sessions || 0) > 0).length,
    sessions7d: localPerf.days.reduce((a, d) => a + Number(d.sessions || 0), 0),
    completionPct: localPerf.days.length
      ? Math.round(localPerf.days.reduce((a, d) => a + Number(d.completionPct || 100), 0) / localPerf.days.length)
      : 100,
  };
  try {
    const res = await aiApi.performance({
      weightKg,
      heightCm,
      concerns: pains,
      painAreas: normalizePainList(pains),
      completedToday: activity.count,
      todayCalories: activity.calories,
      effort: localPerf.effort,
      performanceInput,
      localDate: localDateString(),
    });
    if (res.data?.performance) return res.data.performance;
  } catch { /* fall back locally */ }
  return computeLocalPerformanceProgression(
    bmiProfile, pains, activity.count, activity.calories, performanceInput
  );
}
