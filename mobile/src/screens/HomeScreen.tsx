import React, { useCallback, useEffect, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, Pressable, RefreshControl, Image,
  Modal, TextInput, ActivityIndicator, Alert,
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
import { Icon } from '../components/Icon';
import { ExerciseArt } from '../components/ExerciseArt';
import { aiApi, historyApi, quotesApi, resolveAssetUrl, usersApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { label } from '../i18n/labels';
import { PhotoWorkoutCard } from '../components/PhotoWorkoutCard';
import { COVERS } from '../onboarding/coverImages';
import { ScreenEnter } from '../components/ScreenEnter';
import { GradientBox } from '../onboarding/design';
import { HEALTH_CONDITION_OPTIONS } from '../onboarding/screens';
import { buildLocalPlan } from '../onboarding/plan';
import { CalendarModal } from '../components/CalendarModal';
import { ChipInfoModal, type ChipInfo } from '../components/ChipInfoModal';
import { triggerReliefVoiceNotification } from '../notifications';
import { formatPoints } from '../points';
import type { Dashboard } from '../types';
import {
  PAIN_OPTIONS, computeBmiProfile, computeLocalPerformanceProgression, loadDailyAiSchedule,
  loadLocalPerfHistory, localDateString, normalizePainList, saveDailyAiSchedule,
  speakCoachText, stopCoachSpeech, togglePainSelection, type PerformanceSummary,
} from '../utils/bmiPlan';
import { loadTodayWorkoutActivity, syncDailyAiCoach } from '../utils/dailyCoachSync';
import {
  addHydrationGlass, buildPersonalizedHomeMotivation, loadTodayHydration,
} from '../utils/healthFilter';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Home'>,
  NativeStackNavigationProp<RootStackParamList>
>;

type CoachPopup = {
  kind: 'missed' | 'relief';
  slot?: 'morning' | 'evening';
  title: string;
  bodyEn: string;
  bodyTe: string;
  actionPlan?: any;
  actionLabel?: string;
};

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
  const { user, profile, settings, lang, quote, setQuote, updateProfile, updateSettings } = useAppStore();
  const uid = user?.id ?? null;

  const [homeFeed, setHomeFeed] = useState<any>(() => (homePlanCache?.userId === uid ? homePlanCache.data : null));
  const [coachState, setCoachState] = useState<any>(() => (coachStateCache?.userId === uid ? coachStateCache.data : null));
  const [weeklyReport, setWeeklyReport] = useState<any>(() => (weeklyCache?.userId === uid ? weeklyCache.data : null));
  const [dashboard, setDashboard] = useState<Dashboard | null>(() => (dashboardCache?.userId === uid ? dashboardCache.data : null));
  const [calendarDays, setCalendarDays] = useState<any[]>([]);
  const [avatarError, setAvatarError] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [calOpen, setCalOpen] = useState(false);
  const [chipInfo, setChipInfo] = useState<ChipInfo | null>(null);
  const [perf, setPerf] = useState<PerformanceSummary | null>(null);
  const [todayAct, setTodayAct] = useState<{ count: number; calories: number; completedNames: string[] }>({ count: 0, calories: 0, completedNames: [] });
  const [water, setWater] = useState<{ glasses: number; ml: number; targetMl: number }>({ glasses: 0, ml: 0, targetMl: 2450 });
  const [speakingQuote, setSpeakingQuote] = useState(false);
  const [speakingTelugu, setSpeakingTelugu] = useState(false);

  // Clean popup modals (replacing cluttered Home banners)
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
  useEffect(() => { setAvatarError(false); }, [user?.avatar_url]);

  useEffect(() => {
    setDraftHealthConds(profile.healthConditions?.length ? profile.healthConditions : ['Healthy / No conditions']);
    setDraftPains(profile.concerns?.length ? profile.concerns : ['No pain']);
    setDraftFocus(profile.focusAreas?.length ? profile.focusAreas : ['Full Body']);
    setCiPains(profile.concerns?.length ? profile.concerns : ['No pain']);
  }, [uid, profile.healthConditions, profile.concerns, profile.focusAreas]);

  const buildOfflinePersonalizedFallback = useCallback(() => {
    const slot = new Date().getHours() >= 15 ? 'evening' : 'morning';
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
    }).catch(() => {});

    if (homePlanCache?.userId === currentUid && !forceRefresh) setHomeFeed(homePlanCache.data);
    if (coachStateCache?.userId === currentUid && !forceRefresh) setCoachState(coachStateCache.data);
    if (weeklyCache?.userId === currentUid && !forceRefresh) setWeeklyReport(weeklyCache.data);
    if (dashboardCache?.userId === currentUid) setDashboard(dashboardCache.data);
    if (quoteCache) setQuote(quoteCache.text);

    if (!homePlanCache || homePlanCache.userId !== currentUid || forceRefresh) {
      setAiLoading(true);
    }

    try {
      const tasks: Promise<any>[] = [];
      let latestHomeFeed: any = homePlanCache?.data || null;
      if (forceRefresh || !homePlanCache || homePlanCache.userId !== currentUid || now - homePlanCache.at > CACHE_TTL) {
        tasks.push(
          aiApi.homePlan({ refresh: forceRefresh })
            .then((res) => {
              if (res.data?.heroPlan) {
                homePlanCache = { userId: currentUid, data: res.data, at: Date.now() };
                latestHomeFeed = res.data;
                setHomeFeed(res.data);
              }
            })
            .catch(() => {
              if (!homePlanCache?.data) {
                const fb = buildOfflinePersonalizedFallback();
                latestHomeFeed = fb;
                setHomeFeed(fb);
              }
            })
        );
      }

      if (currentUid) {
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

              // Fire Telugu Reminder/Relief Alert notification & clean popup modal once per window
              const alertKey = `${currentUid}-${today}-${cs.missedSlot || (cs.reliefAlert?.showAlert ? 'relief' : 'none')}`;
              if ((cs.missedSlot || cs.reliefAlert?.showAlert) && handledSessionAlertKey !== alertKey) {
                handledSessionAlertKey = alertKey;
                const isRelief = !!cs.reliefAlert?.showAlert && !cs.missedSlot;
                const popupTitle = isRelief
                  ? (cs.reliefAlert.title || 'Pain-Relief Workout Ready')
                  : `Friendly ${cs.missedSlot === 'morning' ? 'Morning' : 'Evening'} Reminder`;
                const bodyEn = isRelief ? cs.reliefAlert.message : cs.friendlyMessageEn;
                const bodyTe = isRelief ? (cs.reliefAlert.messageTe || cs.friendlyMessageTe) : cs.friendlyMessageTe;
                const slot = cs.missedSlot === 'morning' ? 'morning' : 'evening';

                const notiKey = `@homeworkout/notified-${alertKey}`;
                if (!(await AsyncStorage.getItem(notiKey))) {
                  await AsyncStorage.setItem(notiKey, '1');
                  triggerReliefVoiceNotification({
                    title: popupTitle,
                    body: bodyTe || bodyEn,
                    voiceScript: bodyTe || bodyEn,
                    slot,
                  }).catch(() => {});
                }
                if (settings?.voice_enabled !== false && bodyTe) {
                  setSpeakingTelugu(true);
                  speakCoachText(bodyTe, 'te', settings?.voice_rate, () => setSpeakingTelugu(false));
                }
                setCoachPopup({
                  kind: isRelief ? 'relief' : 'missed',
                  slot,
                  title: popupTitle,
                  bodyEn,
                  bodyTe,
                  actionPlan: latestHomeFeed?.eveningPlan || latestHomeFeed?.heroPlan,
                  actionLabel: isRelief ? 'Start Relief Workout' : 'Quick Session Now',
                });
                return;
              }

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
            })
            .catch(() => {})
        );

        if (forceRefresh || !weeklyCache || weeklyCache.userId !== currentUid || now - weeklyCache.at > CACHE_TTL) {
          tasks.push(
            aiApi.weeklyReport()
              .then((res) => {
                weeklyCache = { userId: currentUid, data: res.data, at: Date.now() };
                setWeeklyReport(res.data);
              })
              .catch(() => {})
          );
        }

        if (!dashboardCache || dashboardCache.userId !== currentUid || now - dashboardCache.at > CACHE_TTL) {
          tasks.push(
            usersApi.dashboard()
              .then((res) => {
                dashboardCache = { userId: currentUid, data: res.data, at: Date.now() };
                setDashboard(res.data);
              })
              .catch(() => {})
          );
        }
        tasks.push(
          historyApi.calendar().then((res) => setCalendarDays(res.data?.days || [])).catch(() => {})
        );
      }

      if (!quoteCache || now - quoteCache.at > CACHE_TTL) {
        tasks.push(
          quotesApi.random(lang).then((res) => {
            if (res.data?.quote) {
              quoteCache = { text: res.data.quote.text, at: Date.now() };
              setQuote(res.data.quote.text);
            }
          }).catch(() => {})
        );
      }
      await Promise.all(tasks);
    } finally {
      setAiLoading(false);
      setRefreshing(false);
    }
  }, [
    user?.id, lang, profile.weightKg, profile.heightCm, profile.concerns, profile.healthConditions,
    settings?.weight_kg, settings?.height_cm, settings?.voice_enabled, settings?.voice_rate,
    setQuote, buildOfflinePersonalizedFallback,
  ]);

  useFocusEffect(useCallback(() => { load(false); }, [load]));

  const hour = new Date().getHours();
  const shuffleQuote = async () => {
    if (quoteLoading) return;
    setQuoteLoading(true);
    try {
      const q = await quotesApi.random(lang);
      if (q.data?.quote) setQuote(q.data.quote.text);
    } catch { /* keep */ }
    finally { setQuoteLoading(false); }
  };

  const playWorkoutPlan = (p: any) => {
    if (!p) return;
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

  const saveHealthProfile = async () => {
    setSavingHealth(true);
    try {
      await updateProfile({
        healthConditions: draftHealthConds,
        concerns: draftPains,
        focusAreas: draftFocus.length ? draftFocus : ['Full Body'],
      });
      setHealthModalOpen(false);
      await load(true);
      syncDailyAiCoach({ pains: draftPains, focusAreas: draftFocus }).catch(() => {});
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
        triggerReliefVoiceNotification({
          title: alertInfo.title || 'Pain-Relief Workout Ready',
          body: msgTe,
          voiceScript: msgTe,
          slot: 'evening',
        }).catch(() => {});
        if (settings?.voice_enabled !== false && msgTe) {
          setSpeakingTelugu(true);
          speakCoachText(msgTe, 'te', settings?.voice_rate, () => setSpeakingTelugu(false));
        }
        setCoachPopup({
          kind: 'relief',
          slot: 'evening',
          title: alertInfo.title || 'Pain-Relief Suggestion',
          bodyEn: alertInfo.message,
          bodyTe: msgTe,
          actionPlan: res.data?.eveningPlan,
          actionLabel: 'Start Relief Workout',
        });
      }
      await load(false);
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
      await updateSettings({
        morning_time: nextSched.morningTime,
        afternoon_enabled: nextSched.afternoonEnabled ? 1 : 0,
        afternoon_time: nextSched.afternoonTime,
        evening_time: nextSched.eveningTime,
        preferred_voice_lang: 'te',
      } as any);
      await syncDailyAiCoach({ scheduleOverride: nextSched, syncServerSlots: true });
      if (settings?.voice_enabled !== false && weeklyReport?.reportTe) {
        speakCoachText(weeklyReport.reportTe, 'te', settings?.voice_rate);
      }
      Alert.alert(
        'Voice Reminders Updated',
        `Synced Telugu voice reminders to your 7-day habit times (${nextSched.morningTime}${nextSched.afternoonEnabled ? `, ${nextSched.afternoonTime}` : ''}, ${nextSched.eveningTime}).`
      );
      setWeeklyModalOpen(false);
    } finally {
      setApplyingSchedule(false);
    }
  };

  const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const nowDate = new Date();
  const todayIndex = nowDate.getDay();
  const startDay = Math.max(0, DAY_NAMES.indexOf(String(profile.firstDayOfWeek || 'SUNDAY').slice(0, 3).toUpperCase()));
  const todayOffset = (todayIndex - startDay + 7) % 7;
  const weekStart = new Date(nowDate);
  weekStart.setDate(nowDate.getDate() - todayOffset);
  const trainingDays = profile.weeklyDays || 3;
  const doneDates = new Set(
    calendarDays.filter((d: any) => Number(d.sessions) > 0).map((d: any) => String(d.activity_date || '').slice(0, 10))
  );
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = new Date(weekStart);
    day.setDate(weekStart.getDate() + i);
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
    return {
      key: i,
      name: DAY_NAMES[day.getDay()],
      date: day.getDate(),
      isToday: i === todayOffset,
      isPast: i < todayOffset,
      isTraining: i < trainingDays,
      done: doneDates.has(iso),
    };
  });
  const todayName = DAY_NAMES[todayIndex];
  const doneDays = week.filter((d) => d.isTraining && (d.isPast || d.isToday) && d.done).length;

  const timeGreeting = hour < 12 ? 'GOOD MORNING' : hour < 17 ? 'GOOD AFTERNOON' : 'GOOD EVENING';
  const displayName = user?.display_name || profile?.name || 'Athlete';
  const avatarUri = !avatarError && user?.avatar_url
    ? (resolveAssetUrl(user.avatar_url) || user.avatar_url)
    : null;
  const activePains = normalizePainList(profile.concerns);
  const bmiProfile = computeBmiProfile(profile.weightKg || settings?.weight_kg, profile.heightCm || settings?.height_cm);
  const effectivePerf = perf || computeLocalPerformanceProgression(
    bmiProfile, profile.concerns, todayAct.count, todayAct.calories
  );
  const motivation = buildPersonalizedHomeMotivation({
    baseQuote: quote,
    perf: effectivePerf,
    bmiProfile,
    concerns: profile.concerns,
    todaySessions: todayAct.count,
    todayCalories: todayAct.calories,
  });

  const heroPlan = homeFeed?.heroPlan;
  const dailyCards: any[] = Array.isArray(homeFeed?.dailyCards) ? homeFeed.dailyCards : [];
  const personalizedExercises: any[] = Array.isArray(homeFeed?.personalizedExercises) ? homeFeed.personalizedExercises : [];
  const isReliefHero = !!(homeFeed?.reliefAlert?.showAlert || coachState?.reliefAlert?.showAlert);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} tintColor={colors.primary} />}
      >
        <ScreenEnter>
          {/* User Profile Card */}
          <GradientBox radius={22} colors={['#F6F9FF', '#E8F0FF']} style={styles.profileCard}>
            <View style={styles.profileTop}>
              <TouchableOpacity activeOpacity={0.85} onPress={() => nav.navigate('Settings')} style={styles.avatarWrap}>
                {avatarUri ? (
                  <Image source={{ uri: avatarUri }} style={styles.avatarImg} onError={() => setAvatarError(true)} />
                ) : (
                  <GradientBox radius={24} style={styles.avatarGradient}>
                    <Text style={styles.avatarInitial}>{displayName.charAt(0).toUpperCase()}</Text>
                  </GradientBox>
                )}
                <View style={styles.onlineDot} />
              </TouchableOpacity>
              <View style={{ flex: 1 }}>
                <Text style={styles.timeGreet}>{timeGreeting} 👋</Text>
                <Text style={styles.name}>{displayName}</Text>
              </View>
              <TouchableOpacity style={styles.settingsBtn} onPress={() => nav.navigate('Settings')}>
                <Icon name="settings" size={19} color={colors.primary} />
              </TouchableOpacity>
            </View>

            <View style={styles.profileChips}>
              <TouchableOpacity style={styles.profileChip} onPress={() => setChipInfo({
                kind: 'points', points: Number(user?.points || 0), sessions: Number(dashboard?.totals?.sessions || 0),
              })}>
                <Icon name="flame" size={14} color="#FF8A29" />
                <Text style={styles.chipValue}>{formatPoints(Number(user?.points || 0))} pts</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.profileChip} onPress={() => setChipInfo({
                kind: 'sessions', sessions: Number(dashboard?.totals?.sessions || 0), totals: dashboard?.totals,
              })}>
                <Icon name="award" size={14} color={colors.primary} />
                <Text style={styles.chipValue}>{dashboard?.totals?.sessions || 0} workouts</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.profileChip} onPress={() => setChipInfo({
                kind: 'level',
                level: String(profile.pushupLevel || 'Beginner').replace(/^./, (c) => c.toUpperCase()),
                focusAreas: profile.focusAreas || [],
                weeklyDays: trainingDays,
                goal: profile.mainGoal || profile.goal,
              })}>
                <Icon name="dumbbell" size={14} color={colors.primary} />
                <Text style={styles.chipValue}>{String(profile.pushupLevel || 'Beginner').replace(/^./, (c) => c.toUpperCase())}</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.profileChip} onPress={() => setCalOpen(true)}>
                <Icon name="calendar" size={14} color={colors.primary} />
                <Text style={styles.chipValue}>{trainingDays} days/wk</Text>
              </TouchableOpacity>
            </View>
          </GradientBox>

          {/* Clean Health Profile Pill */}
          <TouchableOpacity
            style={styles.healthFilterPill}
            onPress={() => setHealthModalOpen(true)}
            activeOpacity={0.85}
          >
            <Icon name="heartPulse" size={14} color={colors.primary} />
            <Text style={styles.healthFilterText} numberOfLines={2}>
              Personal Coach · {homeFeed?.healthSummary || `BMI ${bmiProfile.bmi || '--'} (${bmiProfile.category})`}
            </Text>
            <Text style={styles.healthEditTag}>Edit</Text>
          </TouchableOpacity>

          {/* Clean Per-User Hero Workout Card */}
          {aiLoading && !heroPlan ? (
            <View style={styles.loadingHero}>
              <ActivityIndicator color={colors.primary} size="large" />
              <Text style={styles.loadingHeroText}>
                Building {displayName}&apos;s personalized health workout...
              </Text>
            </View>
          ) : (
            <Pressable
              style={({ pressed }) => [styles.hero, pressed && styles.heroActive]}
              onPress={() => playWorkoutPlan(heroPlan)}
            >
              <View style={styles.heroCopy}>
                <Text style={styles.heroKicker}>
                  {`DAY ${homeFeed?.dayNumber || effectivePerf.dayNumber}${isReliefHero ? ' · PAIN RELIEF' : ''} · FOR ${displayName.toUpperCase()}`}
                </Text>
                <Text style={styles.heroTitle} numberOfLines={2}>
                  {heroPlan?.title || 'PERSONALIZED WORKOUT'}
                </Text>
                <Text style={styles.heroSub} numberOfLines={2}>
                  {heroPlan?.summary || 'Tailored cleanly to your body metrics and health needs.'}
                </Text>
                <View style={styles.heroCtaRow}>
                  <View style={styles.heroCta}>
                    <Text style={styles.heroCtaText}>{label(lang, 'startNow')}</Text>
                    <Icon name="play" size={13} color={colors.primary} />
                  </View>
                  {!!coachState?.friendlyMessageTe && (
                    <TouchableOpacity
                      onPress={(e) => {
                        e.stopPropagation();
                        setCoachPopup({
                          kind: coachState?.missedSlot ? 'missed' : isReliefHero ? 'relief' : 'missed',
                          slot: coachState?.missedSlot || 'evening',
                          title: coachState?.missedSlot ? 'Voice Reminder Alert' : 'Your Daily Coach Brief',
                          bodyEn: coachState.friendlyMessageEn,
                          bodyTe: coachState.friendlyMessageTe,
                          actionPlan: heroPlan,
                          actionLabel: isReliefHero ? 'Start Relief' : 'Start Session',
                        });
                        if (!speakingTelugu) {
                          setSpeakingTelugu(true);
                          speakCoachText(coachState.friendlyMessageTe, 'te', settings?.voice_rate, () => setSpeakingTelugu(false));
                        }
                      }}
                      style={styles.heroVoicePill}
                    >
                      <Icon name="bell" size={13} color={colors.white} />
                      <Text style={styles.heroVoiceText}>తెలుగు</Text>
                    </TouchableOpacity>
                  )}
                </View>
              </View>
              <View style={styles.heroArt}>
                <ExerciseArt actionId={heroPlan?.exercises?.[0]?.action_id ?? 15} size={132} glyph="◆" />
              </View>
            </Pressable>
          )}

          {/* Sleek 2-Action Bar: Time Check-In & 7-Day Habit AI Report */}
          <View style={styles.quickActionPair}>
            <TouchableOpacity style={styles.quickActionCard} onPress={() => setCheckinModalOpen(true)}>
              <View style={styles.quickActionIcon}><Icon name="heartPulse" size={16} color={colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickActionTitle}>Check-In &amp; Relief</Text>
                <Text style={styles.quickActionSub} numberOfLines={1}>
                  {hour < 12 ? 'Morning plan check' : hour < 17 ? 'Energy & time update' : 'Evening pain check'}
                </Text>
              </View>
            </TouchableOpacity>
            <TouchableOpacity style={styles.quickActionCard} onPress={() => setWeeklyModalOpen(true)}>
              <View style={styles.quickActionIcon}><Icon name="clock" size={16} color={colors.primary} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.quickActionTitle}>Habit &amp; Week Report</Text>
                <Text style={styles.quickActionSub} numberOfLines={1}>
                  {weeklyReport?.habitPattern || 'Best reminder times'}
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Today's Personalized Exercises */}
          {!!personalizedExercises.length && (
            <View style={styles.report}>
              <View style={styles.reportHead}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.reportTitle}>{displayName}&apos;s Exercises</Text>
                  <Text style={styles.reportSubInline}>
                    {activePains.length ? `Joint protection: ${activePains.join(', ')}` : `BMI ${bmiProfile.bmi || '--'} (${bmiProfile.category})`}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => playWorkoutPlan(heroPlan)} style={styles.playAllPill}>
                  <Icon name="play" size={12} color={colors.white} />
                  <Text style={styles.playAllText}>Start All</Text>
                </TouchableOpacity>
              </View>
              {personalizedExercises.map((ex: any, i: number) => (
                <TouchableOpacity
                  key={`${ex.action_id}-${i}`}
                  style={styles.exCardRow}
                  onPress={() => nav.navigate('ExerciseDetail', {
                    exerciseId: ex.exercise_id ? Number(ex.exercise_id) : undefined,
                    actionId: Number(ex.action_id ?? 15),
                    name: ex.name,
                    lottiePath: ex.lottie_path || null,
                  })}
                >
                  <ExerciseArt actionId={ex.action_id} uri={ex.lottie_path} size={46} style={styles.exThumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exCardName} numberOfLines={1}>{ex.name}</Text>
                    <Text style={styles.exCardMeta}>{ex.time_sec || 30}s · {ex.rest_sec || 15}s rest</Text>
                    {!!ex.healthReason && <Text style={styles.exCardNote} numberOfLines={2}>{ex.healthReason}</Text>}
                  </View>
                  <Icon name="chevron" size={15} color={colors.textMuted} />
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Personalized Morning / Evening Plans */}
          {!!dailyCards.length && (
            <>
              <View style={styles.featuredHead}>
                <View style={styles.headWithIcon}>
                  <Icon name="star" size={16} color={colors.primary} />
                  <Text style={styles.featuredTitle}>DAILY ROUTINE FOR {displayName.toUpperCase()}</Text>
                </View>
                <TouchableOpacity onPress={() => nav.navigate('AiPlan', { initialMode: 'ai' })}>
                  <Text style={styles.featuredMore}>COACH &amp; TIMERS</Text>
                </TouchableOpacity>
              </View>
              {dailyCards.map((c: any, idx: number) => (
                <PhotoWorkoutCard
                  key={c.key || idx}
                  title={String(c.title || 'PERSONAL WORKOUT').toUpperCase()}
                  minutes={`${c.badge || 'DAILY'} · ${(c.plan?.exercises || []).length} moves`}
                  level={String(homeFeed?.dayNumber || 1)}
                  image={COVERS[idx % COVERS.length]}
                  onPress={() => playWorkoutPlan(c.plan)}
                />
              ))}
            </>
          )}

          {/* Weekly Goal Card */}
          <View style={styles.weekCard}>
            <View style={styles.weekCardHead}>
              <View>
                <Text style={styles.weekCardTitle}>WEEKLY GOAL</Text>
                <Text style={styles.weekCardSub}>{todayName} · {trainingDays} days planned</Text>
              </View>
              <View style={styles.weekDone}>
                <Text style={styles.weekDoneValue}>{doneDays}<Text style={styles.weekDoneTotal}>/{trainingDays}</Text></Text>
                <Text style={styles.weekDoneLabel}>DONE</Text>
              </View>
            </View>
            <View style={styles.weekTrack}>
              <View style={[styles.weekTrackFill, { width: `${(doneDays / trainingDays) * 100}%` }]} />
            </View>
            <View style={styles.weekDays}>
              {week.map((d) => (
                <View key={d.key} style={styles.weekDayWrap}>
                  {d.isToday ? (
                    <GradientBox radius={14} style={styles.weekTile}>
                      <View style={styles.weekTileInner}>
                        <Text style={styles.weekTileDayOn}>{d.name.charAt(0)}</Text>
                        <Text style={styles.weekTileDateOn}>{d.date}</Text>
                      </View>
                    </GradientBox>
                  ) : (
                    <View style={[
                      styles.weekTile,
                      d.isTraining ? styles.weekTileTraining : styles.weekTileRest,
                      d.isPast && !d.isTraining && styles.weekTilePast,
                    ]}>
                      <View style={styles.weekTileInner}>
                        <Text style={[styles.weekTileDay, d.isTraining && styles.weekTileDayBlue]}>{d.name.charAt(0)}</Text>
                        <Text style={[styles.weekTileDate, d.isTraining && styles.weekTileDateBlue]}>{d.date}</Text>
                      </View>
                    </View>
                  )}
                  <Text style={[styles.weekTileLabel, d.isToday && styles.weekTileLabelOn]}>
                    {d.isToday ? 'TODAY' : d.isTraining ? 'TRAIN' : 'REST'}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Daily Hydration Tracker */}
          <View style={styles.waterCard}>
            <View style={{ flex: 1 }}>
              <Text style={styles.waterKicker}>DAILY HYDRATION</Text>
              <Text style={styles.waterVal}>
                {water.ml} / {water.targetMl} ml ({water.glasses} glasses)
              </Text>
            </View>
            <TouchableOpacity
              style={styles.waterBtn}
              onPress={async () => {
                const updated = await addHydrationGlass(1, Number(profile.weightKg || settings?.weight_kg || 70));
                setWater(updated);
              }}
            >
              <Icon name="plus" size={14} color={colors.white} />
              <Text style={styles.waterBtnText}>+250 ml</Text>
            </TouchableOpacity>
          </View>

          {/* Stats Row */}
          <View style={styles.stats}>
            <Stat icon="check" value={String(dashboard?.totals?.sessions || 0)} label="Workouts" />
            <Stat icon="clock" value={String(Math.round((dashboard?.totals?.total_seconds || 0) / 60))} label="Minutes" />
            <Stat icon="flame" value={String(Math.round(dashboard?.totals?.total_calories || 0))} label="kcal burned" />
          </View>

          {/* Motivation Card */}
          <Pressable style={({ pressed }) => [styles.quote, pressed && styles.quotePressed]} onPress={shuffleQuote}>
            <View style={styles.quoteHead}>
              <View style={styles.quoteIcon}><Icon name="star" size={13} color={colors.white} /></View>
              <Text style={styles.quoteKicker}>{motivation.headline}</Text>
              <View style={{ marginLeft: 'auto', flexDirection: 'row', gap: 6 }}>
                <TouchableOpacity
                  onPress={() => {
                    if (speakingQuote) { stopCoachSpeech(); setSpeakingQuote(false); }
                    else {
                      setSpeakingQuote(true);
                      speakCoachText(`${motivation.message} ${motivation.quote}`, lang, settings?.voice_rate, () => setSpeakingQuote(false));
                    }
                  }}
                  style={styles.quoteRefresh}
                >
                  <Icon name="bell" size={12} color={colors.primary} />
                  <Text style={styles.quoteRefreshText}>{speakingQuote ? 'STOP' : 'SPEAK'}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={shuffleQuote} style={styles.quoteRefresh}>
                  <Icon name="share" size={12} color={colors.primary} />
                  <Text style={styles.quoteRefreshText}>{quoteLoading ? '...' : 'NEW'}</Text>
                </TouchableOpacity>
              </View>
            </View>
            <Text style={styles.quoteMessage}>{motivation.message}</Text>
            <Text style={styles.quoteText} numberOfLines={3}>“{motivation.quote}”</Text>
          </Pressable>

          {/* Footer Library Link */}
          <TouchableOpacity style={styles.catalogBtn} onPress={() => nav.navigate('Workouts')}>
            <Icon name="dumbbell" size={16} color={colors.primary} />
            <Text style={styles.catalogBtnText}>Browse Full Workout Library</Text>
            <Icon name="chevron" size={15} color={colors.primary} />
          </TouchableOpacity>
          <View style={{ height: 24 }} />
        </ScreenEnter>
      </ScrollView>

      <CalendarModal visible={calOpen} onClose={() => setCalOpen(false)} weeklyDays={trainingDays} firstDayOfWeek={profile.firstDayOfWeek} />
      <ChipInfoModal info={chipInfo} onClose={() => setChipInfo(null)} />

      {/* Centered Clean Popup Alert for Reminder & Pain-Relief (with Telugu Audio) */}
      <Modal visible={!!coachPopup} transparent animationType="fade" onRequestClose={() => { stopCoachSpeech(); setCoachPopup(null); }}>
        <View style={styles.centerBackdrop}>
          <View style={[styles.popupCard, coachPopup?.kind === 'relief' && styles.popupCardRelief]}>
            <View style={styles.popupHead}>
              <View style={[styles.popupBadge, coachPopup?.kind === 'relief' && { backgroundColor: '#FEE2E2' }]}>
                <Icon
                  name={coachPopup?.kind === 'relief' ? 'heartPulse' : 'bell'}
                  size={20}
                  color={coachPopup?.kind === 'relief' ? '#E11D48' : colors.primary}
                />
              </View>
              <Text style={styles.popupTitle}>{coachPopup?.title}</Text>
              <TouchableOpacity onPress={() => { stopCoachSpeech(); setCoachPopup(null); }}>
                <Icon name="close" size={20} color={colors.textMuted} />
              </TouchableOpacity>
            </View>
            <Text style={styles.popupBodyEn}>{coachPopup?.bodyEn}</Text>
            {!!coachPopup?.bodyTe && (
              <View style={styles.popupTeBox}>
                <Text style={styles.popupTeText}>{coachPopup.bodyTe}</Text>
              </View>
            )}
            <View style={styles.popupBtns}>
              {!!coachPopup?.bodyTe && (
                <TouchableOpacity
                  onPress={() => {
                    if (speakingTelugu) { stopCoachSpeech(); setSpeakingTelugu(false); }
                    else {
                      setSpeakingTelugu(true);
                      speakCoachText(coachPopup.bodyTe, 'te', settings?.voice_rate, () => setSpeakingTelugu(false));
                    }
                  }}
                  style={styles.popupVoiceBtn}
                >
                  <Icon name="bell" size={14} color={colors.primary} />
                  <Text style={styles.popupVoiceText}>{speakingTelugu ? 'Stop Voice' : 'Speak Telugu'}</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity
                onPress={() => {
                  const target = coachPopup?.actionPlan;
                  stopCoachSpeech();
                  setCoachPopup(null);
                  if (target) playWorkoutPlan(target);
                }}
                style={[styles.popupPrimaryBtn, coachPopup?.kind === 'relief' && { backgroundColor: '#E11D48' }]}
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
                <Icon name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 420 }} showsVerticalScrollIndicator={false}>
              <View style={styles.weekPatternBadge}>
                <Text style={styles.weekPatternText}>
                  {weeklyReport?.habitPattern || 'Tracking your daily routine'}
                </Text>
              </View>
              <Text style={styles.modalHint}>{weeklyReport?.reportEn || 'Open and complete workouts across the week so we can learn your best training times.'}</Text>
              {!!weeklyReport?.reportTe && (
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
              {!!weeklyReport?.reportTe && (
                <TouchableOpacity
                  onPress={() => speakCoachText(weeklyReport.reportTe, 'te', settings?.voice_rate)}
                  style={styles.secondarySheetBtn}
                >
                  <Text style={styles.secondarySheetText}>Speak Telugu</Text>
                </TouchableOpacity>
              )}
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
                <Icon name="close" size={20} color={colors.text} />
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
                <Icon name="close" size={20} color={colors.text} />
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
                placeholderTextColor={colors.textMuted}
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
                <Icon name="close" size={20} color={colors.text} />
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
                placeholderTextColor={colors.textMuted}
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

function Stat({ icon, value, label }: { icon: any; value: string; label: string }) {
  return (
    <View style={[styles.stat, shadows.card]}>
      <Icon name={icon} size={16} color={colors.primary} />
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  scroll: { paddingBottom: 90 },
  profileCard: { marginHorizontal: spacing.lg, marginTop: spacing.lg, padding: spacing.lg, borderWidth: 1, borderColor: '#DCE7FF' },
  profileTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatarWrap: { width: 50, height: 50 },
  avatarImg: { width: 50, height: 50, borderRadius: 24, borderWidth: 2, borderColor: colors.white, backgroundColor: '#EAF0FF' },
  avatarGradient: { width: 50, height: 50, alignItems: 'center', justifyContent: 'center', ...shadows.button },
  avatarInitial: { color: colors.white, fontSize: 20, fontWeight: '900' },
  onlineDot: { position: 'absolute', right: -1, bottom: -1, width: 13, height: 13, borderRadius: 7, backgroundColor: '#2ED47A', borderWidth: 2, borderColor: colors.white },
  settingsBtn: { width: 34, height: 34, borderRadius: 17, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  timeGreet: { color: colors.primary, fontSize: 11, fontWeight: '900', letterSpacing: 0.8 },
  name: { color: colors.text, fontSize: 24, fontWeight: '900', letterSpacing: -0.6, marginTop: 2 },
  profileChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
  profileChip: {
    width: '48%', flexShrink: 0, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5,
    backgroundColor: colors.white, borderRadius: 12, paddingVertical: 9, paddingHorizontal: 6, borderWidth: 1, borderColor: '#E3E9F7',
  },
  chipValue: { color: colors.text, fontSize: 11, fontWeight: '800', flexShrink: 1, textAlign: 'center' },

  healthFilterPill: {
    marginHorizontal: spacing.lg, marginTop: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: '#EAF0FF', borderRadius: radius.lg, paddingHorizontal: 12, paddingVertical: 9,
    borderWidth: 1, borderColor: '#CFE0FF',
  },
  healthFilterText: { flex: 1, fontSize: 11, fontWeight: '800', color: colors.primary, lineHeight: 16 },
  healthEditTag: { fontSize: 11, fontWeight: '900', color: colors.white, backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },

  loadingHero: {
    marginHorizontal: spacing.lg, marginTop: spacing.md, minHeight: 160, borderRadius: radius.xl,
    backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: 10, ...shadows.card,
  },
  loadingHeroText: { fontSize: 12, color: colors.textSecondary, fontWeight: '700', textAlign: 'center' },

  hero: {
    marginHorizontal: spacing.lg, marginTop: spacing.md, minHeight: 186, borderRadius: radius.xl,
    backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center',
    padding: spacing.lg, overflow: 'hidden', ...shadows.button, borderWidth: 1.5, borderColor: 'transparent',
  },
  heroActive: { transform: [{ scale: 0.985 }], borderColor: colors.white, opacity: 0.95 },
  heroCopy: { flex: 1, zIndex: 2 },
  heroKicker: { ...typography.tiny, color: 'rgba(255,255,255,0.8)', letterSpacing: 1.1 },
  heroTitle: { ...typography.h2, color: colors.white, marginTop: 6, lineHeight: 27 },
  heroSub: { ...typography.caption, color: 'rgba(255,255,255,0.86)', marginTop: 6, lineHeight: 17 },
  heroCtaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 14 },
  heroCta: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.white, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 8,
  },
  heroCtaText: { ...typography.caption, color: colors.primary, fontWeight: '800' },
  heroVoicePill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 7,
  },
  heroVoiceText: { color: colors.white, fontSize: 11, fontWeight: '800' },
  heroArt: {
    width: 124, height: 142, justifyContent: 'center', alignItems: 'center',
    backgroundColor: 'rgba(255,255,255,0.14)', borderRadius: radius.lg, marginLeft: -6,
  },

  quickActionPair: {
    flexDirection: 'row', gap: 10, marginHorizontal: spacing.lg, marginTop: spacing.md,
  },
  quickActionCard: {
    flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9,
    backgroundColor: colors.white, borderRadius: radius.lg, padding: 12,
    borderWidth: 1, borderColor: '#DCE7FF', ...shadows.card,
  },
  quickActionIcon: {
    width: 34, height: 34, borderRadius: 10, backgroundColor: '#EAF0FF', alignItems: 'center', justifyContent: 'center',
  },
  quickActionTitle: { fontSize: 12, fontWeight: '900', color: colors.text },
  quickActionSub: { fontSize: 10, color: colors.textSecondary, marginTop: 2 },

  featuredHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: spacing.lg, marginTop: spacing.xl, marginBottom: spacing.md },
  headWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  featuredTitle: { color: colors.text, fontSize: 14, fontWeight: '900', letterSpacing: 0.5 },
  featuredMore: { color: colors.primary, fontSize: 11, fontWeight: '800' },

  report: { marginHorizontal: spacing.lg, marginTop: spacing.lg, backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.lg, ...shadows.card },
  reportHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  reportTitle: { ...typography.h3, color: colors.text },
  reportSubInline: { fontSize: 11, color: colors.primary, fontWeight: '700', marginTop: 2 },
  playAllPill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7 },
  playAllText: { color: colors.white, fontSize: 11, fontWeight: '800' },
  exCardRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: colors.divider,
  },
  exThumb: { backgroundColor: '#EAF0FF', borderRadius: 10, overflow: 'hidden' },
  exCardName: { ...typography.caption, color: colors.text, fontWeight: '800' },
  exCardMeta: { ...typography.tiny, color: colors.textSecondary, marginTop: 2 },
  exCardNote: { fontSize: 11, color: colors.primary, marginTop: 2 },

  weekCard: { marginHorizontal: spacing.lg, marginTop: spacing.lg, backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.lg, ...shadows.card },
  weekCardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  weekCardTitle: { color: colors.text, fontSize: 14, fontWeight: '900', letterSpacing: 0.8 },
  weekCardSub: { color: colors.textSecondary, fontSize: 11, marginTop: 3, textTransform: 'capitalize' },
  weekDone: { alignItems: 'flex-end' },
  weekDoneValue: { color: colors.primary, fontSize: 20, fontWeight: '900' },
  weekDoneTotal: { color: colors.textMuted, fontSize: 13, fontWeight: '700' },
  weekDoneLabel: { color: colors.textMuted, fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  weekTrack: { height: 5, borderRadius: 3, backgroundColor: '#EDF0F6', marginTop: 12, overflow: 'hidden' },
  weekTrackFill: { height: 5, borderRadius: 3, backgroundColor: colors.primary },
  weekDays: { flexDirection: 'row', justifyContent: 'space-between', gap: 4, marginTop: 16 },
  weekDayWrap: { alignItems: 'center', flex: 1 },
  weekTile: { width: 42, height: 52, borderRadius: 14 },
  weekTileInner: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  weekTileTraining: { backgroundColor: '#EAF0FF' },
  weekTileRest: { backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border },
  weekTilePast: { opacity: 0.55 },
  weekTileDay: { color: colors.textMuted, fontSize: 10, fontWeight: '800' },
  weekTileDayBlue: { color: colors.primary },
  weekTileDate: { color: colors.text, fontSize: 17, fontWeight: '800', marginTop: 2 },
  weekTileDateBlue: { color: colors.primary },
  weekTileDayOn: { color: 'rgba(255,255,255,0.85)', fontSize: 10, fontWeight: '800' },
  weekTileDateOn: { color: colors.white, fontSize: 18, fontWeight: '900', marginTop: 2 },
  weekTileLabel: { color: colors.textMuted, fontSize: 8, fontWeight: '800', letterSpacing: 0.4, marginTop: 7 },
  weekTileLabelOn: { color: colors.primary },

  waterCard: {
    marginHorizontal: spacing.lg, marginTop: spacing.md, backgroundColor: colors.white, borderRadius: radius.lg,
    padding: spacing.md, flexDirection: 'row', alignItems: 'center', gap: 10, ...shadows.card,
  },
  waterKicker: { fontSize: 9, fontWeight: '900', color: colors.primary, letterSpacing: 0.8 },
  waterVal: { fontSize: 13, fontWeight: '800', color: colors.text, marginTop: 2 },
  waterBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8 },
  waterBtnText: { color: colors.white, fontSize: 11, fontWeight: '800' },

  stats: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.lg },
  stat: { flex: 1, alignItems: 'center', gap: 4, backgroundColor: colors.white, borderRadius: radius.lg, paddingVertical: 14, ...shadows.card },
  statValue: { ...typography.h3, color: colors.text, marginTop: 2 },
  statLabel: { ...typography.tiny, color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 },

  quote: {
    marginHorizontal: spacing.lg, marginTop: spacing.lg, backgroundColor: '#EEF3FF', borderRadius: radius.lg,
    padding: spacing.md, borderLeftWidth: 3, borderLeftColor: colors.primary, borderWidth: 1, borderColor: '#DCE6FF',
  },
  quotePressed: { transform: [{ scale: 0.985 }], backgroundColor: '#E4EDFF' },
  quoteHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 8 },
  quoteIcon: { width: 22, height: 22, borderRadius: 6, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  quoteKicker: { ...typography.tiny, color: colors.primary, fontWeight: '800', letterSpacing: 1 },
  quoteRefresh: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.white, borderRadius: radius.sm, paddingHorizontal: 8, paddingVertical: 4 },
  quoteRefreshText: { ...typography.tiny, color: colors.primary, fontWeight: '800' },
  quoteMessage: { fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: 6 },
  quoteText: { ...typography.body, color: colors.text, fontStyle: 'italic', lineHeight: 20 },

  catalogBtn: {
    marginHorizontal: spacing.lg, marginTop: spacing.lg, backgroundColor: colors.white, borderRadius: radius.pill,
    paddingVertical: 13, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    borderWidth: 1, borderColor: '#C8D8FF',
  },
  catalogBtnText: { fontSize: 13, fontWeight: '800', color: colors.primary },

  centerBackdrop: {
    flex: 1, backgroundColor: 'rgba(15,23,42,0.55)', justifyContent: 'center', padding: spacing.lg,
  },
  popupCard: {
    backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.lg,
    borderWidth: 1, borderColor: '#CFE0FF', ...shadows.card, gap: 10,
  },
  popupCardRelief: { borderColor: '#FDA4AF' },
  popupHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  popupBadge: {
    width: 38, height: 38, borderRadius: 12, backgroundColor: '#EAF0FF', alignItems: 'center', justifyContent: 'center',
  },
  popupTitle: { flex: 1, ...typography.h3, color: colors.text },
  popupBodyEn: { fontSize: 13, color: colors.textSecondary, lineHeight: 19 },
  popupTeBox: { backgroundColor: '#F4F7FF', borderRadius: radius.md, padding: 11, borderLeftWidth: 3, borderLeftColor: colors.primary },
  popupTeText: { fontSize: 13, color: colors.text, lineHeight: 20, fontWeight: '600' },
  popupBtns: { flexDirection: 'row', gap: 10, marginTop: 4 },
  popupVoiceBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: '#EAF0FF', borderRadius: radius.pill, paddingVertical: 11,
  },
  popupVoiceText: { color: colors.primary, fontSize: 12, fontWeight: '800' },
  popupPrimaryBtn: {
    flex: 1.2, backgroundColor: colors.primary, borderRadius: radius.pill, paddingVertical: 11, alignItems: 'center', justifyContent: 'center',
  },
  popupPrimaryText: { color: colors.white, fontSize: 12, fontWeight: '900' },

  weekPatternBadge: {
    alignSelf: 'flex-start', backgroundColor: '#E7F8EF', borderRadius: radius.pill,
    paddingHorizontal: 11, paddingVertical: 5, marginBottom: 8,
  },
  weekPatternText: { fontSize: 11, fontWeight: '900', color: '#117A45' },
  windowList: { gap: 10, marginTop: 12 },
  windowRow: { backgroundColor: colors.canvas, borderRadius: radius.md, padding: 10, gap: 5 },
  windowRowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  windowLbl: { fontSize: 12, fontWeight: '800', color: colors.text },
  windowTime: { fontSize: 11, fontWeight: '900', color: colors.primary },
  windowTrack: { height: 7, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' },
  windowFill: { height: 7, borderRadius: 4, backgroundColor: colors.primary },
  windowMeta: { fontSize: 11, color: colors.textSecondary },
  secondarySheetBtn: {
    backgroundColor: '#EAF0FF', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 13, alignItems: 'center', justifyContent: 'center',
  },
  secondarySheetText: { color: colors.primary, fontSize: 12, fontWeight: '800' },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalSheet: { backgroundColor: colors.white, borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: spacing.lg, gap: 10 },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalTitle: { ...typography.h3, color: colors.text },
  modalHint: { fontSize: 12, color: colors.textSecondary, lineHeight: 17, marginBottom: 6 },
  modalLabel: { fontSize: 11, fontWeight: '900', color: colors.textSecondary, marginTop: 10, marginBottom: 6, textTransform: 'uppercase' },
  modalChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  mChip: { paddingHorizontal: 11, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border },
  mChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  mChipText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
  mChipTextOn: { color: colors.white, fontWeight: '800' },
  modalInput: {
    marginTop: 12, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 13, color: colors.text,
  },
  modalPrimaryBtn: { backgroundColor: colors.primary, borderRadius: radius.pill, paddingVertical: 13, alignItems: 'center', marginTop: 6 },
  modalPrimaryText: { color: colors.white, fontSize: 13, fontWeight: '900' },
});
