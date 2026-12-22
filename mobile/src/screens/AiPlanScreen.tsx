import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Modal, Alert, Switch,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { ExerciseArt } from '../components/ExerciseArt';
import { TimePickerModal } from '../components/TimePickerModal';
import { GradientBox } from '../onboarding/design';
import { aiApi, exercisesApi, healthApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { buildLocalPlan } from '../onboarding/plan';
import { testAiSlotReminder } from '../notifications';
import {
  DEFAULT_DAILY_AI_SCHEDULE, PAIN_OPTIONS, buildDailyReminderNotification, buildVoiceCoachScript,
  computeBmiProfile, computeLocalPerformanceProgression, loadDailyAiSchedule,
  loadDailyBriefBundle, loadLocalPerfHistory, localDateString, normalizePainList,
  saveActiveAiPlan, saveDailyAiSchedule, saveDailyBriefBundle, saveLocalEffort,
  speakCoachText, stopCoachSpeech, togglePainSelection,
  type AiCoachSlot, type DailyAiScheduleConfig, type EffortLevel, type PainSeverity, type PerformanceSummary,
} from '../utils/bmiPlan';
import {
  fetchAiPerformanceMonitor, loadTodayWorkoutActivity, syncDailyAiCoach,
} from '../utils/dailyCoachSync';

type Props = NativeStackScreenProps<RootStackParamList, 'AiPlan'>;

const FOCUS_CHOICES = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'] as const;
const LEVEL_CHOICES = ['beginner', 'intermediate', 'advanced'] as const;
const DURATION_CHOICES = [5, 10, 15, 20, 30] as const;
const SLOT_TABS: ReadonlyArray<{ key: AiCoachSlot; label: string }> = [
  { key: 'morning', label: 'Morning (AM)' },
  { key: 'midday', label: 'Midday 7m' },
  { key: 'evening', label: 'Evening (PM)' },
  { key: 'bedtime', label: 'Bedtime' },
  { key: 'daily', label: 'Custom AI' },
];

export default function AiPlanScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<Props['route']>();
  const { initialMode = 'ai', initialSlot, initialDurationMin, autoSpeak = false } = route.params || {};
  const { user, profile, settings, lang, updateProfile, updateSettings } = useAppStore();

  const defaultSlot: AiCoachSlot = initialSlot || (new Date().getHours() < 14 ? 'morning' : 'evening');
  const [slot, setSlot] = useState<AiCoachSlot>(defaultSlot);
  const [weightInput, setWeightInput] = useState(String(profile.weightKg || settings.weight_kg || '70'));
  const [heightInput, setHeightInput] = useState(String(profile.heightCm || settings.height_cm || '172'));
  const [focusAreas, setFocusAreas] = useState<string[]>(
    profile.focusAreas?.length ? profile.focusAreas : ['Full Body']
  );
  const [level, setLevel] = useState<string>(profile.pushupLevel || 'beginner');
  const [durationMin, setDurationMin] = useState<number>(
    initialDurationMin || (defaultSlot === 'midday' ? 7 : defaultSlot === 'bedtime' ? 10 : 15)
  );
  const [pains, setPains] = useState<string[]>(
    profile.concerns?.length ? profile.concerns : ['No pain']
  );
  const [painSeverity, setPainSeverity] = useState<PainSeverity>('mild');
  const [selectedWeekDayIdx, setSelectedWeekDayIdx] = useState<number>(0);

  const [bundle, setBundle] = useState<any>(null);
  const [plan, setPlan] = useState<any>(null);
  const [dbExercises, setDbExercises] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [variation, setVariation] = useState(0);
  const [excludeTitles, setExcludeTitles] = useState<string[]>([]);
  const [customizeOpen, setCustomizeOpen] = useState(initialMode === 'pain');
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [todayDone, setTodayDone] = useState<{ count: number; calories: number }>({ count: 0, calories: 0 });
  const [schedule, setSchedule] = useState<DailyAiScheduleConfig>(DEFAULT_DAILY_AI_SCHEDULE);
  const [pickerSlot, setPickerSlot] = useState<'morning' | 'evening' | null>(null);
  const [perfMonitor, setPerfMonitor] = useState<PerformanceSummary | null>(null);
  const [effort, setEffort] = useState<EffortLevel>('just_right');
  const painDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const weightKg = Math.max(25, Math.min(250, Number(weightInput) || 70));
  const heightCm = Math.max(100, Math.min(240, Number(heightInput) || 172));
  const bmiProfile = useMemo(() => computeBmiProfile(weightKg, heightCm), [weightKg, heightCm]);

  const buildPayload = useCallback((
    nextVar: number,
    excludes: string[],
    targetSlot: AiCoachSlot = slot,
    painOverride?: string[],
    perfCtx?: { days?: any[]; effortVal?: EffortLevel },
    durOverride?: number,
    sevOverride?: PainSeverity,
    focusOverride?: string[],
  ) => {
    const activePainSel = painOverride || pains;
    const daysArr = perfCtx?.days || [];
    const ef = perfCtx?.effortVal || effort;
    const dur = durOverride || durationMin;
    const sev = sevOverride || painSeverity;
    const activeFocus = focusOverride?.length ? focusOverride : (focusAreas.length ? focusAreas : ['Full Body']);
    return {
      gender: profile.gender || settings.gender || 'other',
      goal: initialMode === 'bmi' ? bmiProfile.recommendedGoal : (profile.mainGoal || profile.goal || settings.goal_type || 'keep_fit'),
      focusAreas: activeFocus,
      pushupLevel: level,
      concerns: activePainSel,
      painAreas: normalizePainList(activePainSel),
      painSeverity: sev,
      weeklyDays: profile.weeklyDays || 4,
      firstDayOfWeek: profile.firstDayOfWeek || 'SUNDAY',
      weight: weightKg,
      weightKg,
      weightUnit: 'kg' as const,
      heightCm,
      heightInches: Math.round(heightCm / 2.54),
      heightUnit: 'cm' as const,
      durationMin: dur,
      variation: nextVar,
      excludeTitles: excludes,
      slot: targetSlot,
      completedToday: todayDone.count,
      todayCalories: todayDone.calories,
      effort: ef,
      performanceInput: daysArr.length ? {
        dailyLog: daysArr,
        effort: ef,
        activeDays: daysArr.filter((d) => Number(d?.sessions || 0) > 0).length,
        sessions7d: daysArr.reduce((acc, d) => acc + Number(d?.sessions || 0), 0),
        completionPct: Math.round(daysArr.reduce((a, d) => a + Number(d?.completionPct || 100), 0) / daysArr.length),
      } : { effort: ef },
      localDate: localDateString(),
      lang,
      lockFocus: true,
    };
  }, [
    slot, profile, settings, initialMode, bmiProfile.recommendedGoal, focusAreas, level,
    pains, painSeverity, weightKg, heightCm, durationMin, todayDone.count, todayDone.calories, effort, lang,
  ]);

  const generatePlan = useCallback(async (
    nextVar = variation,
    excludes = excludeTitles,
    speakAfter = false,
    targetSlot: AiCoachSlot = slot,
    painOverride?: string[],
    effortOverride?: EffortLevel,
    durOverride?: number,
    sevOverride?: PainSeverity,
    focusOverride?: string[],
  ) => {
    const painList = painOverride || pains;
    const ef = effortOverride || effort;
    const dur = durOverride || durationMin;
    setLoading(true);
    const localPerf = await loadLocalPerfHistory();
    const payload = buildPayload(
      nextVar, excludes, targetSlot, painList, { days: localPerf.days, effortVal: ef }, dur, sevOverride, focusOverride,
    );
    let nextPlan: any = null;
    try {
      const res = await aiApi.generate(payload);
      if (res.data?.title && Array.isArray(res.data?.exercises) && res.data.exercises.length) {
        nextPlan = res.data;
      }
    } catch { /* fallback locally */ }

    if (!nextPlan) {
      nextPlan = buildLocalPlan(payload as any, {
        variation: nextVar,
        durationMin: dur,
        lang,
        slot: targetSlot,
        completedToday: todayDone.count,
        todayCalories: todayDone.calories,
        performanceInput: payload.performanceInput,
      });
    }
    setPlan(nextPlan);
    if (nextPlan?.performance) setPerfMonitor(nextPlan.performance);
    await saveActiveAiPlan(nextPlan);
    if (targetSlot === 'morning' || targetSlot === 'evening') {
      const updatedBundle = { ...(bundle || {}), [targetSlot]: nextPlan };
      setBundle(updatedBundle);
      await saveDailyBriefBundle(updatedBundle);
      syncDailyAiCoach({
        weightKg,
        heightCm,
        focusAreas: payload.focusAreas,
        level,
        pains: painList,
        durationMin: dur,
        variation: nextVar,
        effort: ef,
      }).catch(() => { });
    }
    setLoading(false);

    if (speakAfter) {
      const script = nextPlan.voiceSummary || buildVoiceCoachScript({
        bmiProfile,
        painAreas: painList,
        planTitle: nextPlan.title,
        firstExercise: nextPlan.exercises?.[0]?.name,
        exerciseNames: (nextPlan.exercises || []).map((e: any) => e.name),
        exerciseCount: nextPlan.exercises?.length,
        slot: targetSlot,
        weightKg,
        completedToday: todayDone.count,
        todayCalories: todayDone.calories,
        lang,
      });
      setSpeaking(true);
      speakCoachText(script, lang, settings?.voice_rate, () => setSpeaking(false));
    }
  }, [
    variation, excludeTitles, slot, buildPayload, durationMin, lang, todayDone.count, todayDone.calories,
    bundle, weightKg, heightCm, focusAreas, level, pains, bmiProfile, settings?.voice_rate,
  ]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [exRes, healthRes, savedSched, act, savedBrief, localPerf, livePerf] = await Promise.all([
          exercisesApi.list({ limit: 200 }).catch(() => ({ data: { items: [] } })),
          user ? healthApi.list().catch(() => ({ data: { records: [] } })) : Promise.resolve({ data: { records: [] } }),
          loadDailyAiSchedule(),
          loadTodayWorkoutActivity(),
          loadDailyBriefBundle(),
          loadLocalPerfHistory(),
          fetchAiPerformanceMonitor().catch(() => null),
        ]);
        if (!active) return;
        setDbExercises(exRes.data?.items || []);
        setSchedule(savedSched);
        setEffort(localPerf.effort);
        if (livePerf) setPerfMonitor(livePerf);
        setTodayDone({ count: act.count, calories: act.calories });

        const recs = (healthRes.data?.records || []).filter((r: any) => Number(r.weight_kg) > 0);
        const liveWeight = recs.length ? Number(recs[recs.length - 1].weight_kg) : weightKg;
        if (recs.length) setWeightInput(String(liveWeight));

        const freshBundle = await syncDailyAiCoach({
          weightKg: liveWeight,
          heightCm,
          focusAreas,
          level,
          pains,
          durationMin,
          scheduleOverride: savedSched,
        }).catch(() => savedBrief);
        if (!active) return;

        const chosenBundle = freshBundle || savedBrief;
        if (chosenBundle) {
          setBundle(chosenBundle);
          if (chosenBundle.snapshot) {
            setTodayDone({
              count: Number(chosenBundle.snapshot.completedToday ?? act.count),
              calories: Number(chosenBundle.snapshot.todayCalories ?? act.calories),
            });
          }
          const canUseBundleSlot =
            !initialDurationMin && (defaultSlot === 'morning' || defaultSlot === 'evening');
          const initialPlan = canUseBundleSlot ? chosenBundle[defaultSlot] : null;
          if (initialPlan) {
            setPlan(initialPlan);
            if (initialPlan.performance || chosenBundle.performance) {
              setPerfMonitor(initialPlan.performance || chosenBundle.performance);
            }
            if (autoSpeak) {
              const spoken = initialPlan.voiceSummary || buildVoiceCoachScript({
                bmiProfile: computeBmiProfile(liveWeight, heightCm),
                painAreas: pains,
                planTitle: initialPlan.title,
                firstExercise: initialPlan.exercises?.[0]?.name,
                exerciseNames: (initialPlan.exercises || []).map((e: any) => e.name),
                exerciseCount: initialPlan.exercises?.length,
                slot: defaultSlot,
                weightKg: liveWeight,
                completedToday: chosenBundle.snapshot?.completedToday ?? act.count,
                todayCalories: chosenBundle.snapshot?.todayCalories ?? act.calories,
                lang,
              });
              setSpeaking(true);
              speakCoachText(spoken, lang, settings?.voice_rate, () => setSpeaking(false));
            }
            return;
          }
        }
        await generatePlan(0, [], !!autoSpeak, defaultSlot);
      } catch {
        if (active) await generatePlan(0, [], !!autoSpeak, defaultSlot);
      }
    })();
    return () => {
      active = false;
      if (painDebounceRef.current) clearTimeout(painDebounceRef.current);
      stopCoachSpeech();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const voiceScript = useMemo(() => plan?.voiceSummary || buildVoiceCoachScript({
    bmiProfile,
    painAreas: pains,
    planTitle: plan?.title,
    firstExercise: plan?.exercises?.[0]?.name,
    exerciseNames: (plan?.exercises || []).map((e: any) => e.name),
    exerciseCount: plan?.exercises?.length,
    slot,
    weightKg,
    completedToday: todayDone.count,
    todayCalories: todayDone.calories,
    lang,
  }), [bmiProfile, pains, plan, slot, weightKg, todayDone.count, todayDone.calories, lang]);

  const switchSlot = async (nextSlot: AiCoachSlot) => {
    stopCoachSpeech();
    setSpeaking(false);
    setSlot(nextSlot);
    const suggestedDur = nextSlot === 'midday' ? 7 : nextSlot === 'bedtime' ? 10 : durationMin;
    if (nextSlot === 'midday' || nextSlot === 'bedtime') setDurationMin(suggestedDur);
    if ((nextSlot === 'morning' || nextSlot === 'evening') && bundle?.[nextSlot]) {
      setPlan(bundle[nextSlot]);
      await saveActiveAiPlan(bundle[nextSlot]);
    } else {
      await generatePlan(variation, [], false, nextSlot, pains, effort, suggestedDur, painSeverity);
    }
  };

  const selectQuickDuration = (minutes: number) => {
    stopCoachSpeech();
    setSpeaking(false);
    setDurationMin(minutes);
    generatePlan(variation, [], false, slot, pains, effort, minutes, painSeverity);
  };

  const updateSchedulePref = async (patch: Partial<DailyAiScheduleConfig>) => {
    const saved = await saveDailyAiSchedule(patch);
    setSchedule(saved);
    syncDailyAiCoach({
      weightKg,
      heightCm,
      focusAreas,
      level,
      pains,
      durationMin,
      scheduleOverride: saved,
      syncServerSlots: true,
    }).catch(() => { });
  };

  const previewSlotVoice = async (target: 'morning' | 'evening') => {
    const targetPlan = bundle?.[target] || plan;
    const targetVoice = targetPlan?.voiceSummary || buildVoiceCoachScript({
      bmiProfile,
      painAreas: pains,
      planTitle: targetPlan?.title,
      firstExercise: targetPlan?.exercises?.[0]?.name,
      exerciseNames: (targetPlan?.exercises || []).map((e: any) => e.name),
      exerciseCount: targetPlan?.exercises?.length,
      slot: target,
      weightKg,
      completedToday: todayDone.count,
      todayCalories: todayDone.calories,
      lang,
    });
    const { title, body } = buildDailyReminderNotification({
      slot: target,
      plan: targetPlan,
      bmiProfile,
      painAreas: pains,
      weightKg,
      completedToday: todayDone.count,
    });
    setSpeaking(true);
    speakCoachText(targetVoice, lang, settings?.voice_rate, () => setSpeaking(false));
    await testAiSlotReminder({
      slot: target,
      title,
      body,
      voiceScript: targetVoice,
      lang,
      voiceRate: settings?.voice_rate,
    });
  };

  const handlePainSelect = (picked: string) => {
    stopCoachSpeech();
    setSpeaking(false);
    const nextPains = togglePainSelection(pains, picked);
    setPains(nextPains);
    updateProfile({ concerns: nextPains }).catch(() => { });
    if (painDebounceRef.current) clearTimeout(painDebounceRef.current);
    painDebounceRef.current = setTimeout(() => {
      generatePlan(variation, [], false, slot, nextPains);
    }, 280);
  };

  const toggleVoice = () => {
    if (speaking) {
      stopCoachSpeech();
      setSpeaking(false);
    } else {
      setSpeaking(true);
      speakCoachText(voiceScript, lang, settings?.voice_rate, () => setSpeaking(false));
    }
  };

  const showAnother = () => {
    stopCoachSpeech();
    setSpeaking(false);
    const nextVar = variation + 1;
    const nextEx = plan?.title ? [...excludeTitles, plan.title].slice(-6) : excludeTitles;
    setVariation(nextVar);
    setExcludeTitles(nextEx);
    generatePlan(nextVar, nextEx);
  };

  const applyCustomize = async () => {
    stopCoachSpeech();
    setSpeaking(false);
    await updateProfile({
      focusAreas,
      pushupLevel: level,
      concerns: pains,
      weightKg,
      heightCm,
    }).catch(() => { });
    if (user) {
      updateSettings({ height_cm: heightCm, weight_kg: weightKg } as any).catch(() => { });
    }
    setCustomizeOpen(false);
    const nextVar = variation + 1;
    setVariation(nextVar);
    generatePlan(nextVar, []);
  };

  const removeExercise = async (idx: number) => {
    if (!plan?.exercises || plan.exercises.length <= 1) {
      Alert.alert('Minimum reached', 'Keep at least one exercise in your workout.');
      return;
    }
    const next = { ...plan, exercises: plan.exercises.filter((_: any, i: number) => i !== idx) };
    setPlan(next);
    await saveActiveAiPlan(next);
  };

  const replaceExercise = async (newEx: any) => {
    if (swapIndex === null || !plan?.exercises) return;
    const old = plan.exercises[swapIndex];
    const updated = {
      id: Number(newEx.id),
      exercise_id: Number(newEx.id),
      action_id: Number(newEx.action_id),
      name: newEx.name,
      time_sec: old?.time_sec || bmiProfile.timeSec,
      rest_sec: old?.rest_sec || bmiProfile.restSec,
      lottie_path: newEx.lottie_path || null,
      audio_url: newEx.audio_url || null,
      sets: old?.sets || '3',
      reps: old?.reps || '12 reps',
      note: 'Custom swapped exercise.',
    };
    const nextExercises = plan.exercises.map((ex: any, i: number) => (i === swapIndex ? updated : ex));
    const next = { ...plan, exercises: nextExercises };
    setPlan(next);
    setSwapIndex(null);
    await saveActiveAiPlan(next);
  };

  const startWorkout = () => {
    if (!plan?.exercises?.length) return;
    stopCoachSpeech();
    setSpeaking(false);
    const items = plan.exercises.map((ex: any, i: number) => ({
      id: Number(ex.id || i + 1),
      sequence: i + 1,
      action_id: Number(ex.action_id ?? 15),
      exercise_id: ex.exercise_id ? Number(ex.exercise_id) : Number(ex.id || 0) || null,
      time_sec: Number(ex.time_sec || bmiProfile.timeSec || 30),
      rest_sec: Number(ex.rest_sec || bmiProfile.restSec || 15),
      rounds: 1,
      day_id: null,
      name: ex.name,
      slug: ex.slug || `ai-${i + 1}`,
      unit: ex.unit || 's',
      image_path: ex.image_path || null,
      lottie_path: ex.lottie_path || null,
      audio_url: ex.audio_url || null,
      calories_per_unit: Number(ex.calories_per_unit || 0.12),
    }));
    nav.navigate('Player', {
      planId: 0,
      planCode: `ai_${initialMode}`,
      title: plan.title || 'AI Coach Workout',
      items,
      voiceBrief: voiceScript,
    });
  };

  const activePains = normalizePainList(pains);
  const safeSwapExercises = useMemo(() => {
    const avoidMap: Record<string, RegExp> = {
      Knee: /jump|lunge|burpee|hop/i,
      'Lower back': /sit-up|v-up|twist/i,
      Shoulder: /push-up|push up|plank|dip|burpee|mountain climber|arm circle|arm raise|pike/i,
      Hip: /lunge|burpee|jump|hop|mountain climber|high stepping|butterfly|scissor|flutter/i,
      Ankle: /jump|hop|calf hop|burpee/i,
      Wrist: /push-up|mountain climber|burpee/i,
    };
    const rxs = activePains.map((p) => avoidMap[p]).filter(Boolean);
    const filtered = rxs.length
      ? dbExercises.filter((ex) => !rxs.some((rx) => rx.test(`${ex.name || ''} ${ex.slug || ''}`)))
      : dbExercises;
    return (filtered.length ? filtered : dbExercises).slice(0, 60);
  }, [dbExercises, activePains]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => nav.goBack()} style={styles.back}>
          <Icon name="back" size={19} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.kicker}>AI · BMI · PAIN GUARDRAIL</Text>
          <Text style={styles.title}>Smart Workout Coach</Text>
        </View>
        <TouchableOpacity
          onPress={toggleVoice}
          style={[styles.voiceHeaderBtn, speaking && styles.voiceHeaderBtnOn]}
        >
          <Icon name="bell" size={14} color={speaking ? colors.white : colors.primaryLight} />
          <Text style={[styles.voiceHeaderText, speaking && { color: colors.white }]}>
            {speaking ? 'Stop' : 'Voice'}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Multi-Time Coach Switcher + Quick Duration Selector */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.slotSwitch}>
          {SLOT_TABS.map((tab) => {
            const on = slot === tab.key;
            return (
              <TouchableOpacity
                key={tab.key}
                onPress={() => switchSlot(tab.key)}
                style={[styles.slotTab, on && styles.slotTabOn]}
              >
                <Text style={[styles.slotTabText, on && styles.slotTabTextOn]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
        <View style={styles.quickDurRow}>
          <Text style={styles.quickDurLabel}>Duration:</Text>
          {DURATION_CHOICES.map((m) => {
            const on = durationMin === m;
            return (
              <TouchableOpacity
                key={m}
                onPress={() => selectQuickDuration(m)}
                style={[styles.quickDurPill, on && styles.quickDurPillOn]}
              >
                <Text style={[styles.quickDurText, on && styles.quickDurTextOn]}>{m}m</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <View style={styles.todayBanner}>
          <Text style={styles.todayBannerText}>
            {todayDone.count > 0 && slot === 'evening'
              ? `Done today: ${todayDone.count} workout${todayDone.count > 1 ? 's' : ''} · ${Math.round(todayDone.calories)} kcal — Evening plan adapted for recovery`
              : slot === 'midday'
                ? `Midday desk & posture reset (${durationMin} min) · Gentle circulation boost`
                : slot === 'bedtime'
                  ? `Bedtime calm wind-down (${durationMin} min) · Low-impact relaxation`
                  : slot === 'morning'
                    ? `Morning energy activation (${durationMin} min) · BMI & joint checked`
                    : `Custom AI session (${durationMin} min) · Adapted to your health profile`}
          </Text>
        </View>

        {/* BMI + Pain Status Strip */}
        <View style={styles.bmiCard}>
          <View style={styles.bmiTop}>
            <View>
              <Text style={styles.bmiLabel}>YOUR BMI PROFILE</Text>
              <View style={styles.bmiValueRow}>
                <Text style={styles.bmiNum}>{bmiProfile.bmi ? bmiProfile.bmi.toFixed(1) : '--'}</Text>
                <View style={[styles.bmiPill, { backgroundColor: bmiProfile.badgeBg }]}>
                  <Text style={[styles.bmiPillText, { color: bmiProfile.badgeColor }]}>{bmiProfile.category}</Text>
                </View>
              </View>
              <Text style={styles.bmiHint}>{bmiProfile.focusHint}</Text>
            </View>
            <View style={styles.metricMiniRow}>
              <View style={styles.miniInputBox}>
                <Text style={styles.miniInputLabel}>KG</Text>
                <TextInput
                  value={weightInput}
                  onChangeText={setWeightInput}
                  keyboardType="numeric"
                  style={styles.miniInput}
                />
              </View>
              <View style={styles.miniInputBox}>
                <Text style={styles.miniInputLabel}>CM</Text>
                <TextInput
                  value={heightInput}
                  onChangeText={setHeightInput}
                  keyboardType="numeric"
                  style={styles.miniInput}
                />
              </View>
            </View>
          </View>

          <Text style={styles.painTitle}>Is there any pain today?</Text>
          <View style={styles.chipWrap}>
            {PAIN_OPTIONS.map((p) => {
              const on = pains.includes(p);
              return (
                <TouchableOpacity
                  key={p}
                  onPress={() => handlePainSelect(p)}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{p}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          {activePains.length > 0 && (
            <View style={styles.severityRow}>
              <Text style={styles.severityLabel}>Pain level:</Text>
              {(['mild', 'moderate'] as const).map((sev) => {
                const on = painSeverity === sev;
                return (
                  <TouchableOpacity
                    key={sev}
                    onPress={() => {
                      setPainSeverity(sev);
                      generatePlan(variation, [], false, slot, pains, effort, durationMin, sev);
                    }}
                    style={[styles.severityBtn, on && styles.severityBtnOn]}
                  >
                    <Text style={[styles.severityText, on && styles.severityTextOn]}>
                      {sev === 'mild' ? 'Mild (Caution)' : 'Moderate (Gentle Only)'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          )}
          <TouchableOpacity
            onPress={() => generatePlan(variation, [], false, slot, pains, effort, durationMin, painSeverity)}
            disabled={loading}
            style={styles.analyzePainBtn}
          >
            <Icon name="heartPulse" size={14} color={colors.white} />
            <Text style={styles.analyzePainBtnText}>Analyze BMI &amp; Pain Report</Text>
          </TouchableOpacity>
        </View>

        {/* Action Strip */}
        <View style={styles.actionRow}>
          <TouchableOpacity onPress={showAnother} disabled={loading} style={styles.actionBtn}>
            <Icon name="share" size={14} color={colors.primaryLight} />
            <Text style={styles.actionBtnText}>Show another plan</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setCustomizeOpen(!customizeOpen)} style={[styles.actionBtn, customizeOpen && styles.actionBtnOn]}>
            <Icon name="filter" size={14} color={customizeOpen ? colors.white : colors.primaryLight} />
            <Text style={[styles.actionBtnText, customizeOpen && { color: colors.white }]}>Customize</Text>
          </TouchableOpacity>
        </View>

        {/* Inline Customize Panel */}
        {customizeOpen && (
          <View style={styles.customCard}>
            <Text style={styles.customHead}>Customize AI & BMI Plan</Text>
            <Text style={styles.customLabel}>Focus area</Text>
            <View style={styles.chipWrap}>
              {FOCUS_CHOICES.map((f) => {
                const on = focusAreas.includes(f);
                return (
                  <TouchableOpacity
                    key={f}
                    onPress={() => setFocusAreas(on ? focusAreas.filter((x) => x !== f) : [...focusAreas, f])}
                    style={[styles.chip, on && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{f}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.customLabel}>Level</Text>
            <View style={styles.chipWrap}>
              {LEVEL_CHOICES.map((lv) => {
                const on = level === lv;
                return (
                  <TouchableOpacity key={lv} onPress={() => setLevel(lv)} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>
                      {lv.charAt(0).toUpperCase() + lv.slice(1)}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={styles.customLabel}>Duration</Text>
            <View style={styles.chipWrap}>
              {DURATION_CHOICES.map((m) => {
                const on = durationMin === m;
                return (
                  <TouchableOpacity key={m} onPress={() => setDurationMin(m)} style={[styles.chip, on && styles.chipOn]}>
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{m} min</Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <View style={styles.customBtnRow}>
              <TouchableOpacity onPress={applyCustomize} style={styles.applyCustomBtn}>
                <Text style={styles.applyCustomText}>APPLY &amp; BUILD PLAN</Text>
              </TouchableOpacity>
              {!!plan?.exercises?.length && (
                <TouchableOpacity
                  onPress={() => nav.navigate('CustomWorkoutBuilder', {
                    initialName: plan.title || 'My AI Plan',
                    initialExerciseIds: plan.exercises.map((e: any) => Number(e.exercise_id || e.id)).filter(Boolean),
                  })}
                  style={styles.builderLinkBtn}
                >
                  <Text style={styles.builderLinkText}>Custom Builder</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* Morning & Evening Dynamic Voice Reminder Schedule */}
        <View style={styles.voiceScheduleCard}>
          <View style={styles.voiceScheduleHead}>
            <View>
              <Text style={styles.kicker}>DYNAMIC VOICE REMINDERS</Text>
              <Text style={styles.customHead}>Morning &amp; Evening AI Check-In</Text>
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={styles.exMeta}>Auto-speak</Text>
              <Switch
                value={schedule.autoSpeak}
                onValueChange={(v) => updateSchedulePref({ autoSpeak: v })}
                trackColor={{ false: colors.border, true: colors.primary }}
                thumbColor={colors.white}
              />
            </View>
          </View>
          {(['morning', 'evening'] as const).map((slotKey) => {
            const isAm = slotKey === 'morning';
            const on = isAm ? schedule.morningEnabled : schedule.eveningEnabled;
            const timeVal = isAm ? schedule.morningTime : schedule.eveningTime;
            return (
              <View key={slotKey} style={styles.voiceSlotRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.exName}>{isAm ? 'Morning Coach' : 'Evening Coach'}</Text>
                  <Text style={styles.exMeta}>
                    {isAm ? 'Checks weight, BMI & pain before morning sets' : 'Checks done exercises & BMI for evening routine'}
                  </Text>
                </View>
                <TouchableOpacity onPress={() => setPickerSlot(slotKey)} style={styles.timePill}>
                  <Icon name="clock" size={13} color={colors.primaryLight} />
                  <Text style={styles.timePillText}>{timeVal}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => previewSlotVoice(slotKey)} style={styles.testVoicePill}>
                  <Icon name="bell" size={13} color={colors.primaryLight} />
                </TouchableOpacity>
                <Switch
                  value={on}
                  onValueChange={(v) => updateSchedulePref(isAm ? { morningEnabled: v } : { eveningEnabled: v })}
                  trackColor={{ false: colors.border, true: colors.primary }}
                  thumbColor={colors.white}
                />
              </View>
            );
          })}
        </View>

        {/* Active Generated Plan Card */}
        {loading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="large" color={colors.primary} />
            <Text style={styles.loadingText}>Building pain-safe BMI plan...</Text>
          </View>
        ) : !!plan && (
          <>
            <GradientBox radius={22} style={styles.planHero}>
              <View style={styles.planTagRow}>
                <View style={styles.planTag}>
                  <Text style={styles.planTagText}>
                    {plan.generatedBy === 'groq' ? 'PERSONAL AI COACH' : 'SMART BMI COACH'}
                  </Text>
                </View>
                {activePains.length > 0 && (
                  <View style={styles.painBadge}>
                    <Text style={styles.painBadgeText}>PROTECTING: {activePains.join(', ').toUpperCase()}</Text>
                  </View>
                )}
              </View>
              <Text style={styles.planTitle}>{plan.title}</Text>
              <Text style={styles.planSummary}>{plan.summary}</Text>
              <TouchableOpacity onPress={toggleVoice} style={styles.speakCta}>
                <Icon name="bell" size={14} color={colors.primaryLight} />
                <Text style={styles.speakCtaText}>
                  {speaking ? 'Stop Spoken BMI Coaching' : 'Listen to BMI & Pain Plan Voice Coach'}
                </Text>
              </TouchableOpacity>
            </GradientBox>

            <View style={styles.painReportBox}>
              <View style={styles.painReportHead}>
                <Icon name="info" size={15} color={colors.primaryLight} />
                <Text style={styles.painReportTitle}>
                  {activePains.length ? `AI Pain Report · ${activePains.join(', ')}` : 'AI Body & BMI Report'}
                </Text>
              </View>
              <Text style={styles.painReportText}>
                {plan.painReport || plan.safetyNote || plan.report?.assessment}
              </Text>
            </View>

            {(() => {
              const perf: PerformanceSummary = plan.performance || perfMonitor || computeLocalPerformanceProgression(
                bmiProfile, pains, todayDone.count, todayDone.calories, { effort }
              );
              const maxMin = Math.max(15, ...perf.dailyLog.map((d) => Number(d.minutes || 0)), ...perf.dailyLog.map((d) => Number(d.sessions || 0) * 12));
              return (
                <View style={styles.monitorCard}>
                  <View style={styles.monitorHead}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.kicker}>AI DAY-BY-DAY MONITOR</Text>
                      <Text style={styles.customHead}>
                        Day {perf.dayNumber} · Score {perf.score}/100
                      </Text>
                    </View>
                    <View style={[styles.trendBadge, perf.trend === 'recover' && styles.trendBadgeWarn]}>
                      <Text style={[styles.trendBadgeText, perf.trend === 'recover' && { color: '#F59E0B' }]}>
                        {perf.trend === 'increasing' && perf.timeBonusSec > 0
                          ? `+${perf.timeBonusSec}s AI Boost`
                          : perf.trend === 'recover'
                            ? 'Recovery Pace'
                            : 'Baseline'}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.monitorReason}>{perf.reason}</Text>

                  <View style={styles.monitorBars}>
                    {perf.dailyLog.map((d, idx) => {
                      const val = Math.max(Number(d.minutes || 0), Number(d.sessions || 0) * 10);
                      const barH = val > 0 ? Math.max(14, Math.min(44, Math.round((val / maxMin) * 44))) : 6;
                      const isToday = idx === perf.dailyLog.length - 1;
                      return (
                        <View key={d.date} style={styles.monitorBarCol}>
                          <View style={[
                            styles.monitorBar,
                            { height: barH },
                            val > 0 && styles.monitorBarActive,
                            isToday && styles.monitorBarToday,
                          ]} />
                          <Text style={[styles.monitorBarDay, isToday && { color: colors.primaryLight, fontWeight: '900' }]}>
                            {d.label || ''}
                          </Text>
                        </View>
                      );
                    })}
                  </View>

                  <View style={styles.monitorStatsRow}>
                    <View style={styles.monitorStatBox}>
                      <Text style={styles.monitorStatVal}>{perf.targetTimeSec}s</Text>
                      <Text style={styles.monitorStatLbl}>Per Move</Text>
                    </View>
                    <View style={styles.monitorStatBox}>
                      <Text style={styles.monitorStatVal}>{perf.targetSets}</Text>
                      <Text style={styles.monitorStatLbl}>Sets</Text>
                    </View>
                    <View style={styles.monitorStatBox}>
                      <Text style={styles.monitorStatVal}>{perf.completionPct}%</Text>
                      <Text style={styles.monitorStatLbl}>Done Rate</Text>
                    </View>
                    <View style={styles.monitorStatBox}>
                      <Text style={styles.monitorStatVal}>{perf.streakDays}d</Text>
                      <Text style={styles.monitorStatLbl}>Streak</Text>
                    </View>
                  </View>

                  <View style={styles.effortTuneRow}>
                    {([
                      { key: 'easy' as const, label: 'Boost (+Time)' },
                      { key: 'just_right' as const, label: 'Auto Balance' },
                      { key: 'hard' as const, label: 'Recovery (-Time)' },
                    ]).map((opt) => {
                      const on = (perf.effort || effort) === opt.key;
                      return (
                        <TouchableOpacity
                          key={opt.key}
                          onPress={async () => {
                            setEffort(opt.key);
                            await saveLocalEffort(opt.key);
                            generatePlan(variation, [], false, slot, pains, opt.key);
                          }}
                          style={[styles.effortTuneBtn, on && styles.effortTuneBtnOn]}
                        >
                          <Text style={[styles.effortTuneText, on && styles.effortTuneTextOn]}>{opt.label}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              );
            })()}

            {/* Interactive 7-Day AI Weekly Roadmap */}
            {Array.isArray(plan.weeklySchedule) && plan.weeklySchedule.length > 0 && (() => {
              const scheduleDays = plan.weeklySchedule.map((item: any, idx: number) =>
                typeof item === 'string'
                  ? { day: `Day ${idx + 1}`, dayNumber: idx + 1, focus: item, minutes: idx === 6 ? 10 : durationMin, isRest: idx === 6, badge: idx === 6 ? 'Recovery' : 'Train' }
                  : item
              );
              const safeIdx = Math.min(selectedWeekDayIdx, scheduleDays.length - 1);
              const pickedDay = scheduleDays[safeIdx] || scheduleDays[0];
              return (
                <View style={styles.roadmapCard}>
                  <View style={styles.roadmapHead}>
                    <View>
                      <Text style={styles.kicker}>7-DAY AI WEEKLY ROADMAP</Text>
                      <Text style={styles.customHead}>
                        {(plan.milestone7Day?.unlocked || plan.performance?.milestone7Day?.unlocked)
                          ? 'Week 2 Step-Up Plan Active'
                          : 'Progressive 7-Day Split'}
                      </Text>
                    </View>
                    {!!(plan.milestone7Day?.unlocked || plan.performance?.milestone7Day?.unlocked) && (
                      <View style={styles.milestoneChip}>
                        <Text style={styles.milestoneChipText}>7-DAY BADGE</Text>
                      </View>
                    )}
                  </View>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.roadmapStrip}>
                    {scheduleDays.map((d: any, idx: number) => {
                      const on = idx === safeIdx;
                      return (
                        <TouchableOpacity
                          key={`${d.day || idx}`}
                          onPress={() => setSelectedWeekDayIdx(idx)}
                          style={[styles.roadmapDayPill, on && styles.roadmapDayPillOn, d.isRest && !on && styles.roadmapDayRest]}
                        >
                          <Text style={[styles.roadmapDayTitle, on && styles.roadmapDayTitleOn]}>
                            {d.day || `Day ${idx + 1}`}
                          </Text>
                          <Text style={[styles.roadmapDayBadge, on && styles.roadmapDayTitleOn]} numberOfLines={1}>
                            {d.badge || `${d.minutes || 15}m`}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                  {!!pickedDay && (
                    <View style={styles.roadmapDetailBox}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.exName}>
                          {pickedDay.day}: {pickedDay.focus}
                        </Text>
                        <Text style={styles.exMeta}>
                          {pickedDay.isRest ? 'Active Recovery & Mobility' : `${pickedDay.minutes || 15} min guided session`}
                        </Text>
                      </View>
                      <TouchableOpacity
                        onPress={() => {
                          const targetFocus = pickedDay.isRest
                            ? ['Stretch']
                            : /upper/i.test(pickedDay.focus)
                              ? ['Arm', 'Chest']
                              : /lower|leg/i.test(pickedDay.focus)
                                ? ['Leg']
                                : /core|abs/i.test(pickedDay.focus)
                                  ? ['Abs']
                                  : ['Full Body'];
                          const targetMin = Math.max(5, Math.min(30, Number(pickedDay.minutes || durationMin)));
                          setFocusAreas(targetFocus);
                          setDurationMin(targetMin);
                          generatePlan(variation + 1, [], false, pickedDay.isRest ? 'bedtime' : slot, pains, effort, targetMin, painSeverity, targetFocus);
                        }}
                        style={styles.roadmapBuildBtn}
                      >
                        <Text style={styles.roadmapBuildText}>Build Day {pickedDay.dayNumber || safeIdx + 1}</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })()}

            <View style={styles.exHeaderRow}>
              <Text style={styles.exTitle}>EXERCISES ({plan.exercises?.length || 0})</Text>
              <Text style={styles.exSub}>Tap exercise to view or Swap</Text>
            </View>

            {(plan.exercises || []).map((ex: any, i: number) => (
              <View key={`${ex.action_id}-${i}`} style={styles.exRow}>
                <TouchableOpacity
                  style={styles.exTouchArea}
                  activeOpacity={0.75}
                  onPress={() => nav.navigate('ExerciseDetail', {
                    exerciseId: ex.exercise_id ? Number(ex.exercise_id) : (Number(ex.id) > 0 && Number(ex.id) < 90000 ? Number(ex.id) : undefined),
                    actionId: Number(ex.action_id ?? 15),
                    name: ex.name,
                    lottiePath: ex.lottie_path || null,
                  })}
                >
                  <ExerciseArt actionId={ex.action_id} uri={ex.lottie_path} size={48} style={styles.exThumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exName} numberOfLines={1}>{ex.name}</Text>
                    <Text style={styles.exMeta}>
                      {ex.time_sec || bmiProfile.timeSec}s work · {ex.rest_sec || bmiProfile.restSec}s rest
                    </Text>
                    {!!ex.note && <Text style={styles.exNote} numberOfLines={2}>{ex.note}</Text>}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setSwapIndex(i)} style={styles.swapBtn}>
                  <Text style={styles.swapText}>Swap</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => removeExercise(i)} style={styles.removeBtn}>
                  <Icon name="close" size={14} color={colors.textMuted} />
                </TouchableOpacity>
              </View>
            ))}
          </>
        )}
      </ScrollView>

      {!!plan?.exercises?.length && !loading && (
        <View style={styles.footer}>
          <Button
            title="Start Workout"
            onPress={startWorkout}
            full
            icon={<Icon name="play" size={16} color={colors.white} />}
          />
        </View>
      )}

      {/* Exercise Swap Picker Modal */}
      <Modal visible={swapIndex !== null} transparent animationType="slide" onRequestClose={() => setSwapIndex(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Swap Exercise</Text>
              <TouchableOpacity onPress={() => setSwapIndex(null)}>
                <Icon name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 380 }}>
              {safeSwapExercises.map((ex) => (
                <TouchableOpacity key={ex.id} style={styles.swapOption} onPress={() => replaceExercise(ex)}>
                  <ExerciseArt actionId={ex.action_id} uri={ex.lottie_path} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exName}>{ex.name}</Text>
                    <Text style={styles.exMeta}>{ex.primary_muscle || 'Full body'}</Text>
                  </View>
                  <Icon name="chevron" size={15} color={colors.primaryLight} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
      <TimePickerModal
        visible={pickerSlot !== null}
        initialTime={pickerSlot === 'evening' ? schedule.eveningTime : schedule.morningTime}
        onClose={() => setPickerSlot(null)}
        onConfirm={(t) => {
          const target = pickerSlot;
          setPickerSlot(null);
          if (target === 'morning') updateSchedulePref({ morningTime: t, morningEnabled: true });
          else if (target === 'evening') updateSchedulePref({ eveningTime: t, eveningEnabled: true });
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  header: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
  },
  back: {
    width: 38, height: 38, borderRadius: 13, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center', ...shadows.card,
  },
  kicker: { ...typography.tiny, color: colors.primaryLight, fontWeight: '900', letterSpacing: 1 },
  title: { ...typography.h3, color: colors.primaryLight, marginTop: 2 },
  voiceHeaderBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8,
  },
  voiceHeaderBtnOn: { backgroundColor: colors.primary },
  voiceHeaderText: { color: colors.primaryLight, fontSize: 12, fontWeight: '800' },

  scroll: { paddingHorizontal: spacing.lg, paddingBottom: 28 },
  bmiCard: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: spacing.md, ...shadows.card },
  bmiTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  bmiLabel: { ...typography.tiny, color: colors.textMuted, fontWeight: '800', letterSpacing: 0.7 },
  bmiValueRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  bmiNum: { ...typography.h2, color: colors.text },
  bmiPill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  bmiPillText: { fontSize: 11, fontWeight: '800' },
  bmiHint: { ...typography.tiny, color: colors.textSecondary, marginTop: 4 },
  metricMiniRow: { flexDirection: 'row', gap: 8 },
  miniInputBox: {
    minWidth: 74, backgroundColor: colors.canvas, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border, paddingVertical: 6, paddingHorizontal: 8, alignItems: 'center',
  },
  miniInputLabel: { fontSize: 9, fontWeight: '900', color: colors.textMuted },
  miniInput: {
    fontSize: 15, fontWeight: '800', color: colors.text, textAlign: 'center',
    paddingVertical: 4, includeFontPadding: false, textAlignVertical: 'center', minHeight: 36, width: '100%',
  },

  painTitle: { ...typography.caption, color: colors.primaryLight, fontWeight: '800', marginTop: 14, marginBottom: 8 },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  chip: {
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: radius.pill,
    backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border,
  },
  chipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 12, color: colors.textSecondary, fontWeight: '700' },
  chipTextOn: { color: colors.white },

  actionRow: { flexDirection: 'row', gap: 10, marginTop: spacing.md },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    height: 42, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.redBorder,
  },
  actionBtnOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  actionBtnText: { color: colors.primaryLight, fontSize: 12, fontWeight: '800' },

  customCard: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: spacing.md,
    marginTop: spacing.md, ...shadows.card,
  },
  customHead: { ...typography.bodyBold, color: colors.primaryLight, marginBottom: 4 },
  customLabel: { ...typography.tiny, color: colors.textMuted, fontWeight: '800', marginTop: 10, marginBottom: 6, textTransform: 'uppercase' },
  customBtnRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  applyCustomBtn: {
    flex: 1.5, height: 42, borderRadius: radius.md, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  applyCustomText: { color: colors.white, fontSize: 12, fontWeight: '900', letterSpacing: 0.5 },
  builderLinkBtn: {
    flex: 1, height: 42, borderRadius: radius.md, backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  builderLinkText: { color: colors.primaryLight, fontSize: 12, fontWeight: '800' },

  loadingCard: {
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: spacing.xl,
    marginTop: spacing.lg, alignItems: 'center', gap: 12, ...shadows.card,
  },
  loadingText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },

  planHero: { padding: spacing.lg, marginTop: spacing.md, ...shadows.button },
  planTagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  planTag: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  planTagText: { color: colors.white, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
  painBadge: { backgroundColor: '#2A1809', borderWidth: 1, borderColor: '#52340B', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  painBadgeText: { color: '#F59E0B', fontSize: 10, fontWeight: '900' },
  planTitle: { color: colors.white, fontSize: 20, fontWeight: '900', marginTop: 10, lineHeight: 26 },
  planSummary: { color: 'rgba(255,255,255,0.9)', fontSize: 13, lineHeight: 19, marginTop: 6 },
  speakCta: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7,
    backgroundColor: colors.white, borderRadius: radius.pill, paddingVertical: 10, paddingHorizontal: 14, marginTop: 14,
  },
  speakCtaText: { color: colors.primary, fontSize: 12, fontWeight: '800' },

  exHeaderRow: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    marginTop: spacing.lg, marginBottom: spacing.sm,
  },
  exTitle: { ...typography.tiny, color: colors.primaryLight, fontWeight: '900', letterSpacing: 0.7 },
  exSub: { ...typography.tiny, color: colors.textMuted },
  exRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, padding: spacing.sm, marginBottom: spacing.sm, ...shadows.card,
  },
  exTouchArea: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  analyzePainBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    backgroundColor: colors.primary, borderRadius: radius.pill, paddingVertical: 9, marginTop: 12,
  },
  analyzePainBtnText: { color: colors.white, fontSize: 12, fontWeight: '800' },
  painReportBox: {
    backgroundColor: '#180B0D', borderRadius: radius.lg, padding: spacing.md,
    marginTop: spacing.md, borderWidth: 1, borderColor: colors.redBorder,
  },
  painReportHead: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  painReportTitle: { ...typography.caption, color: colors.primaryLight, fontWeight: '900' },
  painReportText: { fontSize: 12, color: colors.textSecondary, lineHeight: 18 },
  exThumb: { backgroundColor: colors.redTint, borderRadius: 10, overflow: 'hidden' },
  exName: { ...typography.caption, color: colors.text, fontWeight: '800' },
  exMeta: { ...typography.tiny, color: colors.textSecondary, marginTop: 2 },
  exNote: { fontSize: 11, color: colors.primaryLight, marginTop: 2 },
  swapBtn: { backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  swapText: { color: colors.primaryLight, fontSize: 11, fontWeight: '800' },
  removeBtn: { padding: 4 },

  footer: {
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    backgroundColor: colors.canvas, borderTopWidth: 1, borderTopColor: colors.border,
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: colors.surface, borderTopWidth: 1, borderColor: colors.border, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: spacing.lg },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { ...typography.h3, color: colors.primaryLight },
  swapOption: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.divider,
  },
  slotSwitch: { flexDirection: 'row', gap: 8, paddingBottom: 8 },
  slotTab: {
    height: 36, paddingHorizontal: 14, borderRadius: radius.pill, backgroundColor: colors.surface,
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border,
  },
  slotTabOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  slotTabText: { fontSize: 12, fontWeight: '800', color: colors.textSecondary },
  slotTabTextOn: { color: colors.white },
  quickDurRow: {
    flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: spacing.sm, flexWrap: 'wrap',
  },
  quickDurLabel: { fontSize: 11, fontWeight: '800', color: colors.textSecondary, marginRight: 2 },
  quickDurPill: {
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  quickDurPillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  quickDurText: { fontSize: 11, fontWeight: '800', color: colors.textSecondary },
  quickDurTextOn: { color: colors.white },
  severityRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, flexWrap: 'wrap',
  },
  severityLabel: { fontSize: 11, fontWeight: '800', color: colors.textSecondary },
  severityBtn: {
    paddingHorizontal: 11, paddingVertical: 6, borderRadius: radius.pill,
    backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border,
  },
  severityBtnOn: { backgroundColor: colors.redTint, borderColor: colors.primaryLight },
  severityText: { fontSize: 11, fontWeight: '800', color: colors.textSecondary },
  severityTextOn: { color: colors.primaryLight },
  roadmapCard: {
    backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.md,
    marginTop: spacing.md, borderWidth: 1, borderColor: colors.redBorder, ...shadows.card,
  },
  roadmapHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  milestoneChip: {
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4,
  },
  milestoneChipText: { fontSize: 10, fontWeight: '900', color: colors.primaryLight },
  roadmapStrip: { flexDirection: 'row', gap: 8, paddingVertical: 4 },
  roadmapDayPill: {
    minWidth: 74, borderRadius: radius.md, paddingHorizontal: 10, paddingVertical: 8,
    backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border, alignItems: 'center',
  },
  roadmapDayPillOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  roadmapDayRest: { backgroundColor: '#180B0D', borderColor: colors.redBorder },
  roadmapDayTitle: { fontSize: 11, fontWeight: '900', color: colors.text },
  roadmapDayTitleOn: { color: colors.white },
  roadmapDayBadge: { fontSize: 10, fontWeight: '700', color: colors.textMuted, marginTop: 2 },
  roadmapDetailBox: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10,
    backgroundColor: '#180B0D', borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.md, padding: 10,
  },
  roadmapBuildBtn: {
    backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 7,
  },
  roadmapBuildText: { color: colors.white, fontSize: 11, fontWeight: '800' },
  todayBanner: {
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.md, paddingHorizontal: 12, paddingVertical: 8, marginBottom: spacing.md,
  },
  todayBannerText: { fontSize: 11, fontWeight: '700', color: colors.primaryLight },
  voiceScheduleCard: {
    backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.md,
    marginTop: spacing.md, borderWidth: 1, borderColor: colors.redBorder, ...shadows.card,
  },
  voiceScheduleHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  voiceSlotRow: {
    flexDirection: 'row', alignItems: 'center', gap: 8,
    paddingVertical: 8, borderTopWidth: 1, borderTopColor: colors.divider,
  },
  timePill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5,
  },
  timePillText: { fontSize: 12, fontWeight: '900', color: colors.primaryLight },
  testVoicePill: {
    width: 30, height: 30, borderRadius: 15, backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder,
    alignItems: 'center', justifyContent: 'center',
  },
  monitorCard: {
    backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.md,
    marginTop: spacing.md, borderWidth: 1, borderColor: colors.redBorder, ...shadows.card,
  },
  monitorHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  trendBadge: {
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5,
  },
  trendBadgeWarn: { backgroundColor: '#2A1809', borderColor: '#52340B' },
  trendBadgeText: { fontSize: 10, fontWeight: '900', color: colors.primaryLight },
  monitorReason: { fontSize: 12, color: colors.textSecondary, marginTop: 6, lineHeight: 17 },
  monitorBars: {
    flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between',
    height: 64, marginTop: 12, paddingTop: 6, gap: 6,
  },
  monitorBarCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  monitorBar: { width: '65%', borderRadius: 4, backgroundColor: colors.border },
  monitorBarActive: { backgroundColor: '#991B1B' },
  monitorBarToday: { backgroundColor: colors.primary },
  monitorBarDay: { fontSize: 10, color: colors.textMuted, marginTop: 4, fontWeight: '700' },
  monitorStatsRow: {
    flexDirection: 'row', gap: 8, marginTop: 12,
    borderTopWidth: 1, borderTopColor: colors.divider, paddingTop: 10,
  },
  monitorStatBox: { flex: 1, alignItems: 'center' },
  monitorStatVal: { fontSize: 14, fontWeight: '900', color: colors.text },
  monitorStatLbl: { fontSize: 10, color: colors.textMuted, marginTop: 2 },
  effortTuneRow: { flexDirection: 'row', gap: 6, marginTop: 12 },
  effortTuneBtn: {
    flex: 1, paddingVertical: 7, borderRadius: radius.pill, backgroundColor: colors.canvas,
    borderWidth: 1, borderColor: colors.border, alignItems: 'center',
  },
  effortTuneBtnOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  effortTuneText: { fontSize: 10, fontWeight: '800', color: colors.textSecondary },
  effortTuneTextOn: { color: colors.white },
});
