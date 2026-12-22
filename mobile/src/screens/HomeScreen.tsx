import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Image,
  Modal, TextInput, ActivityIndicator, Alert, Dimensions,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainTabParamList, RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Icon, type IconName } from '../components/Icon';
import { IntensityBolts, PhotoScrim, WORKOUT_COVERS, coverForTitle } from '../components/WorkoutVisuals';
import { openWorkoutOrCatalog } from '../components/FitnessExtras';
import { aiApi, historyApi, quotesApi, usersApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { BODY_FOCUS_WORKOUTS, JUST_FOR_YOU, STRETCH_WORKOUTS } from '../data/fitnessCatalog';
import { canonicalBodyFocusTab, isStretchWorkout, matchesCategoryFilter, normalizeCategory } from '../data/workoutFilters';
import { ScreenEnter } from '../components/ScreenEnter';
import { GradientBox } from '../onboarding/design';
import { HEALTH_CONDITION_OPTIONS } from '../onboarding/screens';
import { buildLocalPlan } from '../onboarding/plan';
import { CalendarModal } from '../components/CalendarModal';
import { triggerReliefVoiceNotification } from '../notifications';
import type { Dashboard } from '../types';
import {
  PAIN_OPTIONS, computeBmiProfile, computeLocalPerformanceProgression, loadDailyAiSchedule,
  loadLocalPerfHistory, localDateString, normalizePainList, saveDailyAiSchedule,
  speakCoachText, stopCoachSpeech, togglePainSelection, type PerformanceSummary,
} from '../utils/bmiPlan';
import { loadTodayWorkoutActivity, syncDailyAiCoach } from '../utils/dailyCoachSync';
import { addHydrationGlass, isExerciseSafeForHealth, loadTodayHydration } from '../utils/healthFilter';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Home'>,
  NativeStackNavigationProp<RootStackParamList>
>;

type CoachPopup = {
  kind: 'missed' | 'relief';
  slot?: 'morning' | 'evening';
  title: string;
  bodyEn: string;
  bodyTe?: string;
  quote?: string;
  actionPlan?: any;
  actionLabel?: string;
};

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const CHALLENGE_CARD_W = Math.round(SCREEN_WIDTH * 0.83);
const PEEK_COL_W = Math.round(SCREEN_WIDTH * 0.79);

const BODY_FOCUS_TABS = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'] as const;
const POPULAR_GOAL_TABS = ['Burn Fat', 'Build Muscle', 'Keep Fit'] as const;

const QUICK_FILTER_CHIPS: Array<{
  label: string;
  icon: IconName;
  category?: string;
  level?: 'all' | '1' | '2' | '3';
  minMinutes?: number;
  action?: 'checkin';
}> = [
  { label: 'Intermediate', icon: 'intermediate', category: '', level: '2', minMinutes: 0 },
  { label: 'Stretch', icon: 'smile', category: 'stretch', level: 'all', minMinutes: 0 },
  { label: 'Keep Fit', icon: 'heartPulse', category: 'keep_fit', level: 'all', minMinutes: 0 },
  { label: 'Burn Fat', icon: 'flame', category: 'fat_burn', level: 'all', minMinutes: 0 },
  { label: '>15 mins', icon: 'clock', category: '', level: 'all', minMinutes: 15 },
  { label: 'Beginner', icon: 'beginner', category: '', level: '1', minMinutes: 0 },
  { label: 'With Equipment', icon: 'dumbbell', category: 'equipment', level: 'all', minMinutes: 0 },
  { label: 'Daily Check-In', icon: 'bell', action: 'checkin' },
];

const POPULAR_GOAL_CARDS: Array<{
  goal: string;
  category: string;
  items: Array<{ title: string; meta: string; levelNum: number }>;
}> = [
    {
      goal: 'Burn Fat',
      category: 'hiit',
      items: [
        { title: 'Beginner Arm Routine', meta: '8 min · Beginner', levelNum: 1 },
        { title: 'Belly Fat Burner HIIT Beginner', meta: '20 min · Beginner', levelNum: 1 },
        { title: '10 Min Shredded Arms', meta: '11 min · Beginner', levelNum: 1 },
      ],
    },
    {
      goal: 'Build Muscle',
      category: 'chest',
      items: [
        { title: 'Bigger Chest & Arms', meta: '22 min · Intermediate', levelNum: 2 },
        { title: 'Dumbbells Abs Shaper', meta: '14 min · Beginner', levelNum: 1 },
        { title: 'Killer Chest Workout', meta: '26 min · Advanced', levelNum: 3 },
      ],
    },
    {
      goal: 'Keep Fit',
      category: 'stretch',
      items: [
        { title: 'Full body stretching', meta: '8 min · Recovery', levelNum: 1 },
        { title: 'Morning warm up', meta: '6 min · Warm-up', levelNum: 1 },
        { title: 'Sleepy time stretching', meta: '8 min · Recovery', levelNum: 1 },
      ],
    },
  ];

const STRETCH_CARDS = [
  { title: 'Lower Back Pain Relief', image: WORKOUT_COVERS.keepFit, category: 'stretch' },
  { title: 'Shoulder Tension Relief', image: WORKOUT_COVERS.shoulder, category: 'stretch' },
  { title: 'Morning Warm-Up', image: WORKOUT_COVERS.loseWeight, category: 'stretch' },
  { title: 'Full Body Stretching', image: WORKOUT_COVERS.commentWomen2, category: 'stretch' },
];

const CACHE_TTL = 4 * 60 * 1000;
let homePlanCache: { userId: string | number | null; data: any; at: number } | null = null;
let coachStateCache: { userId: string | number | null; data: any; at: number } | null = null;
let weeklyCache: { userId: string | number | null; data: any; at: number } | null = null;
let dashboardCache: { userId: string | number | null; data: Dashboard; at: number } | null = null;
let quoteCache: { text: string; at: number } | null = null;
let lastLang = '';
let lastUserId: string | number | null = null;
let handledSessionAlertKey = '';

function toPlayableItems(exercises: any[] = []) {
  return exercises.map((ex: any, i: number) => ({
    id: Number(ex.id || i + 1),
    sequence: i + 1,
    action_id: Number(ex.action_id ?? 15),
    exercise_id: ex.exercise_id ? Number(ex.exercise_id) : (Number(ex.id) > 0 && Number(ex.id) < 90000 ? Number(ex.id) : null),
    name: ex.name || `Exercise ${i + 1}`,
    slug: ex.slug || `ai-${i + 1}`,
    unit: ex.unit || 's',
    time_sec: Number(ex.time_sec || 30),
    rest_sec: Number(ex.rest_sec || 15),
    rounds: Number(ex.rounds || 1),
    lottie_path: ex.lottie_path || null,
    audio_url: ex.audio_url || null,
    calories_per_unit: Number(ex.calories_per_unit || 0.12),
  }));
}

export default function HomeScreen() {
  const nav = useNavigation<Nav>();
  const { user, profile, settings, lang, setQuote, updateProfile, updateSettings, setWorkoutFilter } = useAppStore();
  const catalogVersion = useAppStore((s) => s.catalogVersion);
  const uid = user?.id ?? null;
  const isPro = !!user?.is_pro;

  const [homeFeed, setHomeFeed] = useState<any>(() => (homePlanCache?.userId === uid ? homePlanCache.data : null));
  const [coachState, setCoachState] = useState<any>(() => (coachStateCache?.userId === uid ? coachStateCache.data : null));
  const [weeklyReport, setWeeklyReport] = useState<any>(() => (weeklyCache?.userId === uid ? weeklyCache.data : null));
  const [dashboard, setDashboard] = useState<Dashboard | null>(() => (dashboardCache?.userId === uid ? dashboardCache.data : null));
  const [calendarDays, setCalendarDays] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [perf, setPerf] = useState<PerformanceSummary | null>(null);
  const [todayAct, setTodayAct] = useState<{ count: number; calories: number; completedNames: string[] }>({ count: 0, calories: 0, completedNames: [] });
  const [water, setWater] = useState<{ glasses: number; ml: number; targetMl: number }>({ glasses: 0, ml: 0, targetMl: 2450 });
  const [speakingTelugu, setSpeakingTelugu] = useState(false);
  const [personalizedCat, setPersonalizedCat] = useState<any>(null);

  // Personalized UI states synced with user's AI goal & focus
  const [searchQuery, setSearchQuery] = useState('');
  const [focusArea, setFocusArea] = useState<string>(() => canonicalBodyFocusTab(profile.focusAreas?.[0] || 'Full Body'));
  const [goalTab, setGoalTab] = useState<string>(
    String(profile.goal || '').includes('muscle')
      ? 'Build Muscle'
      : String(profile.goal || '').includes('lose')
        ? 'Burn Fat'
        : 'Keep Fit'
  );

  // Interactive modals preserved cleanly
  const [coachPopup, setCoachPopup] = useState<CoachPopup | null>(null);
  const [weeklyModalOpen, setWeeklyModalOpen] = useState(false);
  const [applyingSchedule, setApplyingSchedule] = useState(false);

  const [healthModalOpen, setHealthModalOpen] = useState(false);
  const [draftHealthConds, setDraftHealthConds] = useState<string[]>(
    profile.healthConditions?.length ? profile.healthConditions : ['Healthy / No conditions']
  );
  const [draftPains, setDraftPains] = useState<string[]>(
    profile.concerns?.length ? profile.concerns : ['No pain']
  );
  const [draftFocus, setDraftFocus] = useState<string[]>(
    profile.focusAreas?.length ? profile.focusAreas : ['Full Body']
  );
  const [savingHealth, setSavingHealth] = useState(false);

  const [checkinModalOpen, setCheckinModalOpen] = useState(false);
  const [ciPromptMode, setCiPromptMode] = useState<'morning_pre' | 'afternoon' | 'evening'>('afternoon');
  const [ciMinutesDone, setCiMinutesDone] = useState<number>(10);
  const [ciAvailableMin, setCiAvailableMin] = useState<number>(15);
  const [ciEnergy, setCiEnergy] = useState<'low' | 'medium' | 'high'>('medium');
  const [ciPains, setCiPains] = useState<string[]>(profile.concerns?.length ? profile.concerns : ['No pain']);
  const [ciNote, setCiNote] = useState('');
  const [savingCheckin, setSavingCheckin] = useState(false);

  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const [fbFeeling, setFbFeeling] = useState<'good' | 'tired' | 'pain' | 'easy'>('good');
  const [fbPains, setFbPains] = useState<string[]>(['No pain']);
  const [fbNote, setFbNote] = useState('');
  const [savingFeedback, setSavingFeedback] = useState(false);

  useEffect(() => () => stopCoachSpeech(), []);

  const buildOfflinePersonalizedFallback = useCallback(() => {
    const slot = new Date().getHours() < 14 ? 'morning' : 'evening';
    const mp = buildLocalPlan({
      gender: profile.gender || settings?.gender || 'other',
      goal: profile.mainGoal || profile.goal || settings?.goal_type || 'keep_fit',
      focusAreas: profile.focusAreas?.length ? profile.focusAreas : ['Full Body'],
      pushupLevel: profile.pushupLevel || 'beginner',
      concerns: profile.concerns?.length ? profile.concerns : ['No pain'],
      healthConditions: profile.healthConditions || [],
      weightKg: Number(profile.weightKg || settings?.weight_kg || 70),
      heightCm: Number(profile.heightCm || settings?.height_cm || 172),
    } as any, { slot: 'morning', lang });
    const ep = buildLocalPlan({
      gender: profile.gender || settings?.gender || 'other',
      goal: profile.mainGoal || profile.goal || settings?.goal_type || 'keep_fit',
      focusAreas: normalizePainList(profile.concerns).length ? ['Stretch'] : ['Abs', 'Stretch'],
      pushupLevel: profile.pushupLevel || 'beginner',
      concerns: profile.concerns?.length ? profile.concerns : ['No pain'],
      healthConditions: profile.healthConditions || [],
      weightKg: Number(profile.weightKg || settings?.weight_kg || 70),
      heightCm: Number(profile.heightCm || settings?.height_cm || 172),
    } as any, { slot: 'evening', lang, completedToday: 1 });
    const heroPlan = slot === 'evening' ? ep : mp;
    return {
      userName: user?.display_name || profile.name || 'Member',
      dayNumber: heroPlan.performance?.dayNumber || 1,
      healthSummary: 'Personalized Smart Coach Plan',
      heroPlan,
      dailyCards: [
        { key: 'morning', badge: 'MORNING PICK', source: 'local', title: mp.title, subtitle: mp.summary, plan: mp },
        { key: 'evening', badge: 'EVENING PICK', source: 'local', title: ep.title, subtitle: ep.summary, plan: ep },
      ],
      personalizedExercises: (heroPlan.exercises || []).slice(0, 6).map((ex: any) => ({
        ...ex,
        healthReason: ex.note || 'Selected for your profile',
      })),
    };
  }, [profile, settings, lang, user?.display_name]);

  const load = useCallback(async (forceRefresh = false) => {
    const currentUid = user?.id ?? null;
    if (lastUserId !== currentUid) {
      homePlanCache = null;
      coachStateCache = null;
      weeklyCache = null;
      dashboardCache = null;
      lastUserId = currentUid;
      handledSessionAlertKey = '';
      setHomeFeed(null);
      setCoachState(null);
      setWeeklyReport(null);
      setDashboard(null);
      setCalendarDays([]);
    }
    if (lastLang !== lang) {
      quoteCache = null;
      lastLang = lang;
    }

    const now = Date.now();
    const wKg = Number(profile.weightKg || settings?.weight_kg || 70);
    const hCm = Number(profile.heightCm || settings?.height_cm || 172);
    Promise.all([loadLocalPerfHistory(), loadTodayWorkoutActivity(), loadTodayHydration(wKg)]).then(([lp, act, wat]) => {
      const bp = computeBmiProfile(wKg, hCm);
      setPerf(computeLocalPerformanceProgression(bp, profile.concerns, act.count, act.calories, { dailyLog: lp.days, effort: lp.effort }));
      setTodayAct(act);
      setWater(wat);
    }).catch(() => { });

    if (homePlanCache?.userId === currentUid && !forceRefresh) setHomeFeed(homePlanCache.data);
    if (coachStateCache?.userId === currentUid && !forceRefresh) setCoachState(coachStateCache.data);
    if (weeklyCache?.userId === currentUid && !forceRefresh) setWeeklyReport(weeklyCache.data);
    if (dashboardCache?.userId === currentUid) setDashboard(dashboardCache.data);

    if (!homePlanCache || homePlanCache.userId !== currentUid || forceRefresh) {
      setAiLoading(true);
    }

    try {
      const tasks: Promise<any>[] = [];
      let latestHomeFeed: any = homePlanCache?.userId === currentUid ? homePlanCache.data : null;
      if (forceRefresh || !homePlanCache || homePlanCache.userId !== currentUid || now - homePlanCache.at > CACHE_TTL) {
        tasks.push(
          aiApi.homePlan({ refresh: forceRefresh })
            .then((res) => {
              if (res.data?.heroPlan) {
                homePlanCache = { userId: currentUid, data: res.data, at: Date.now() };
                latestHomeFeed = res.data;
                setHomeFeed(res.data);
              }
              if (res.data?.personalizedSections) {
                setPersonalizedCat({
                  filterProfile: res.data.filterProfile,
                  sections: res.data.personalizedSections,
                  filteredPlans: res.data.filteredPlans || [],
                });
                const firstTab = res.data.personalizedSections.bodyFocusTabs?.[0];
                if (firstTab) {
                  setFocusArea((prev) => res.data.personalizedSections.bodyFocusTabs.includes(prev) ? prev : canonicalBodyFocusTab(prev || firstTab));
                }
              }
            })
            .catch(() => {
              if (!homePlanCache?.data || homePlanCache.userId !== currentUid) {
                const fb = buildOfflinePersonalizedFallback();
                latestHomeFeed = fb;
                setHomeFeed(fb);
              }
            })
        );
      }

      if (currentUid) {
        tasks.push(
          aiApi.personalizedCatalog()
            .then((res) => {
              if (res.data?.sections) {
                setPersonalizedCat(res.data);
                const firstTab = res.data.sections.bodyFocusTabs?.[0];
                if (firstTab) setFocusArea((prev) => res.data.sections.bodyFocusTabs.includes(prev) ? prev : firstTab);
                const g = String(res.data.filterProfile?.goal || '');
                if (g === 'build_muscle') setGoalTab('Build Muscle');
                else if (g === 'lose_weight') setGoalTab('Burn Fat');
                else if (g === 'keep_fit') setGoalTab('Keep Fit');
              }
            })
            .catch(() => {})
        );
        tasks.push(
          aiApi.coachState()
            .then(async (res) => {
              const cs = res.data;
              coachStateCache = { userId: currentUid, data: cs, at: Date.now() };
              setCoachState(cs);
              if (cs.checkinPromptMode) setCiPromptMode(cs.checkinPromptMode);

              const today = localDateString();
              const needsIntake = !!cs.needsHealthOnboarding
                && !profile.healthConditions?.length
                && !profile.concerns?.length;
              if (needsIntake) {
                setHealthModalOpen(true);
                return;
              }

              const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
              const isTe = activeLang === 'te';
              const alertKey = `${currentUid}-${today}-${cs.missedSlot || (cs.reliefAlert?.showAlert ? 'relief' : 'none')}`;

              // Missed Morning / Evening Alert + Motivational Quote + Relief Alert runs for EVERY user in their chosen language
              if ((cs.missedSlot || cs.reliefAlert?.showAlert) && handledSessionAlertKey !== alertKey) {
                handledSessionAlertKey = alertKey;
                const isRelief = !!cs.reliefAlert?.showAlert && !cs.missedSlot;
                const popupTitle = isRelief
                  ? (cs.reliefAlert.title || 'Pain-Relief Workout Ready')
                  : cs.missedSlot === 'morning'
                    ? (isTe ? 'ఈరోజు ఉదయం వర్కౌట్ మిస్ అయ్యారు!' : "Missed Today's Morning Workout")
                    : (isTe ? 'ఈరోజు సాయంత్రం వర్కౌట్ మిస్ అవుతున్నారు!' : "Missed Today's Evening Workout");
                const bodyEn = isRelief ? cs.reliefAlert.message : cs.friendlyMessageEn;
                const bodyTe = isRelief ? (cs.reliefAlert.messageTe || cs.friendlyMessageTe) : cs.friendlyMessageTe;
                const activeQuote = isTe
                  ? (cs.motivationalQuoteTe || cs.motivationalQuote)
                  : (cs.motivationalQuoteEn || cs.motivationalQuote);
                const mainBodyText = isTe ? (bodyTe || bodyEn) : bodyEn;
                const fullScript = activeQuote ? `${mainBodyText} ${activeQuote}` : mainBodyText;
                const slot = cs.missedSlot === 'morning' ? 'morning' : 'evening';

                const notiKey = `@homeworkout/notified-${alertKey}`;
                if (!(await AsyncStorage.getItem(notiKey))) {
                  await AsyncStorage.setItem(notiKey, '1');
                  triggerReliefVoiceNotification({
                    title: popupTitle,
                    body: fullScript,
                    voiceScript: fullScript,
                    slot,
                    lang: activeLang,
                  }).catch(() => { });
                }
                if (settings?.voice_enabled !== false && fullScript) {
                  setSpeakingTelugu(true);
                  speakCoachText(fullScript, activeLang, settings?.voice_rate, () => setSpeakingTelugu(false));
                }
                setCoachPopup({
                  kind: isRelief ? 'relief' : 'missed',
                  slot,
                  title: popupTitle,
                  bodyEn,
                  bodyTe: isTe ? bodyTe : undefined,
                  quote: activeQuote || undefined,
                  actionPlan: latestHomeFeed?.eveningPlan || latestHomeFeed?.heroPlan,
                  actionLabel: isRelief ? 'Start Relief Workout' : 'Quick Session Now',
                });
                return;
              }

              // Daily optional check-in & timing popups require V_BUILD_PRO
              if (user?.is_pro) {
                if (cs.needsMorningCheckin) {
                  const modeKey = `@homeworkout/prompted-ci-${currentUid}-${today}-${cs.checkinPromptMode || 'day'}`;
                  if (!(await AsyncStorage.getItem(modeKey))) {
                    await AsyncStorage.setItem(modeKey, '1');
                    setCheckinModalOpen(true);
                    return;
                  }
                }
                if (cs.needsDayFeedback) {
                  const fbKey = `@homeworkout/prompted-fb-${currentUid}-${today}`;
                  if (!(await AsyncStorage.getItem(fbKey))) {
                    await AsyncStorage.setItem(fbKey, '1');
                    setFeedbackModalOpen(true);
                  }
                }
              }
            })
            .catch(() => { })
        );

        if (forceRefresh || !weeklyCache || weeklyCache.userId !== currentUid || now - weeklyCache.at > CACHE_TTL) {
          tasks.push(
            aiApi.weeklyReport()
              .then((res) => {
                weeklyCache = { userId: currentUid, data: res.data, at: Date.now() };
                setWeeklyReport(res.data);
              })
              .catch(() => { })
          );
        }

        if (!dashboardCache || dashboardCache.userId !== currentUid || now - dashboardCache.at > CACHE_TTL) {
          tasks.push(
            usersApi.dashboard()
              .then((res) => {
                dashboardCache = { userId: currentUid, data: res.data, at: Date.now() };
                setDashboard(res.data);
              })
              .catch(() => { })
          );
        }
        tasks.push(historyApi.calendar().then((res) => setCalendarDays(res.data?.days || [])).catch(() => { }));
      }

      if (!quoteCache || now - quoteCache.at > CACHE_TTL) {
        tasks.push(
          quotesApi.random(lang).then((res) => {
            if (res.data?.quote) {
              quoteCache = { text: res.data.quote.text, at: Date.now() };
              setQuote(res.data.quote.text);
            }
          }).catch(() => { })
        );
      }
      await Promise.all(tasks);
    } finally {
      setAiLoading(false);
      setRefreshing(false);
    }
  }, [
    user?.id, user?.is_pro, lang, profile.weightKg, profile.heightCm, profile.concerns, profile.healthConditions,
    settings?.weight_kg, settings?.height_cm, settings?.voice_enabled, settings?.voice_rate,
    setQuote, buildOfflinePersonalizedFallback,
  ]);

  useFocusEffect(useCallback(() => { load(false); }, [load]));
  useEffect(() => { if (catalogVersion > 0) load(true); }, [catalogVersion, isPro, load]);

  const playWorkoutPlan = (p: any) => {
    if (!p) return;
    if ((p.is_pro || p.lock === '1_1') && !isPro) {
      nav.navigate('Pro');
      return;
    }
    if (p.planCode && !p.exercises?.length) {
      nav.navigate('WorkoutDetail', { planId: p.planId || undefined, planCode: p.planCode });
      return;
    }
    const items = toPlayableItems(p.exercises || []);
    if (!items.length) {
      nav.navigate('AiPlan', { initialMode: 'ai' });
      return;
    }
    stopCoachSpeech();
    nav.navigate('Player', {
      planId: Number(p.planId || 0),
      planCode: String(p.planCode || `ai_${p.slot || 'home'}`),
      title: p.title || 'Personal Workout',
      items,
      voiceBrief: p.voiceSummary || p.summary,
    });
  };

  const openDiscoverWith = (opts: { category?: string; level?: 'all' | '1' | '2' | '3'; minMinutes?: number }) => {
    setWorkoutFilter({
      category: normalizeCategory(opts.category || ''),
      level: opts.level || 'all',
      minMinutes: Number(opts.minMinutes || 0),
    });
    nav.navigate('Workouts');
  };

  const saveHealthProfile = async () => {
    setSavingHealth(true);
    try {
      await updateProfile({
        healthConditions: draftHealthConds,
        concerns: draftPains,
        focusAreas: draftFocus.length ? draftFocus : ['Full Body'],
      });
      homePlanCache = null;
      useAppStore.getState().bumpCatalog();
      setHealthModalOpen(false);
      await load(true);
      syncDailyAiCoach({ pains: draftPains, focusAreas: draftFocus }).catch(() => { });
    } finally {
      setSavingHealth(false);
    }
  };

  const submitMorningCheckin = async () => {
    setSavingCheckin(true);
    try {
      const cleanPains = ciPains.filter((p) => !/^no pain$/i.test(p));
      const res = await aiApi.morningCheckin({
        minutesDone: ciPromptMode === 'morning_pre' ? 0 : ciMinutesDone,
        availableTimeMin: ciAvailableMin,
        energyLevel: ciEnergy,
        pains: cleanPains,
        issueNote: ciNote.trim() || undefined,
        morningCompleted: ciPromptMode !== 'morning_pre' && ciMinutesDone > 0,
      });
      setCheckinModalOpen(false);
      if (res.data?.homeFeed) {
        const merged = { ...(homeFeed || {}), ...res.data.homeFeed, reliefAlert: res.data.reliefAlert };
        homePlanCache = { userId: uid, data: merged, at: Date.now() };
        setHomeFeed(merged);
      }
      const alertInfo = res.data?.reliefAlert;
      if (alertInfo?.showAlert) {
        const msgTe = alertInfo.messageTe || alertInfo.message;
        const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
        const isTe = activeLang === 'te';
        const voiceMsg = isTe ? (msgTe || alertInfo.message) : alertInfo.message;
        triggerReliefVoiceNotification({
          title: alertInfo.title || 'Pain-Relief Workout Ready',
          body: voiceMsg,
          voiceScript: voiceMsg,
          slot: 'evening',
          lang: activeLang,
        }).catch(() => { });
        if (settings?.voice_enabled !== false && voiceMsg) {
          setSpeakingTelugu(true);
          speakCoachText(voiceMsg, activeLang, settings?.voice_rate, () => setSpeakingTelugu(false));
        }
        setCoachPopup({
          kind: 'relief',
          slot: 'evening',
          title: alertInfo.title || 'Pain-Relief Suggestion',
          bodyEn: alertInfo.message,
          bodyTe: isTe ? msgTe : undefined,
          actionPlan: res.data?.eveningPlan,
          actionLabel: 'Start Relief Workout',
        });
      }
      if (cleanPains.length) {
        await updateProfile({ concerns: cleanPains });
      }
      homePlanCache = null;
      useAppStore.getState().bumpCatalog();
      await load(true);
    } catch {
      Alert.alert('Saved locally', 'Your check-in has been applied.');
      setCheckinModalOpen(false);
    } finally {
      setSavingCheckin(false);
    }
  };

  const submitDayFeedback = async () => {
    setSavingFeedback(true);
    try {
      const cleanPains = fbPains.filter((p) => !/^no pain$/i.test(p));
      const res = await aiApi.dayFeedback({
        feeling: fbFeeling,
        pains: cleanPains,
        issueNote: fbNote.trim() || undefined,
      });
      setFeedbackModalOpen(false);
      if (cleanPains.length) {
        await updateProfile({ concerns: cleanPains });
      }
      homePlanCache = null;
      useAppStore.getState().bumpCatalog();
      Alert.alert(`Day ${res.data?.nextDayNumber || 2} Updated`, res.data?.message || 'Tomorrow’s Home exercises are adapted for you.');
      await load(true);
    } catch {
      setFeedbackModalOpen(false);
    } finally {
      setSavingFeedback(false);
    }
  };

  const applySuggestedReminderTimes = async () => {
    const sug = weeklyReport?.suggestedSchedule;
    if (!sug) return;
    setApplyingSchedule(true);
    try {
      const cur = await loadDailyAiSchedule();
      const nextSched = await saveDailyAiSchedule({
        ...cur,
        morningEnabled: true,
        morningTime: sug.morningTime || cur.morningTime,
        afternoonEnabled: !!sug.afternoonEnabled,
        afternoonTime: sug.afternoonTime || '14:00',
        eveningEnabled: true,
        eveningTime: sug.eveningTime || cur.eveningTime,
      });
      const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
      const isTe = activeLang === 'te';
      const reportScript = isTe ? weeklyReport?.reportTe : weeklyReport?.reportEn;
      await updateSettings({
        morning_time: nextSched.morningTime,
        afternoon_enabled: nextSched.afternoonEnabled ? 1 : 0,
        afternoon_time: nextSched.afternoonTime,
        evening_time: nextSched.eveningTime,
        preferred_voice_lang: activeLang,
      } as any);
      await syncDailyAiCoach({ scheduleOverride: nextSched, syncServerSlots: true });
      if (settings?.voice_enabled !== false && reportScript) {
        speakCoachText(reportScript, activeLang, settings?.voice_rate);
      }
      Alert.alert(
        'Voice Reminders Updated',
        `Synced ${isTe ? 'Telugu' : 'Smart'} voice reminders (${nextSched.morningTime}${nextSched.afternoonEnabled ? `, ${nextSched.afternoonTime}` : ''}, ${nextSched.eveningTime}).`
      );
      setWeeklyModalOpen(false);
    } finally {
      setApplyingSchedule(false);
    }
  };

  // --- Week Strip Computations ---
  const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const nowDate = new Date();
  const todayIndex = nowDate.getDay();
  const startDay = Math.max(0, DAY_NAMES.indexOf(String(profile.firstDayOfWeek || 'SUNDAY').slice(0, 3).toUpperCase()));
  const todayOffset = (todayIndex - startDay + 7) % 7;
  const weekStart = new Date(nowDate);
  weekStart.setDate(nowDate.getDate() - todayOffset);
  const trainingDays = profile.weeklyDays || 7;
  const doneDates = new Set(
    calendarDays.filter((d: any) => Number(d.sessions) > 0).map((d: any) => String(d.activity_date || '').slice(0, 10))
  );
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + i);
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    return {
      key: i,
      date: day.getDate(),
      isToday: i === todayOffset,
      done: doneDates.has(iso),
    };
  });
  const doneDays = week.filter((d) => d.done).length;

  const displayName = user?.display_name || profile?.name || 'Athlete';
  const activePains = normalizePainList(profile.concerns);
  const bmiProfile = computeBmiProfile(profile.weightKg || settings?.weight_kg, profile.heightCm || settings?.height_cm);
  const effectivePerf = perf || computeLocalPerformanceProgression(
    bmiProfile, profile.concerns, todayAct.count, todayAct.calories
  );

  const heroPlan = homeFeed?.heroPlan;
  const dailyCards: any[] = Array.isArray(homeFeed?.dailyCards) ? homeFeed.dailyCards : [];
  const eveningCardPlan = dailyCards.find((c) => c.key === 'evening')?.plan;
  const dayNum = Number(homeFeed?.dayNumber || effectivePerf.dayNumber || 1);
  const isReliefHero = !!(homeFeed?.reliefAlert?.showAlert || coachState?.reliefAlert?.showAlert);

  // Body Focus list: strictly show workouts matching ONLY the selected focusArea tab
  const focusColumns = useMemo(() => {
    const catSections = personalizedCat?.sections;
    const catBodyMap = catSections?.bodyFocusWorkouts || {};
    const goalKey = String(personalizedCat?.filterProfile?.goal || profile.goal || settings?.main_goal || 'keep_fit').toLowerCase();
    const excludeKws: string[] = Array.isArray(personalizedCat?.filterProfile?.excludeKeywords)
      ? personalizedCat.filterProfile.excludeKeywords
      : [];
    const targetCat = normalizeCategory(focusArea);
    const wantStretch = focusArea === 'Stretch';
    const safeMatch = (item: { name?: string; code?: string; category?: string }) => {
      const t = String(item.name || '').toLowerCase();
      if (!wantStretch && isStretchWorkout(t, item.category)) return false;
      if (excludeKws.some((kw) => kw && t.includes(kw.toLowerCase()))) return false;
      if (goalKey.includes('muscle') && /lose belly|fat burn|man boobs|weight loss/i.test(t)) return false;
      if ((goalKey.includes('lose') || goalKey.includes('fat')) && /bigger arms|chest mass|bulk|mass gain/i.test(t)) return false;
      return matchesCategoryFilter(item, targetCat);
    };

    const rawDbPlans = Array.isArray(catBodyMap[focusArea]) ? catBodyMap[focusArea] : [];
    const strictDbPlans = rawDbPlans.filter((p: any) => safeMatch({ name: p.name, code: p.code, category: p.category || targetCat }));

    let selectedItems: any[] = [];
    if (strictDbPlans.length) {
      selectedItems = strictDbPlans.slice(0, 6).map((p: any) => ({
        name: p.name,
        meta: `${p.minutes || 12} mins · ${p.totalExercises || 8} Exercises`,
        level: Number(p.levelNum || 1),
        planId: p.id,
        planCode: p.code,
      }));
    } else if (Array.isArray(personalizedCat?.filteredPlans) && personalizedCat.filteredPlans.length) {
      const fromFiltered = personalizedCat.filteredPlans
        .filter((p: any) => safeMatch(p))
        .slice(0, 6);
      selectedItems = fromFiltered.map((p: any) => ({
        name: p.name,
        meta: `${p.minutes || 12} mins · ${p.totalExercises || 8} Exercises`,
        level: Number(p.levelNum || 1),
        planId: p.id,
        planCode: p.code,
      }));
    } else {
      const sampleSource = wantStretch
        ? STRETCH_WORKOUTS
        : (BODY_FOCUS_WORKOUTS[focusArea] || []);
      selectedItems = sampleSource
        .filter((it: any) => isExerciseSafeForHealth(it.name || '', activePains, bmiProfile.category) && safeMatch({ name: it.name, category: wantStretch ? 'stretch' : targetCat }))
        .slice(0, 6);
    }
    if (!selectedItems.length) {
      return [];
    }
    const cols: Array<{ area: string; items: any[] }> = [];
    for (let i = 0; i < selectedItems.length; i += 3) {
      cols.push({ area: focusArea, items: selectedItems.slice(i, i + 3) });
    }
    return cols;
  }, [focusArea, personalizedCat, profile.goal, settings?.main_goal, activePains, bmiProfile.category]);

  // Popular Goals 3-row cards ordered cleanly by active goal tab & user's AI filter profile
  const orderedGoalCards = useMemo(() => {
    const goalCat = goalTab === 'Build Muscle' ? 'arms' : goalTab === 'Burn Fat' ? 'hiit' : 'full_body';
    const rawGoalPlans = Array.isArray(personalizedCat?.sections?.popularGoals) && personalizedCat.sections.popularGoals.length
      ? personalizedCat.sections.popularGoals
      : Array.isArray(personalizedCat?.filteredPlans) && personalizedCat.filteredPlans.length
        ? personalizedCat.filteredPlans
        : null;
    if (rawGoalPlans) {
      const rx = goalTab === 'Build Muscle'
        ? /arm|chest|abs|leg|muscle|strength|sculpt/i
        : goalTab === 'Burn Fat'
          ? /fat|burn|hiit|tabata|belly|full body/i
          : /full body|fit|core|mobility|stretch|morning/i;
      const tabFiltered = rawGoalPlans.filter((p: any) => rx.test(`${p.name || ''} ${p.category || ''}`));
      const picked = (tabFiltered.length ? tabFiltered : rawGoalPlans).slice(0, 4);
      return [{
        goal: goalTab,
        category: goalCat,
        items: picked.map((p: any) => ({
          title: p.name,
          meta: `${p.minutes || 14} min · ${p.level || 'Matched'}`,
          planId: p.id,
          planCode: p.code,
        })),
      }];
    }
    const first = POPULAR_GOAL_CARDS.find((g) => g.goal === goalTab);
    const list = first ? [first, ...POPULAR_GOAL_CARDS.filter((g) => g.goal !== goalTab)] : POPULAR_GOAL_CARDS;
    return list.map((g) => ({
      ...g,
      category: g.goal === 'Build Muscle' ? 'arms' : g.goal === 'Burn Fat' ? 'hiit' : 'full_body',
    }));
  }, [goalTab, personalizedCat?.sections?.popularGoals, personalizedCat?.filteredPlans]);

  // Just For You 2-row horizontal columns (strictly filtered for signed-in user)
  const justForYouColumns = useMemo(() => {
    const pool: Array<{ title: string; meta: string; onPress: () => void }> = [];
    const customList: any[] = Array.isArray(homeFeed?.personalizedExercises) ? homeFeed.personalizedExercises : [];
    const catalogExList: any[] = Array.isArray(personalizedCat?.sections?.justForYouExercises)
      ? personalizedCat.sections.justForYouExercises
      : [];
    const combined = customList.length ? customList : catalogExList;
    if (combined.length) {
      pool.push(...combined.slice(0, 6).map((ex) => ({
        title: String(ex.name || 'Custom Move'),
        meta: `${Math.max(1, Math.round((Number(ex.time_sec || 30)) / 60 * 8))} min · ${String(profile.pushupLevel || 'Matched').replace(/^./, (c) => c.toUpperCase())}`,
        onPress: () => nav.navigate('ExerciseDetail', {
          exerciseId: ex.exercise_id ? Number(ex.exercise_id) : ex.id ? Number(ex.id) : undefined,
          actionId: Number(ex.action_id ?? 15),
          name: ex.name,
          lottiePath: ex.lottie_path || null,
        }),
      })));
    }
    const goalKey = String(personalizedCat?.filterProfile?.goal || profile.goal || 'keep_fit').toLowerCase();
    for (const j of JUST_FOR_YOU) {
      if (pool.length >= 6) break;
      const t = j.name.toLowerCase();
      if (goalKey.includes('muscle') && /belly|fat|slimming|man boobs/i.test(t)) continue;
      if (goalKey.includes('lose') && /bigger arms|mass|bulk/i.test(t)) continue;
      if (!isExerciseSafeForHealth(t, activePains, bmiProfile.category)) continue;
      pool.push({
        title: j.name,
        meta: `${j.meta.split('·')[0].trim()} · ${j.tag || 'Beginner'}`,
        onPress: () => openWorkoutOrCatalog(nav, j.name, j.tag || 'full_body'),
      });
    }
    const cols: Array<typeof pool> = [];
    for (let i = 0; i < pool.length; i += 2) {
      cols.push(pool.slice(i, i + 2));
    }
    return cols;
  }, [homeFeed?.personalizedExercises, profile.pushupLevel, nav]);

  // Quick search results when typing in top Search bar (personalized DB plans first, health-safe always)
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const persList: any[] = Array.isArray(personalizedCat?.filteredPlans) ? personalizedCat.filteredPlans : [];
    if (persList.length) {
      const seen = new Set<string>();
      const out: Array<{ title: string; meta: string; category?: string; planId?: number; planCode?: string }> = [];
      for (const p of persList) {
        const hay = `${p.name || ''} ${p.category || ''}`.toLowerCase();
        if (!hay.includes(q)) continue;
        const key = String(p.name || '').toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({
          title: p.name,
          meta: `${p.minutes || 10} min · ${p.level || 'Matched'}`,
          category: p.category,
          planId: p.id,
          planCode: p.code,
        });
        if (out.length >= 6) break;
      }
      if (out.length) return out;
    }
    const allSamples: Array<{ title: string; meta: string; category?: string }> = [];
    Object.entries(BODY_FOCUS_WORKOUTS).forEach(([area, list]) => {
      list.forEach((it) => allSamples.push({ title: it.name, meta: it.meta, category: area }));
    });
    STRETCH_WORKOUTS.forEach((it) => allSamples.push({ title: it.name, meta: it.meta, category: 'stretch' }));
    JUST_FOR_YOU.forEach((it) => allSamples.push({ title: it.name, meta: it.meta, category: it.tag }));
    return allSamples
      .filter((x) => `${x.title} ${x.meta}`.toLowerCase().includes(q) && isExerciseSafeForHealth(x.title, activePains, bmiProfile.category))
      .slice(0, 6);
  }, [searchQuery, personalizedCat?.filteredPlans, activePains, bmiProfile.category]);

  const targetAreaLabel = profile.focusAreas?.length ? profile.focusAreas[0] : 'Full Body';
  const heroLevelLabel = String(profile.pushupLevel || 'Beginner').replace(/^./, (c) => c.toUpperCase());

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} tintColor="#EF4444" />}
      >
        <ScreenEnter>
          {/* 1. Top Header Bar */}
          <View style={styles.topBar}>
            <Text style={styles.appTitle}>HOME WORKOUT</Text>
            <View style={styles.topActions}>
              <TouchableOpacity
                style={styles.streakIconBtn}
                onPress={() => isPro ? setCheckinModalOpen(true) : setCalOpen(true)}
                activeOpacity={0.8}
              >
                <Icon name="flame" size={23} color="#FF4B5C" />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.proPill, isPro && styles.proPillActive]}
                onPress={() => nav.navigate('Pro')}
                activeOpacity={0.85}
              >
                <Icon name="crown" size={14} color={isPro ? '#FBBF24' : '#FDE047'} />
                <Text style={[styles.proPillText, isPro && styles.proPillTextActive]}>{isPro ? 'V_BUILD_PRO ✓' : 'V_BUILD_PRO'}</Text>
              </TouchableOpacity>
            </View>
          </View>

          {/* 2. Search Bar */}
          <View style={styles.searchPill}>
            <Icon name="search" size={18} color="#71717A" />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search workouts, plans..."
              placeholderTextColor="#71717A"
              style={styles.searchInput}
              returnKeyType="search"
            />
            {!!searchQuery && (
              <TouchableOpacity onPress={() => setSearchQuery('')}>
                <Icon name="close" size={16} color="#71717A" />
              </TouchableOpacity>
            )}
          </View>

          {!!searchQuery.trim() && (
            <View style={styles.searchResultBox}>
              {searchResults.length ? searchResults.map((r: any, i) => (
                <TouchableOpacity
                  key={`${r.title}-${i}`}
                  style={styles.searchResultRow}
                  onPress={() => r.planId
                    ? nav.navigate('WorkoutDetail', { planId: r.planId, planCode: r.planCode })
                    : openWorkoutOrCatalog(nav, r.title, r.category)}
                >
                  <Image source={coverForTitle(r.title, i)} style={styles.searchThumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.searchRowTitle} numberOfLines={1}>{r.title}</Text>
                    <Text style={styles.searchRowMeta}>{r.meta}</Text>
                  </View>
                  <Icon name="chevron" size={15} color="#9CA3AF" />
                </TouchableOpacity>
              )) : (
                <TouchableOpacity style={styles.searchEmptyRow} onPress={() => openDiscoverWith({ category: '' })}>
                  <Text style={styles.searchRowMeta}>Search &ldquo;{searchQuery}&rdquo; in Discover →</Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* 3. Weekly Goal Card */}
          <View style={styles.weeklyCard}>
            <View style={styles.weeklyTopRow}>
              <Text style={styles.weeklyTitle}>Weekly Goal</Text>
              <TouchableOpacity style={styles.weeklyCountBtn} onPress={() => setCalOpen(true)}>
                <Text style={styles.weeklyCountBlue}>{doneDays}</Text>
                <Text style={styles.weeklyCountTotal}>/{trainingDays}</Text>
                <Icon name="pencil" size={13} color="#A1A1AA" />
              </TouchableOpacity>
            </View>
            <View style={styles.weeklyDaysRow}>
              {week.map((d) => (
                <TouchableOpacity
                  key={d.key}
                  onPress={() => setCalOpen(true)}
                  style={[
                    styles.weekDayCircle,
                    d.done && styles.weekDayDone,
                    d.isToday && styles.weekDayToday,
                  ]}
                >
                  <Text
                    style={[
                      styles.weekDayNum,
                      d.done && styles.weekDayNumDone,
                      d.isToday && styles.weekDayNumToday,
                    ]}
                  >
                    {d.date}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
            {/* Weekly card kept pure cleanly — no cluttered rows inside */}
          </View>

          {/* Compact Smart Coach Bar directly beneath Weekly Goal */}
          <View style={styles.coachQuickBar}>
            <TouchableOpacity
              style={styles.coachQuickPill}
              onPress={() => isPro ? setCheckinModalOpen(true) : nav.navigate('Pro')}
            >
              <Icon name={isPro ? 'heartPulse' : 'lock'} size={12} color={isPro ? '#EF4444' : '#F59E0B'} />
              <Text style={styles.coachQuickText}>Check-In</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.coachQuickPill}
              onPress={() => isPro ? setWeeklyModalOpen(true) : nav.navigate('Pro')}
            >
              <Icon name={isPro ? 'clock' : 'lock'} size={12} color={isPro ? '#EF4444' : '#F59E0B'} />
              <Text style={styles.coachQuickText}>Habit</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.coachQuickPill} onPress={() => setHealthModalOpen(true)}>
              <Icon name="user" size={12} color="#EF4444" />
              <Text style={styles.coachQuickText}>{activePains.length ? activePains[0] : 'Health'}</Text>
            </TouchableOpacity>
            {!!(coachState?.friendlyMessageEn || coachState?.friendlyMessageTe) && (() => {
              const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
              const isTe = activeLang === 'te';
              const voiceMsg = isTe ? (coachState.friendlyMessageTe || coachState.friendlyMessageEn) : (coachState.friendlyMessageEn || coachState.friendlyMessageTe);
              return (
                <TouchableOpacity
                  style={[styles.coachQuickPill, styles.coachQuickVoice]}
                  onPress={() => {
                    if (!isPro) {
                      nav.navigate('Pro');
                      return;
                    }
                    setCoachPopup({
                      kind: coachState?.missedSlot ? 'missed' : isReliefHero ? 'relief' : 'missed',
                      slot: coachState?.missedSlot || 'evening',
                      title: coachState?.missedSlot ? 'Voice Reminder Alert' : `${displayName}'s Daily Coach`,
                      bodyEn: coachState.friendlyMessageEn,
                      bodyTe: isTe ? coachState.friendlyMessageTe : undefined,
                      actionPlan: heroPlan,
                      actionLabel: isReliefHero ? 'Start Relief' : 'Start Session',
                    });
                    if (!speakingTelugu && voiceMsg) {
                      setSpeakingTelugu(true);
                      speakCoachText(voiceMsg, activeLang, settings?.voice_rate, () => setSpeakingTelugu(false));
                    }
                  }}
                >
                  <Icon name={isPro ? 'volume' : 'lock'} size={12} color="#FFFFFF" />
                  <Text style={styles.coachQuickVoiceText}>{isTe ? 'తెలుగు' : 'Voice'}</Text>
                </TouchableOpacity>
              );
            })()}
          </View>

          {/* Missed Morning / Evening Motivation Banner (Language-Aware) */}
          {!!coachState?.missedSlot && (() => {
            const activeLang = lang === 'te' ? 'te' : (lang || 'en');
            const isTe = activeLang === 'te';
            const msg = isTe ? (coachState.friendlyMessageTe || coachState.friendlyMessageEn) : coachState.friendlyMessageEn;
            const quote = isTe ? (coachState.motivationalQuoteTe || coachState.motivationalQuote) : (coachState.motivationalQuoteEn || coachState.motivationalQuote);
            return (
              <View style={styles.missedBannerCard}>
                <View style={styles.missedBannerHead}>
                  <Icon name="bell" size={15} color="#EF4444" />
                  <Text style={styles.missedBannerKicker}>
                    {coachState.missedSlot === 'morning'
                      ? (isTe ? 'ఉదయం వర్కౌట్ మిస్ అయ్యారు' : "MISSED TODAY'S MORNING WORKOUT")
                      : (isTe ? 'సాయంత్రం వర్కౌట్ మిస్ అవుతున్నారు' : "MISSED TODAY'S EVENING WORKOUT")}
                  </Text>
                  <TouchableOpacity
                    onPress={() => speakCoachText(`${msg} ${quote || ''}`, activeLang, settings?.voice_rate)}
                    style={styles.missedSpeakMini}
                  >
                    <Icon name="volume" size={13} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
                <Text style={styles.missedBannerBody}>{msg}</Text>
                {!!quote && (
                  <View style={styles.missedQuoteBox}>
                    <Text style={styles.missedQuoteText}>“{quote}”</Text>
                  </View>
                )}
                <TouchableOpacity
                  style={styles.missedStartBtn}
                  onPress={() => heroPlan ? playWorkoutPlan(heroPlan) : openDiscoverWith({ category: '' })}
                >
                  <Text style={styles.missedStartBtnText}>{isTe ? 'ఇప్పుడే ప్రారంభించండి' : 'Start Quick Workout Now'}</Text>
                  <Icon name="arrowRight" size={14} color="#FFFFFF" />
                </TouchableOpacity>
              </View>
            );
          })()}

          {/* 4. Challenge Section + Personalized Red Hero Card */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>Challenge</Text>
            <TouchableOpacity style={styles.moreLinkBtn} onPress={() => openDiscoverWith({ category: 'challenge' })}>
              <Text style={styles.moreLinkText}>More</Text>
              <Icon name="chevron" size={15} color="#EF4444" />
            </TouchableOpacity>
          </View>

          {aiLoading && !heroPlan ? (
            <View style={styles.loadingCard}>
              <ActivityIndicator color="#EF4444" size="large" />
              <Text style={styles.loadingText}>Building {displayName}&apos;s personalized challenge...</Text>
            </View>
          ) : (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              decelerationRate="fast"
              contentContainerStyle={styles.challengeCarousel}
            >
              {/* Card 1: User's Personalized Challenge */}
              <View style={styles.challengeOuter}>
                <View style={styles.customBadge}>
                  <Text style={styles.customBadgeText}>CUSTOMIZED FOR YOU</Text>
                </View>
                <GradientBox colors={['#E50914', '#8B0710']} radius={20} style={styles.challengeCard}>
                  <Image
                    source={profile.gender === 'female' ? WORKOUT_COVERS.heroBodyF : WORKOUT_COVERS.goalMuscleCutout}
                    resizeMode="contain"
                    style={styles.challengeAthleteImg}
                  />
                  <TouchableOpacity
                    activeOpacity={0.95}
                    onPress={() => playWorkoutPlan(heroPlan)}
                    style={styles.challengeContent}
                  >
                    <View style={styles.challengeTitleRow}>
                      <Text style={styles.challengeTitle} numberOfLines={2}>
                        {String(heroPlan?.title || 'FULL BODY FAT BURN').toUpperCase()}
                      </Text>
                      <View style={styles.titleArrowCircle}>
                        <Icon name="chevron" size={12} color="#E50914" />
                      </View>
                    </View>

                    <View style={styles.challengeMetricsGrid}>
                      <View style={styles.metricCell}>
                        <View style={styles.metricIconBox}><Icon name="calendar" size={15} color="#FFFFFF" /></View>
                        <View>
                          <Text style={styles.metricValue}>
                            {heroPlan?.durationMin ? `${heroPlan.durationMin} Min` : '8-23 Min'}
                          </Text>
                          <Text style={styles.metricLabel}>Daily Time</Text>
                        </View>
                      </View>
                      <View style={styles.metricCell}>
                        <View style={styles.metricIconBox}><Icon name="barChart" size={15} color="#FFFFFF" /></View>
                        <View>
                          <Text style={styles.metricValue}>{heroLevelLabel}</Text>
                          <Text style={styles.metricLabel}>Level</Text>
                        </View>
                      </View>
                      <View style={styles.metricCell}>
                        <View style={styles.metricIconBox}><Icon name="target" size={15} color="#FFFFFF" /></View>
                        <View>
                          <Text style={styles.metricValue}>{targetAreaLabel}</Text>
                          <Text style={styles.metricLabel}>Target area</Text>
                        </View>
                      </View>
                      <View style={styles.metricCell}>
                        <View style={styles.metricIconBox}><Icon name="check" size={15} color="#FFFFFF" /></View>
                        <View>
                          <Text style={styles.metricValue}>No Equipment</Text>
                          <Text style={styles.metricLabel}>Equipment</Text>
                        </View>
                      </View>
                    </View>

                    <View style={styles.challengeCtaPill}>
                      <Text style={styles.challengeCtaText}>START DAY {dayNum}</Text>
                      <View style={styles.ctaArrowCircle}>
                        <Icon name="arrowRight" size={13} color="#FFFFFF" />
                      </View>
                    </View>
                  </TouchableOpacity>
                </GradientBox>
              </View>

              {/* Card 2: Extra PRO Workouts (Hidden until payment clears; shown filtered by health once PRO active) */}
              {(() => {
                const proLockedCnt = Number(personalizedCat?.proLockedCount || 0);
                const secondDb = personalizedCat?.sections?.challenges?.[1] || personalizedCat?.sections?.heroChallenge;
                const secondTitle = isPro
                  ? (eveningCardPlan?.title || secondDb?.name || 'PRO FULL BODY CHALLENGE')
                  : 'UNLOCK V_BUILD_PRO';
                const secondSub = isPro
                  ? (eveningCardPlan?.summary || secondDb?.description || personalizedCat?.filterProfile?.coachingSummary || 'Tailored progression matched to your saved health & lifestyle Q&A.')
                  : `Complete payment to unlock ${proLockedCnt > 0 ? proLockedCnt : 'all extra'} PRO workouts filtered strictly for ${displayName}'s health profile across every page.`;
                const secondKicker = isPro
                  ? (secondDb?.level ? `${String(secondDb.level).toUpperCase()} · V_BUILD_PRO ACTIVE` : 'V_BUILD_PRO SESSION')
                  : 'EXTRA PRO WORKOUTS';
                return (
                  <View style={[styles.challengeOuter, { paddingTop: 12 }]}>
                    <GradientBox colors={['#B91C1C', '#68050C']} radius={20} style={styles.challengeCard}>
                      <TouchableOpacity
                        activeOpacity={0.95}
                        onPress={() => {
                          if (!isPro) { nav.navigate('Pro'); return; }
                          if (eveningCardPlan) playWorkoutPlan(eveningCardPlan);
                          else if (secondDb?.id) nav.navigate('WorkoutDetail', { planId: secondDb.id, planCode: secondDb.code });
                          else openDiscoverWith({ category: 'challenge' });
                        }}
                        style={styles.challengeContent}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                          <Text style={styles.secondCardKicker}>{secondKicker}</Text>
                          {!isPro && (
                            <View style={styles.proCardLockPill}>
                              <Icon name="lock" size={10} color="#F59E0B" />
                              <Text style={styles.proCardLockText}>V_BUILD_PRO</Text>
                            </View>
                          )}
                        </View>
                        <Text style={styles.challengeTitle} numberOfLines={2}>
                          {String(secondTitle).toUpperCase()}
                        </Text>
                        <Text style={styles.secondCardSub} numberOfLines={3}>
                          {secondSub}
                        </Text>
                        <View style={[styles.challengeCtaPill, !isPro && styles.challengeCtaPro, { marginTop: 22 }]}>
                          <Text style={[styles.challengeCtaText, !isPro && styles.challengeCtaProText]}>{isPro ? 'START' : 'UNLOCK V_BUILD_PRO'}</Text>
                          <View style={[styles.ctaArrowCircle, !isPro && styles.ctaArrowCirclePro]}>
                            <Icon name={isPro ? 'arrowRight' : 'lock'} size={13} color="#FFFFFF" />
                          </View>
                        </View>
                      </TouchableOpacity>
                    </GradientBox>
                  </View>
                );
              })()}
            </ScrollView>
          )}

          {/* 5. Body Focus Section (Tabs Ordered by User's AI Profile) */}
          <Text style={[styles.sectionHeading, styles.padH, { marginTop: 22, marginBottom: 12 }]}>Body Focus</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipTabsRow}>
            {(personalizedCat?.sections?.bodyFocusTabs?.length ? personalizedCat.sections.bodyFocusTabs : BODY_FOCUS_TABS).map((area: string) => {
              const active = focusArea === area;
              return (
                <TouchableOpacity
                  key={area}
                  onPress={() => setFocusArea(area)}
                  style={[styles.focusTab, active && styles.focusTabActive]}
                >
                  <Text style={[styles.focusTabText, active && styles.focusTabTextActive]}>{area}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peekColsWrap}>
            {focusColumns.length ? focusColumns.map((col) => (
              <View key={col.area} style={styles.peekCol}>
                {col.items.map((item: any, idx: number) => (
                  <TouchableOpacity
                    key={`${col.area}-${item.name}-${idx}`}
                    style={styles.workoutListRow}
                    onPress={() => item.planId
                      ? nav.navigate('WorkoutDetail', { planId: item.planId, planCode: item.planCode })
                      : openWorkoutOrCatalog(nav, item.name, col.area)}
                  >
                    <Image source={coverForTitle(`${col.area} ${item.name}`, idx)} style={styles.listThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listTitle} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.listMeta}>{item.meta}</Text>
                      <IntensityBolts level={item.level || idx + 1} />
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            )) : (
              <View style={styles.emptyFocusBox}>
                <Text style={styles.emptyFocusTitle}>No {focusArea}-only workouts for your current health &amp; goal filter.</Text>
                <TouchableOpacity style={styles.emptyFocusBtn} onPress={() => openDiscoverWith({ category: normalizeCategory(focusArea) })}>
                  <Text style={styles.emptyFocusBtnText}>Browse Matched Plans</Text>
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>

          {/* 6. Two-Row Quick Filter Chips */}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickGridOuter}>
            <View style={styles.quickGridRows}>
              {[0, 4].map((offset) => (
                <View key={offset} style={styles.quickGridRow}>
                  {QUICK_FILTER_CHIPS.slice(offset, offset + 4).map((q) => {
                    const lockedQuick = q.action === 'checkin' && !isPro;
                    return (
                      <TouchableOpacity
                        key={q.label}
                        style={styles.quickFilterChip}
                        onPress={() => {
                          if (q.action === 'checkin') {
                            if (!isPro) { nav.navigate('Pro'); return; }
                            setCheckinModalOpen(true);
                          } else {
                            openDiscoverWith({ category: q.category, level: q.level, minMinutes: q.minMinutes });
                          }
                        }}
                      >
                        <Icon name={lockedQuick ? 'lock' : q.icon} size={15} color={lockedQuick ? '#F59E0B' : '#EF4444'} />
                        <Text style={styles.quickFilterText}>{q.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ))}
            </View>
          </ScrollView>

          {/* 7. Custom Workout Banner (V_BUILD_PRO gated) */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>Custom Workout</Text>
            {!isPro && (
              <TouchableOpacity style={styles.proCardLockPill} onPress={() => nav.navigate('Pro')}>
                <Icon name="lock" size={10} color="#F59E0B" />
                <Text style={styles.proCardLockText}>V_BUILD_PRO</Text>
              </TouchableOpacity>
            )}
          </View>
          <TouchableOpacity
            activeOpacity={0.92}
            onPress={() => isPro ? nav.navigate('CustomWorkoutBuilder') : nav.navigate('Pro')}
          >
            <GradientBox colors={['#E50914', '#8B0710']} radius={20} style={styles.customBanner}>
              <View style={{ flex: 1 }}>
                <Text style={styles.customBannerTitle}>CREATE{'\n'}YOUR OWN</Text>
                <View style={styles.goPillWhite}>
                  <Text style={styles.goPillBlueText}>{isPro ? 'GO' : 'PRO'}</Text>
                </View>
              </View>
              <View style={styles.customGlassWrap}>
                <View style={styles.customGlassBack} />
                <View style={styles.customGlassFront}>
                  <Icon name={isPro ? 'pencil' : 'lock'} size={26} color="#FFFFFF" />
                </View>
              </View>
            </GradientBox>
          </TouchableOpacity>

          {/* 8. Personalized Recommended Banner */}
          <Text style={[styles.sectionHeading, styles.padH, { marginTop: 24, marginBottom: 12 }]}>Recommended For {displayName}</Text>
          {(() => {
            const fp = personalizedCat?.filterProfile;
            const recPlan = personalizedCat?.sections?.heroChallenge || personalizedCat?.sections?.picksForYou?.[0];
            const filteredCount = personalizedCat?.filteredPlans?.length;
            return (
              <TouchableOpacity
                activeOpacity={0.92}
                style={styles.recommendedBanner}
                onPress={() => recPlan?.id
                  ? nav.navigate('WorkoutDetail', { planId: recPlan.id, planCode: recPlan.code })
                  : openDiscoverWith({ category: '' })}
              >
                <Image source={WORKOUT_COVERS.discover1} resizeMode="cover" style={styles.recFullImg} />
                <PhotoScrim direction="left" color="#8B0710" maxOpacity={0.95} />
                <View style={styles.recCopy}>
                  <Text style={styles.recTitle} numberOfLines={2}>
                    {String(fp?.goal === 'build_muscle' ? 'MUSCLE &\nSTRENGTH' : fp?.goal === 'lose_weight' ? 'FAT BURN &\nCARDIO' : 'PERSONALIZED\nFITNESS').toUpperCase()}
                  </Text>
                  <Text style={styles.recSub} numberOfLines={2}>
                    {fp?.nutritionAdvice || fp?.coachingSummary || 'Tailored directly from your health, eating & sleep answers'}
                  </Text>
                  <View style={styles.recPill}>
                    <Text style={styles.recPillText}>
                      {filteredCount ? `${filteredCount} Matched Workouts` : 'View Matched'}
                    </Text>
                  </View>
                </View>
              </TouchableOpacity>
            );
          })()}

          {/* 9. Just For You (2-Row Peeking Columns) */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>Just For You</Text>
            <TouchableOpacity style={styles.moreLinkBtn} onPress={() => openDiscoverWith({ category: '' })}>
              <Text style={styles.moreLinkText}>More</Text>
              <Icon name="chevron" size={15} color="#EF4444" />
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peekColsWrap}>
            {justForYouColumns.map((col, ci) => (
              <View key={ci} style={styles.peekCol}>
                {col.map((it, ri) => (
                  <TouchableOpacity key={`${it.title}-${ri}`} style={styles.workoutListRow} onPress={it.onPress}>
                    <Image source={coverForTitle(it.title, ci * 2 + ri)} style={styles.listThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listTitle} numberOfLines={1}>{it.title}</Text>
                      <Text style={styles.listMeta}>{it.meta}</Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </View>
            ))}
          </ScrollView>

          {/* 10. Stretch & Warm Up (User-Filtered) */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>Stretch &amp; Warm Up</Text>
            <TouchableOpacity style={styles.moreLinkBtn} onPress={() => openDiscoverWith({ category: 'stretch' })}>
              <Text style={styles.moreLinkText}>More</Text>
              <Icon name="chevron" size={15} color="#EF4444" />
            </TouchableOpacity>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stretchScroll}>
            {(personalizedCat?.sections?.stretchPlans?.length
              ? personalizedCat.sections.stretchPlans.map((p: any, idx: number) => ({
                title: p.name,
                category: 'stretch',
                planId: p.id,
                planCode: p.code,
                image: coverForTitle(p.name, idx),
              }))
              : STRETCH_CARDS
            ).map((card: any) => (
              <TouchableOpacity
                key={card.title}
                activeOpacity={0.9}
                style={styles.stretchCard}
                onPress={() => card.planId
                  ? nav.navigate('WorkoutDetail', { planId: card.planId, planCode: card.planCode })
                  : openWorkoutOrCatalog(nav, card.title, card.category)}
              >
                <Image source={card.image} resizeMode="cover" style={styles.stretchImg} />
                <PhotoScrim direction="bottom" maxOpacity={0.8} />
                <Text style={styles.stretchTitle} numberOfLines={1}>{card.title}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>

          {/* 11. Popular Goals (Filtered to User's Active Goal) */}
          <Text style={[styles.sectionHeading, styles.padH, { marginTop: 22, marginBottom: 12 }]}>Goal Match</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipTabsRow}>
            {(personalizedCat?.filterProfile?.goal === 'build_muscle'
              ? ['Build Muscle', 'Keep Fit']
              : personalizedCat?.filterProfile?.goal === 'lose_weight'
                ? ['Burn Fat', 'Keep Fit']
                : POPULAR_GOAL_TABS
            ).map((g) => {
              const active = goalTab === g;
              return (
                <TouchableOpacity
                  key={g}
                  onPress={() => setGoalTab(g)}
                  style={[styles.focusTab, active && styles.focusTabActive]}
                >
                  <Text style={[styles.focusTabText, active && styles.focusTabTextActive]}>{g}</Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.goalCardsWrap}>
            {orderedGoalCards.map((gc) => (
              <View key={gc.goal} style={styles.goalWhiteCard}>
                {gc.items.map((item: any, idx: number) => (
                  <TouchableOpacity
                    key={item.title}
                    style={styles.goalRowItem}
                    onPress={() => item.planId
                      ? nav.navigate('WorkoutDetail', { planId: item.planId, planCode: item.planCode })
                      : openWorkoutOrCatalog(nav, item.title, gc.category)}
                  >
                    <Image source={coverForTitle(item.title, idx)} style={styles.goalRowThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.goalRowTitle} numberOfLines={2}>{item.title}</Text>
                      <Text style={styles.goalRowMeta}>{item.meta}</Text>
                    </View>
                    <View style={styles.goalCircleArrow}>
                      <Icon name="arrowRight" size={13} color="#FFFFFF" />
                    </View>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  style={styles.goalCardMore}
                  onPress={() => openDiscoverWith({ category: gc.category })}
                >
                  <Text style={styles.moreLinkText}>More</Text>
                  <Icon name="chevron" size={14} color="#EF4444" />
                </TouchableOpacity>
              </View>
            ))}
          </ScrollView>

          {/* 12. Dark Explore Collage Banner + Hydration & Tell Us CTA */}
          <TouchableOpacity
            activeOpacity={0.92}
            style={styles.exploreBanner}
            onPress={() => openDiscoverWith({ category: '' })}
          >
            <Image source={WORKOUT_COVERS.discover3} resizeMode="cover" style={styles.exploreBg1} />
            <Image source={WORKOUT_COVERS.comment1} resizeMode="cover" style={styles.exploreBg2} />
            <PhotoScrim direction="left" color="#12070A" maxOpacity={0.86} />
            <View style={styles.exploreInner}>
              <Text style={styles.exploreTitle}>Explore more{'\n'}workouts</Text>
              <View style={styles.exploreGoBtn}>
                <Text style={styles.exploreGoText}>Go</Text>
              </View>
            </View>
          </TouchableOpacity>

          <View style={styles.waterMiniRow}>
            <Icon name="heartPulse" size={15} color="#EF4444" />
            <Text style={styles.waterMiniText}>
              Hydration today: {water.ml} / {water.targetMl} ml
            </Text>
            <TouchableOpacity
              style={styles.waterMiniBtn}
              onPress={async () => {
                const updated = await addHydrationGlass(1, Number(profile.weightKg || settings?.weight_kg || 70));
                setWater(updated);
              }}
            >
              <Text style={styles.waterMiniBtnText}>+250 ml</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.cantFindDividerRow}>
            <View style={styles.hairline} />
            <Text style={styles.cantFindText}>Can&apos;t find what you want?</Text>
            <View style={styles.hairline} />
          </View>
          <TouchableOpacity
            style={styles.tellUsBtn}
            onPress={() => nav.navigate('SuggestFeatures')}
          >
            <Icon name="pencil" size={16} color="#EF4444" />
            <Text style={styles.tellUsBtnText}>Tell us what you need</Text>
          </TouchableOpacity>

          <View style={{ height: 28 }} />
        </ScreenEnter>
      </ScrollView>

      <CalendarModal visible={calOpen} onClose={() => setCalOpen(false)} weeklyDays={trainingDays} firstDayOfWeek={profile.firstDayOfWeek} />

      {/* Centered Clean Popup Alert for Reminder & Pain-Relief (with Telugu Audio) */}
      <Modal visible={!!coachPopup} transparent animationType="fade" onRequestClose={() => { stopCoachSpeech(); setCoachPopup(null); }}>
        <View style={styles.centerBackdrop}>
          <View style={[styles.popupCard, coachPopup?.kind === 'relief' && styles.popupCardRelief]}>
            <View style={styles.popupHead}>
              <View style={[styles.popupBadge, coachPopup?.kind === 'relief' && { backgroundColor: '#3A1115' }]}>
                <Icon
                  name={coachPopup?.kind === 'relief' ? 'heartPulse' : 'bell'}
                  size={20}
                  color={coachPopup?.kind === 'relief' ? '#FF4D5A' : '#EF4444'}
                />
              </View>
              <Text style={styles.popupTitle}>{coachPopup?.title}</Text>
              <TouchableOpacity onPress={() => { stopCoachSpeech(); setCoachPopup(null); }}>
                <Icon name="close" size={20} color="#9CA3AF" />
              </TouchableOpacity>
            </View>
            <Text style={styles.popupBodyEn}>
              {useAppStore.getState().lang === 'te' && coachPopup?.bodyTe ? coachPopup.bodyTe : coachPopup?.bodyEn}
            </Text>
            {!!coachPopup?.quote && (
              <View style={styles.popupTeBox}>
                <Text style={styles.popupTeText}>“{coachPopup.quote}”</Text>
              </View>
            )}
            <View style={styles.popupBtns}>
              {!!(coachPopup?.bodyEn || coachPopup?.bodyTe || coachPopup?.quote) && (() => {
                const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
                const isTe = activeLang === 'te';
                const baseMsg = isTe ? (coachPopup?.bodyTe || coachPopup?.bodyEn) : (coachPopup?.bodyEn || '');
                const speakText = [baseMsg, coachPopup?.quote].filter(Boolean).join('. ');
                if (!speakText) return null;
                return (
                  <TouchableOpacity
                    onPress={() => {
                      if (speakingTelugu) { stopCoachSpeech(); setSpeakingTelugu(false); }
                      else {
                        setSpeakingTelugu(true);
                        speakCoachText(speakText, activeLang, settings?.voice_rate, () => setSpeakingTelugu(false));
                      }
                    }}
                    style={styles.popupVoiceBtn}
                  >
                    <Icon name="volume" size={14} color="#EF4444" />
                    <Text style={styles.popupVoiceText}>
                      {speakingTelugu ? 'Stop Voice' : (isTe ? 'Speak Telugu' : 'Speak Advice')}
                    </Text>
                  </TouchableOpacity>
                );
              })()}
              <TouchableOpacity
                onPress={() => {
                  const target = coachPopup?.actionPlan;
                  stopCoachSpeech();
                  setCoachPopup(null);
                  if (target) playWorkoutPlan(target);
                }}
                style={[styles.popupPrimaryBtn, coachPopup?.kind === 'relief' && { backgroundColor: '#B91C1C' }]}
              >
                <Text style={styles.popupPrimaryText}>{coachPopup?.actionLabel || 'Start Now'}</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Weekly Habit & Optimal Reminder Timing Modal */}
      <Modal visible={weeklyModalOpen} transparent animationType="slide" onRequestClose={() => setWeeklyModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>7-Day Habit &amp; Timing Report</Text>
              <TouchableOpacity onPress={() => setWeeklyModalOpen(false)}>
                <Icon name="close" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              <View style={styles.weekPatternBadge}>
                <Text style={styles.weekPatternText}>
                  {weeklyReport?.habitPattern || 'Tracking your daily routine'}
                </Text>
              </View>
              <Text style={styles.modalHint}>{weeklyReport?.reportEn || 'Open and complete workouts across the week so we can learn your best training times.'}</Text>
              {useAppStore.getState().lang === 'te' && !!weeklyReport?.reportTe && (
                <View style={styles.popupTeBox}>
                  <Text style={styles.popupTeText}>{weeklyReport.reportTe}</Text>
                </View>
              )}
              {!!weeklyReport?.windows && (
                <View style={styles.windowList}>
                  {([
                    { key: 'morning', label: 'Morning (5 AM – 12 PM)' },
                    { key: 'afternoon', label: 'Afternoon (12 PM – 5 PM)' },
                    { key: 'evening', label: 'Evening (5 PM – 11 PM)' },
                  ] as const).map((w) => {
                    const stat = weeklyReport.windows[w.key] || { opens: 0, workouts: 0, avgTime: '--', sharePct: 0 };
                    return (
                      <View key={w.key} style={styles.windowRow}>
                        <View style={styles.windowRowTop}>
                          <Text style={styles.windowLbl}>{w.label}</Text>
                          <Text style={styles.windowTime}>Best: {stat.avgTime}</Text>
                        </View>
                        <View style={styles.windowTrack}>
                          <View style={[styles.windowFill, { width: `${Math.max(stat.sharePct ? 8 : 0, Number(stat.sharePct || 0))}%` }]} />
                        </View>
                        <Text style={styles.windowMeta}>
                          {stat.opens} app opens · {stat.workouts} workouts completed ({stat.sharePct}%)
                        </Text>
                      </View>
                    );
                  })}
                </View>
              )}
            </ScrollView>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
              {(() => {
                const activeLang = useAppStore.getState().lang === 'te' ? 'te' : (useAppStore.getState().lang || 'en');
                const isTe = activeLang === 'te';
                const reportText = isTe ? weeklyReport?.reportTe : weeklyReport?.reportEn;
                if (!reportText) return null;
                return (
                  <TouchableOpacity
                    onPress={() => speakCoachText(reportText, activeLang, settings?.voice_rate)}
                    style={styles.secondarySheetBtn}
                  >
                    <Text style={styles.secondarySheetText}>{isTe ? 'Speak Telugu' : 'Speak Report'}</Text>
                  </TouchableOpacity>
                );
              })()}
              <TouchableOpacity
                onPress={applySuggestedReminderTimes}
                disabled={applyingSchedule || !weeklyReport?.suggestedSchedule}
                style={[styles.modalPrimaryBtn, { flex: 1, marginTop: 0 }]}
              >
                <Text style={styles.modalPrimaryText}>
                  {applyingSchedule ? 'Syncing...' : 'Set Smart Reminder Times'}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Health Condition & Pain Profile Modal */}
      <Modal visible={healthModalOpen} transparent animationType="slide" onRequestClose={() => setHealthModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Health Profile for {displayName}</Text>
              <TouchableOpacity onPress={() => setHealthModalOpen(false)}>
                <Icon name="close" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.modalHint}>
                Smart Coach customizes every exercise on your Home page directly from your health answers.
              </Text>
              <Text style={styles.modalLabel}>Health Condition</Text>
              <View style={styles.modalChips}>
                {HEALTH_CONDITION_OPTIONS.map((c) => {
                  const on = draftHealthConds.includes(c);
                  return (
                    <TouchableOpacity
                      key={c}
                      onPress={() => {
                        if (/^healthy/i.test(c)) setDraftHealthConds([c]);
                        else {
                          const base = draftHealthConds.filter((x) => !/^healthy/i.test(x));
                          setDraftHealthConds(base.includes(c) ? base.filter((x) => x !== c) : [...base, c]);
                        }
                      }}
                      style={[styles.mChip, on && styles.mChipOn]}
                    >
                      <Text style={[styles.mChipText, on && styles.mChipTextOn]}>{c}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.modalLabel}>Any Joint Pain Today?</Text>
              <View style={styles.modalChips}>
                {PAIN_OPTIONS.map((p) => {
                  const on = draftPains.includes(p);
                  return (
                    <TouchableOpacity key={p} onPress={() => setDraftPains(togglePainSelection(draftPains, p))} style={[styles.mChip, on && styles.mChipOn]}>
                      <Text style={[styles.mChipText, on && styles.mChipTextOn]}>{p}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <Text style={styles.modalLabel}>Target Areas</Text>
              <View style={styles.modalChips}>
                {['Full Body', 'Abs', 'Arm', 'Chest', 'Leg'].map((f) => {
                  const on = draftFocus.includes(f);
                  return (
                    <TouchableOpacity
                      key={f}
                      onPress={() => setDraftFocus(on ? draftFocus.filter((x) => x !== f) : [...draftFocus, f])}
                      style={[styles.mChip, on && styles.mChipOn]}
                    >
                      <Text style={[styles.mChipText, on && styles.mChipTextOn]}>{f}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </ScrollView>
            <TouchableOpacity onPress={saveHealthProfile} disabled={savingHealth} style={styles.modalPrimaryBtn}>
              <Text style={styles.modalPrimaryText}>{savingHealth ? 'Building Personal Plan...' : 'Save & Build My Home Plan'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Time-Aware Check-In & AI Condition Feedback Modal */}
      <Modal visible={checkinModalOpen} transparent animationType="slide" onRequestClose={() => setCheckinModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>
                {ciPromptMode === 'morning_pre'
                  ? `Morning Check-In · ${displayName}`
                  : ciPromptMode === 'afternoon'
                    ? `Afternoon Check-In · ${displayName}`
                    : `Evening Check-In · ${displayName}`}
              </Text>
              <TouchableOpacity onPress={() => setCheckinModalOpen(false)}>
                <Icon name="close" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              {ciPromptMode !== 'morning_pre' && (
                <>
                  <Text style={styles.modalLabel}>How much time did you train earlier today?</Text>
                  <View style={styles.modalChips}>
                    {[0, 10, 15, 25].map((m) => (
                      <TouchableOpacity key={m} onPress={() => setCiMinutesDone(m)} style={[styles.mChip, ciMinutesDone === m && styles.mChipOn]}>
                        <Text style={[styles.mChipText, ciMinutesDone === m && styles.mChipTextOn]}>
                          {m === 0 ? 'Missed Earlier' : `${m} min`}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </>
              )}
              <Text style={styles.modalLabel}>How much time can you work out now?</Text>
              <View style={styles.modalChips}>
                {[7, 10, 15, 20, 30].map((m) => (
                  <TouchableOpacity key={m} onPress={() => setCiAvailableMin(m)} style={[styles.mChip, ciAvailableMin === m && styles.mChipOn]}>
                    <Text style={[styles.mChipText, ciAvailableMin === m && styles.mChipTextOn]}>{m} min</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.modalLabel}>How is your energy level?</Text>
              <View style={styles.modalChips}>
                {([
                  { key: 'low' as const, label: 'Low / Tired' },
                  { key: 'medium' as const, label: 'Moderate' },
                  { key: 'high' as const, label: 'High / Fresh' },
                ]).map((e) => (
                  <TouchableOpacity key={e.key} onPress={() => setCiEnergy(e.key)} style={[styles.mChip, ciEnergy === e.key && styles.mChipOn]}>
                    <Text style={[styles.mChipText, ciEnergy === e.key && styles.mChipTextOn]}>{e.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.modalLabel}>Any body pain or condition right now?</Text>
              <View style={styles.modalChips}>
                {PAIN_OPTIONS.map((p) => {
                  const on = ciPains.includes(p);
                  return (
                    <TouchableOpacity key={p} onPress={() => setCiPains(togglePainSelection(ciPains, p))} style={[styles.mChip, on && styles.mChipOn]}>
                      <Text style={[styles.mChipText, on && styles.mChipTextOn]}>{p}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TextInput
                value={ciNote}
                onChangeText={setCiNote}
                placeholder="Any pain, fatigue, or health note"
                placeholderTextColor="#9CA3AF"
                style={styles.modalInput}
              />
            </ScrollView>
            <TouchableOpacity onPress={submitMorningCheckin} disabled={savingCheckin} style={styles.modalPrimaryBtn}>
              <Text style={styles.modalPrimaryText}>
                {savingCheckin ? 'Matching Exercises...' : 'Get Condition-Matched Workout'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* End-of-Day Feedback -> Next Day Loop */}
      <Modal visible={feedbackModalOpen} transparent animationType="slide" onRequestClose={() => setFeedbackModalOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Day {homeFeed?.dayNumber || 1} Feedback</Text>
              <TouchableOpacity onPress={() => setFeedbackModalOpen(false)}>
                <Icon name="close" size={20} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 380 }} showsVerticalScrollIndicator={false}>
              <Text style={styles.modalHint}>
                Tell Smart Coach how today felt — tomorrow&apos;s workouts &amp; exercises on Home will adapt automatically.
              </Text>
              <Text style={styles.modalLabel}>How did your body feel?</Text>
              <View style={styles.modalChips}>
                {([
                  { key: 'good' as const, label: 'Felt Great' },
                  { key: 'easy' as const, label: 'Too Easy' },
                  { key: 'tired' as const, label: 'Fatigued' },
                  { key: 'pain' as const, label: 'Sore / Pain' },
                ]).map((f) => (
                  <TouchableOpacity key={f.key} onPress={() => setFbFeeling(f.key)} style={[styles.mChip, fbFeeling === f.key && styles.mChipOn]}>
                    <Text style={[styles.mChipText, fbFeeling === f.key && styles.mChipTextOn]}>{f.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.modalLabel}>Any pain or discomfort to protect tomorrow?</Text>
              <View style={styles.modalChips}>
                {PAIN_OPTIONS.map((p) => {
                  const on = fbPains.includes(p);
                  return (
                    <TouchableOpacity key={p} onPress={() => setFbPains(togglePainSelection(fbPains, p))} style={[styles.mChip, on && styles.mChipOn]}>
                      <Text style={[styles.mChipText, on && styles.mChipTextOn]}>{p}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <TextInput
                value={fbNote}
                onChangeText={setFbNote}
                placeholder="Any specific feedback or issue"
                placeholderTextColor="#9CA3AF"
                style={styles.modalInput}
              />
            </ScrollView>
            <TouchableOpacity onPress={submitDayFeedback} disabled={savingFeedback} style={styles.modalPrimaryBtn}>
              <Text style={styles.modalPrimaryText}>
                {savingFeedback ? 'Adapting Tomorrow...' : 'Save Feedback & Adapt Tomorrow'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  scroll: { paddingBottom: 40 },
  padH: { paddingHorizontal: 18 },

  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingTop: 12, paddingBottom: 12,
  },
  appTitle: { fontSize: 21, fontWeight: '900', color: '#EF4444', letterSpacing: -0.3 },
  topActions: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  streakIconBtn: { padding: 4 },
  proPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
    borderWidth: 1, borderColor: '#FF5A65',
    shadowColor: '#E50914', shadowOpacity: 0.45, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4,
  },
  proPillActive: {
    backgroundColor: '#1A070A', borderColor: '#EF4444',
    shadowOpacity: 0.2,
  },
  proPillText: { fontSize: 11, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.5 },
  proPillTextActive: { color: '#FFFFFF' },

  searchPill: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    marginHorizontal: 18, backgroundColor: '#121216',
    borderRadius: 999, paddingHorizontal: 16, height: 46,
    borderWidth: 1, borderColor: '#23232C',
  },
  searchInput: {
    flex: 1, fontSize: 14, color: '#FFFFFF', fontWeight: '500',
    height: '100%', paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center',
  },
  searchResultBox: {
    marginHorizontal: 18, marginTop: 8, backgroundColor: '#121216',
    borderRadius: 14, borderWidth: 1, borderColor: '#23232C', overflow: 'hidden', ...shadows.card,
  },
  searchResultRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10,
    borderBottomWidth: 1, borderBottomColor: '#1C1C24',
  },
  searchThumb: { width: 42, height: 42, borderRadius: 8 },
  searchRowTitle: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },
  searchRowMeta: { fontSize: 11, color: '#A1A1AA', marginTop: 2 },
  searchEmptyRow: { padding: 12, alignItems: 'center' },

  weeklyCard: {
    marginHorizontal: 18, marginTop: 14, backgroundColor: '#121216',
    borderRadius: 18, padding: 16, borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  weeklyTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weeklyTitle: { fontSize: 16, fontWeight: '800', color: '#EF4444' },
  weeklyCountBtn: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  weeklyCountBlue: { fontSize: 16, fontWeight: '900', color: '#EF4444' },
  weeklyCountTotal: { fontSize: 14, fontWeight: '700', color: '#D4D4D8', marginRight: 2 },
  weeklyDaysRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 14 },
  weekDayCircle: {
    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
  },
  weekDayToday: { borderWidth: 1.5, borderColor: '#EF4444', backgroundColor: '#260B0E' },
  weekDayDone: { backgroundColor: '#E50914' },
  weekDayNum: { fontSize: 15, fontWeight: '700', color: '#A1A1AA' },
  weekDayNumToday: { color: '#EF4444', fontWeight: '900' },
  weekDayNumDone: { color: '#FFFFFF', fontWeight: '900' },

  coachQuickBar: {
    flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, marginTop: 12,
  },
  coachQuickPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#121216', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 7,
    borderWidth: 1, borderColor: '#23232C',
  },
  coachQuickText: { fontSize: 11, fontWeight: '700', color: '#FFFFFF' },
  coachQuickVoice: { backgroundColor: '#E50914', borderColor: '#E50914', marginLeft: 'auto' },
  coachQuickVoiceText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },

  sectionHeaderRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, marginTop: 22, marginBottom: 10,
  },
  sectionHeading: { fontSize: 19, fontWeight: '800', color: '#EF4444', letterSpacing: -0.3 },
  moreLinkBtn: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  moreLinkText: { fontSize: 13, fontWeight: '700', color: '#EF4444' },

  loadingCard: {
    marginHorizontal: 18, minHeight: 190, borderRadius: 20, backgroundColor: '#121216',
    borderWidth: 1, borderColor: '#23232C', alignItems: 'center', justifyContent: 'center', gap: 10, padding: 20,
  },
  loadingText: { fontSize: 12, fontWeight: '700', color: '#A1A1AA' },

  challengeCarousel: { paddingLeft: 18, paddingRight: 10, gap: 12 },
  challengeOuter: { width: CHALLENGE_CARD_W, position: 'relative', paddingTop: 12 },
  customBadge: {
    position: 'absolute', top: 0, left: 16, zIndex: 10,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4,
  },
  customBadgeText: { fontSize: 10, fontWeight: '900', color: '#F59E0B', letterSpacing: 0.5 },
  challengeCard: { minHeight: 230, overflow: 'hidden', position: 'relative' },
  challengeAthleteImg: {
    position: 'absolute', right: -10, bottom: 48, width: 148, height: 182, opacity: 0.96,
  },
  proCardLockPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#0A0A0D', borderWidth: 1, borderColor: '#F59E0B', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4,
  },
  proCardLockText: { fontSize: 10, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.3 },
  challengeContent: { padding: 18, paddingTop: 22, justifyContent: 'space-between', minHeight: 230, zIndex: 2 },
  challengeTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '66%' },
  challengeTitle: { fontSize: 21, fontWeight: '900', color: '#FFFFFF', lineHeight: 25, flexShrink: 1 },
  titleArrowCircle: {
    width: 20, height: 20, borderRadius: 10, backgroundColor: '#FFFFFF',
    alignItems: 'center', justifyContent: 'center',
  },
  challengeMetricsGrid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14, maxWidth: '88%',
  },
  metricCell: { width: '46%', flexDirection: 'row', alignItems: 'center', gap: 8 },
  metricIconBox: {
    width: 32, height: 32, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.2)',
    alignItems: 'center', justifyContent: 'center',
  },
  metricValue: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  metricLabel: { fontSize: 10, color: 'rgba(255,255,255,0.78)', marginTop: 1 },
  challengeCtaPill: {
    marginTop: 16, height: 46, borderRadius: 999, backgroundColor: '#FFFFFF',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16,
  },
  challengeCtaText: { fontSize: 15, fontWeight: '900', color: '#E50914', letterSpacing: 0.4 },
  challengeCtaPro: { backgroundColor: '#0A0A0D', borderWidth: 1.5, borderColor: '#F59E0B' },
  challengeCtaProText: { color: '#FFFFFF' },
  ctaArrowCircle: {
    position: 'absolute', right: 8, width: 28, height: 28, borderRadius: 14,
    backgroundColor: '#E50914', alignItems: 'center', justifyContent: 'center',
  },
  ctaArrowCirclePro: { backgroundColor: '#E50914', borderWidth: 1, borderColor: '#F59E0B' },
  secondCardKicker: { fontSize: 13, fontWeight: '800', color: 'rgba(255,255,255,0.85)', marginBottom: 4 },
  secondCardSub: { fontSize: 12, color: 'rgba(255,255,255,0.82)', lineHeight: 18, marginTop: 10 },

  chipTabsRow: { paddingHorizontal: 18, gap: 9, paddingBottom: 14 },
  focusTab: {
    paddingHorizontal: 18, height: 36, borderRadius: 999, backgroundColor: '#121216',
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#23232C',
  },
  focusTabActive: { backgroundColor: '#260B0E', borderWidth: 1.5, borderColor: '#EF4444' },
  focusTabText: { fontSize: 13, fontWeight: '700', color: '#A1A1AA' },
  focusTabTextActive: { color: '#EF4444', fontWeight: '800' },

  peekColsWrap: { paddingLeft: 18, paddingRight: 10, gap: 18 },
  peekCol: { width: PEEK_COL_W, gap: 12 },
  workoutListRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  listThumb: {
    width: 74, height: 74, borderRadius: 14, backgroundColor: '#1A1A22',
    borderWidth: 1, borderColor: '#262630',
  },
  listTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  listMeta: { fontSize: 12, color: '#A1A1AA', fontWeight: '500', marginTop: 4 },

  quickGridOuter: { paddingHorizontal: 18, marginTop: 22 },
  quickGridRows: { gap: 10 },
  quickGridRow: { flexDirection: 'row', gap: 10 },
  quickFilterChip: {
    flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: '#121216',
    borderRadius: 12, paddingHorizontal: 14, height: 42, borderWidth: 1, borderColor: '#23232C',
  },
  quickFilterText: { fontSize: 13, fontWeight: '700', color: '#FFFFFF' },

  customBanner: {
    marginHorizontal: 18, minHeight: 124, padding: 20, flexDirection: 'row', alignItems: 'center',
  },
  customBannerTitle: { fontSize: 22, fontWeight: '900', color: '#FFFFFF', lineHeight: 27 },
  goPillWhite: {
    marginTop: 14, alignSelf: 'flex-start', backgroundColor: '#FFFFFF', borderRadius: 999,
    paddingHorizontal: 24, paddingVertical: 8,
  },
  goPillBlueText: { fontSize: 14, fontWeight: '900', color: '#E50914' },
  customGlassWrap: { width: 74, height: 74, justifyContent: 'center', alignItems: 'center' },
  customGlassBack: {
    position: 'absolute', width: 58, height: 58, borderRadius: 16,
    backgroundColor: 'rgba(255,255,255,0.2)', transform: [{ rotate: '12deg' }, { translateX: 8 }],
  },
  customGlassFront: {
    width: 58, height: 58, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.28)',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.45)', alignItems: 'center', justifyContent: 'center',
  },

  recommendedBanner: {
    marginHorizontal: 18, height: 150, borderRadius: 18, overflow: 'hidden',
    backgroundColor: '#52141A', borderWidth: 1, borderColor: '#7F1D1D', justifyContent: 'center',
  },
  recFullImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  recCopy: { paddingHorizontal: 20, maxWidth: '64%', zIndex: 2 },
  recTitle: { fontSize: 21, fontWeight: '900', color: '#FFFFFF', lineHeight: 25 },
  recSub: { fontSize: 12, color: 'rgba(255,255,255,0.94)', fontWeight: '600', marginTop: 6, lineHeight: 16 },
  recPill: {
    marginTop: 12, alignSelf: 'flex-start', backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A',
    borderRadius: 999, paddingHorizontal: 13, paddingVertical: 6,
  },
  recPillText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },

  stretchScroll: { paddingHorizontal: 18, gap: 12 },
  stretchCard: {
    width: 196, height: 116, borderRadius: 16, overflow: 'hidden',
    backgroundColor: '#1A1A22', borderWidth: 1, borderColor: '#262630', justifyContent: 'flex-end',
  },
  stretchImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  stretchTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '800', padding: 12, zIndex: 2 },

  goalCardsWrap: { paddingLeft: 18, paddingRight: 10, gap: 14 },
  goalWhiteCard: {
    width: SCREEN_WIDTH * 0.82, backgroundColor: '#121216', borderRadius: 20, padding: 16,
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
    gap: 14,
  },
  goalRowItem: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  goalRowThumb: {
    width: 64, height: 64, borderRadius: 12, backgroundColor: '#1A1A22',
    borderWidth: 1, borderColor: '#262630',
  },
  goalRowTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', lineHeight: 20 },
  goalRowMeta: { fontSize: 12, color: '#A1A1AA', fontWeight: '500', marginTop: 4 },
  goalCircleArrow: {
    width: 24, height: 24, borderRadius: 12, backgroundColor: '#E50914',
    alignItems: 'center', justifyContent: 'center',
  },
  goalCardMore: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 2, paddingTop: 2 },

  exploreBanner: {
    marginHorizontal: 18, marginTop: 24, height: 104, borderRadius: 18, overflow: 'hidden',
    backgroundColor: '#141418', borderWidth: 1, borderColor: '#3A1115', justifyContent: 'center',
  },
  exploreBg1: { position: 'absolute', left: 30, top: -12, width: 120, height: 130, opacity: 0.42, transform: [{ rotate: '-8deg' }] },
  exploreBg2: { position: 'absolute', right: 80, top: -10, width: 130, height: 130, opacity: 0.42, transform: [{ rotate: '6deg' }] },
  exploreInner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 22, zIndex: 2 },
  exploreTitle: { fontSize: 18, fontWeight: '900', color: '#FFFFFF', lineHeight: 23 },
  exploreGoBtn: {
    backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 22, paddingVertical: 8,
  },
  exploreGoText: { fontSize: 14, fontWeight: '900', color: '#FFFFFF' },

  waterMiniRow: {
    marginHorizontal: 18, marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#121216', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 11,
    borderWidth: 1, borderColor: '#23232C',
  },
  waterMiniText: { flex: 1, fontSize: 12, fontWeight: '700', color: '#D4D4D8' },
  waterMiniBtn: { backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  waterMiniBtnText: { fontSize: 11, fontWeight: '800', color: '#FFFFFF' },

  cantFindDividerRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 18, marginTop: 22, marginBottom: 14,
  },
  hairline: { flex: 1, height: 1, backgroundColor: '#23232C' },
  cantFindText: { fontSize: 12, color: '#A1A1AA', fontWeight: '600' },
  tellUsBtn: {
    marginHorizontal: 18, height: 48, borderRadius: 999, backgroundColor: '#121216',
    borderWidth: 1, borderColor: '#52141A',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  tellUsBtnText: { fontSize: 14, fontWeight: '800', color: '#EF4444' },

  centerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.78)', justifyContent: 'center', padding: spacing.lg },
  popupCard: {
    backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.lg,
    borderWidth: 1, borderColor: colors.redBorder, ...shadows.card, gap: 10,
  },
  popupCardRelief: { borderColor: '#EF4444' },
  popupHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  popupBadge: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', alignItems: 'center', justifyContent: 'center' },
  popupTitle: { flex: 1, ...typography.h3, color: '#EF4444' },
  popupBodyEn: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  popupTeBox: { backgroundColor: '#180B0D', borderRadius: radius.md, padding: 11, borderLeftWidth: 3, borderLeftColor: '#EF4444' },
  popupTeText: { fontSize: 13, color: colors.text, lineHeight: 20, fontWeight: '600' },
  popupBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  popupVoiceBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: radius.pill, paddingVertical: 11,
  },
  popupVoiceText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },
  popupPrimaryBtn: {
    flex: 1.2, backgroundColor: '#E50914', borderRadius: radius.pill, paddingVertical: 11, alignItems: 'center', justifyContent: 'center',
  },
  popupPrimaryText: { color: colors.white, fontSize: 12, fontWeight: '900' },

  weekPatternBadge: { alignSelf: 'flex-start', backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 5, marginBottom: 8 },
  weekPatternText: { fontSize: 11, fontWeight: '900', color: '#EF4444' },
  windowList: { gap: 10, marginTop: 12 },
  windowRow: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, padding: 10, gap: 5 },
  windowRowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  windowLbl: { fontSize: 12, fontWeight: '800', color: colors.text },
  windowTime: { fontSize: 11, fontWeight: '900', color: '#EF4444' },
  windowTrack: { height: 7, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  windowFill: { height: 7, borderRadius: 4, backgroundColor: '#EF4444' },
  windowMeta: { fontSize: 11, color: colors.textSecondary },
  secondarySheetBtn: { backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 13, alignItems: 'center', justifyContent: 'center' },
  secondarySheetText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: colors.border, padding: spacing.lg, gap: 10 },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { ...typography.h3, color: colors.primaryLight },
  modalHint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: 6 },
  modalLabel: { fontSize: 11, fontWeight: '900', color: colors.textSecondary, marginTop: 10, marginBottom: 6, textTransform: 'uppercase' },
  modalChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  mChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border },
  mChipOn: { backgroundColor: '#E50914', borderColor: '#EF4444' },
  mChipText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
  mChipTextOn: { color: colors.white, fontWeight: '800' },
  modalInput: {
    marginTop: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    paddingHorizontal: 12, paddingVertical: 10, minHeight: 46, fontSize: 13, color: colors.text,
    includeFontPadding: false, textAlignVertical: 'center',
  },
  modalPrimaryBtn: { backgroundColor: '#E50914', borderRadius: radius.pill, paddingVertical: 13, alignItems: 'center', marginTop: 6 },
  modalPrimaryText: { color: colors.white, fontSize: 13, fontWeight: '900' },
  missedBannerCard: {
    marginHorizontal: 18,
    marginTop: 14,
    backgroundColor: '#190A0C',
    borderWidth: 1,
    borderColor: '#52141A',
    borderRadius: 18,
    padding: 14,
    gap: 8,
  },
  missedBannerHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  missedBannerKicker: { flex: 1, color: '#EF4444', fontSize: 11, fontWeight: '900', letterSpacing: 0.6 },
  missedSpeakMini: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#E50914', alignItems: 'center', justifyContent: 'center' },
  missedBannerBody: { color: '#FFFFFF', fontSize: 13, lineHeight: 19, fontWeight: '600' },
  missedQuoteBox: { backgroundColor: '#110708', borderLeftWidth: 3, borderLeftColor: '#EF4444', borderRadius: 8, padding: 10 },
  missedQuoteText: { color: '#FCA5A5', fontSize: 12, fontStyle: 'italic', lineHeight: 18, fontWeight: '700' },
  missedStartBtn: {
    marginTop: 2,
    backgroundColor: '#E50914',
    borderRadius: 999,
    paddingVertical: 10,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  missedStartBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  emptyFocusBox: {
    width: PEEK_COL_W,
    backgroundColor: '#121216',
    borderWidth: 1,
    borderColor: '#262632',
    borderRadius: 16,
    padding: 16,
    gap: 10,
  },
  emptyFocusTitle: { color: '#D4D4D8', fontSize: 13, fontWeight: '600' },
  emptyFocusBtn: { alignSelf: 'flex-start', backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  emptyFocusBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
});
