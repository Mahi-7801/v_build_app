import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, TextInput, ActivityIndicator, Modal, Alert,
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
import { GradientBox } from '../onboarding/design';
import { aiApi, exercisesApi, healthApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { buildLocalPlan } from '../onboarding/plan';
import {
  PAIN_OPTIONS, buildVoiceCoachScript, computeBmiProfile, loadActiveAiPlan,
  normalizePainList, saveActiveAiPlan, speakCoachText, stopCoachSpeech, togglePainSelection,
} from '../utils/bmiPlan';

type Props = NativeStackScreenProps<RootStackParamList, 'AiPlan'>;

const FOCUS_CHOICES = ['Full Body', 'Abs', 'Arm', 'Chest', 'Leg', 'Stretch'] as const;
const LEVEL_CHOICES = ['beginner', 'intermediate', 'advanced'] as const;
const DURATION_CHOICES = [7, 12, 15, 20, 25] as const;

export default function AiPlanScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<Props['route']>();
  const { initialMode = 'ai', autoSpeak = false } = route.params || {};
  const { user, profile, settings, lang, updateProfile, updateSettings } = useAppStore();

  const [weightInput, setWeightInput] = useState(String(profile.weightKg || settings.weight_kg || '70'));
  const [heightInput, setHeightInput] = useState(String(profile.heightCm || settings.height_cm || '172'));
  const [focusAreas, setFocusAreas] = useState<string[]>(
    profile.focusAreas?.length ? profile.focusAreas : ['Full Body']
  );
  const [level, setLevel] = useState<string>(profile.pushupLevel || 'beginner');
  const [durationMin, setDurationMin] = useState<number>(15);
  const [pains, setPains] = useState<string[]>(
    profile.concerns?.length ? profile.concerns : ['No pain']
  );

  const [plan, setPlan] = useState<any>(null);
  const [dbExercises, setDbExercises] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [variation, setVariation] = useState(0);
  const [excludeTitles, setExcludeTitles] = useState<string[]>([]);
  const [customizeOpen, setCustomizeOpen] = useState(initialMode === 'pain');
  const [swapIndex, setSwapIndex] = useState<number | null>(null);
  const [speaking, setSpeaking] = useState(false);

  const weightKg = Math.max(25, Math.min(250, Number(weightInput) || 70));
  const heightCm = Math.max(100, Math.min(240, Number(heightInput) || 172));
  const bmiProfile = useMemo(() => computeBmiProfile(weightKg, heightCm), [weightKg, heightCm]);

  const buildPayload = useCallback((nextVar: number, excludes: string[]) => ({
    gender: profile.gender || settings.gender || 'other',
    goal: initialMode === 'bmi' ? bmiProfile.recommendedGoal : (profile.mainGoal || profile.goal || settings.goal_type || 'keep_fit'),
    focusAreas: focusAreas.length ? focusAreas : ['Full Body'],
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
    variation: nextVar,
    excludeTitles: excludes,
    lockFocus: true,
  }), [profile, settings, initialMode, bmiProfile.recommendedGoal, focusAreas, level, pains, weightKg, heightCm, durationMin]);

  const generatePlan = useCallback(async (nextVar = variation, excludes = excludeTitles, speakAfter = false) => {
    setLoading(true);
    const payload = buildPayload(nextVar, excludes);
    let nextPlan: any = null;
    try {
      const res = await aiApi.generate(payload);
      if (res.data?.title && Array.isArray(res.data?.exercises) && res.data.exercises.length) {
        nextPlan = res.data;
      }
    } catch { /* fallback locally */ }

    if (!nextPlan) {
      nextPlan = buildLocalPlan(payload as any, { variation: nextVar, durationMin, lang });
    }
    setPlan(nextPlan);
    await saveActiveAiPlan(nextPlan);
    setLoading(false);

    if (speakAfter) {
      const script = buildVoiceCoachScript({
        bmiProfile,
        painAreas: pains,
        planTitle: nextPlan.title,
        firstExercise: nextPlan.exercises?.[0]?.name,
        exerciseCount: nextPlan.exercises?.length,
        lang,
      });
      setSpeaking(true);
      speakCoachText(script, lang, settings?.voice_rate, () => setSpeaking(false));
    }
  }, [variation, excludeTitles, buildPayload, durationMin, lang, bmiProfile, pains, settings?.voice_rate]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [exRes, healthRes, saved] = await Promise.all([
          exercisesApi.list({ limit: 200 }).catch(() => ({ data: { items: [] } })),
          user ? healthApi.list().catch(() => ({ data: { records: [] } })) : Promise.resolve({ data: { records: [] } }),
          loadActiveAiPlan(),
        ]);
        if (!active) return;
        const rows = exRes.data?.items || [];
        setDbExercises(rows);
        const recs = (healthRes.data?.records || []).filter((r: any) => Number(r.weight_kg) > 0);
        if (recs.length) {
          setWeightInput(String(Number(recs[recs.length - 1].weight_kg)));
        }
        if (saved && initialMode === 'ai' && !autoSpeak) {
          setPlan(saved);
        } else {
          await generatePlan(0, [], !!autoSpeak);
        }
      } catch {
        if (active) await generatePlan(0, [], !!autoSpeak);
      }
    })();
    return () => {
      active = false;
      stopCoachSpeech();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const voiceScript = useMemo(() => buildVoiceCoachScript({
    bmiProfile,
    painAreas: pains,
    planTitle: plan?.title,
    firstExercise: plan?.exercises?.[0]?.name,
    exerciseCount: plan?.exercises?.length,
    lang,
  }), [bmiProfile, pains, plan, lang]);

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
    }).catch(() => {});
    if (user) {
      updateSettings({ height_cm: heightCm, weight_kg: weightKg } as any).catch(() => {});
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
          <Icon name="bell" size={14} color={speaking ? colors.white : colors.primary} />
          <Text style={[styles.voiceHeaderText, speaking && { color: colors.white }]}>
            {speaking ? 'Stop' : 'Voice'}
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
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
                  onPress={() => setPains(togglePainSelection(pains, p))}
                  style={[styles.chip, on && styles.chipOn]}
                >
                  <Text style={[styles.chipText, on && styles.chipTextOn]}>{p}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Action Strip */}
        <View style={styles.actionRow}>
          <TouchableOpacity onPress={showAnother} disabled={loading} style={styles.actionBtn}>
            <Icon name="share" size={14} color={colors.primary} />
            <Text style={styles.actionBtnText}>Show another plan</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setCustomizeOpen(!customizeOpen)} style={[styles.actionBtn, customizeOpen && styles.actionBtnOn]}>
            <Icon name="filter" size={14} color={customizeOpen ? colors.white : colors.primary} />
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
                    {plan.generatedBy === 'groq' ? 'GROQ AI COACH' : 'SMART BMI COACH'}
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
                <Icon name="bell" size={14} color={colors.primary} />
                <Text style={styles.speakCtaText}>
                  {speaking ? 'Stop Spoken BMI Coaching' : 'Listen to BMI & Pain Plan Voice Coach'}
                </Text>
              </TouchableOpacity>
            </GradientBox>

            <View style={styles.exHeaderRow}>
              <Text style={styles.exTitle}>EXERCISES ({plan.exercises?.length || 0})</Text>
              <Text style={styles.exSub}>Tap Swap to customize any move</Text>
            </View>

            {(plan.exercises || []).map((ex: any, i: number) => (
              <View key={`${ex.action_id}-${i}`} style={styles.exRow}>
                <ExerciseArt actionId={ex.action_id} uri={ex.lottie_path} size={48} style={styles.exThumb} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.exName} numberOfLines={1}>{ex.name}</Text>
                  <Text style={styles.exMeta}>
                    {ex.time_sec || bmiProfile.timeSec}s work · {ex.rest_sec || bmiProfile.restSec}s rest
                  </Text>
                  {!!ex.note && <Text style={styles.exNote} numberOfLines={2}>{ex.note}</Text>}
                </View>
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
              {dbExercises.slice(0, 60).map((ex) => (
                <TouchableOpacity key={ex.id} style={styles.swapOption} onPress={() => replaceExercise(ex)}>
                  <ExerciseArt actionId={ex.action_id} uri={ex.lottie_path} size={38} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exName}>{ex.name}</Text>
                    <Text style={styles.exMeta}>{ex.primary_muscle || 'Full body'}</Text>
                  </View>
                  <Icon name="chevron" size={15} color={colors.primary} />
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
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
    width: 38, height: 38, borderRadius: 13, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center', ...shadows.card,
  },
  kicker: { ...typography.tiny, color: colors.primary, fontWeight: '900', letterSpacing: 1 },
  title: { ...typography.h3, color: colors.text, marginTop: 2 },
  voiceHeaderBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#EAF0FF', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8,
  },
  voiceHeaderBtnOn: { backgroundColor: colors.primary },
  voiceHeaderText: { color: colors.primary, fontSize: 12, fontWeight: '800' },

  scroll: { paddingHorizontal: spacing.lg, paddingBottom: 28 },
  bmiCard: { backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.md, ...shadows.card },
  bmiTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 },
  bmiLabel: { ...typography.tiny, color: colors.textMuted, fontWeight: '800', letterSpacing: 0.7 },
  bmiValueRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  bmiNum: { ...typography.h2, color: colors.text },
  bmiPill: { borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  bmiPillText: { fontSize: 11, fontWeight: '800' },
  bmiHint: { ...typography.tiny, color: colors.textSecondary, marginTop: 4 },
  metricMiniRow: { flexDirection: 'row', gap: 8 },
  miniInputBox: {
    width: 58, backgroundColor: colors.canvas, borderRadius: radius.md,
    borderWidth: 1, borderColor: colors.border, paddingVertical: 4, paddingHorizontal: 8, alignItems: 'center',
  },
  miniInputLabel: { fontSize: 9, fontWeight: '900', color: colors.textMuted },
  miniInput: { fontSize: 14, fontWeight: '800', color: colors.text, textAlign: 'center', padding: 0, width: '100%' },

  painTitle: { ...typography.caption, color: colors.text, fontWeight: '800', marginTop: 14, marginBottom: 8 },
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
    height: 42, borderRadius: radius.lg, backgroundColor: colors.white, borderWidth: 1, borderColor: '#C8D8FF',
  },
  actionBtnOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  actionBtnText: { color: colors.primary, fontSize: 12, fontWeight: '800' },

  customCard: {
    backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.md,
    marginTop: spacing.md, ...shadows.card,
  },
  customHead: { ...typography.bodyBold, color: colors.text, marginBottom: 4 },
  customLabel: { ...typography.tiny, color: colors.textMuted, fontWeight: '800', marginTop: 10, marginBottom: 6, textTransform: 'uppercase' },
  customBtnRow: { flexDirection: 'row', gap: 8, marginTop: 14 },
  applyCustomBtn: {
    flex: 1.5, height: 42, borderRadius: radius.md, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  applyCustomText: { color: colors.white, fontSize: 12, fontWeight: '900', letterSpacing: 0.5 },
  builderLinkBtn: {
    flex: 1, height: 42, borderRadius: radius.md, backgroundColor: '#EAF0FF',
    alignItems: 'center', justifyContent: 'center',
  },
  builderLinkText: { color: colors.primary, fontSize: 12, fontWeight: '800' },

  loadingCard: {
    backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.xl,
    marginTop: spacing.lg, alignItems: 'center', gap: 12, ...shadows.card,
  },
  loadingText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },

  planHero: { padding: spacing.lg, marginTop: spacing.md, ...shadows.button },
  planTagRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  planTag: { backgroundColor: 'rgba(255,255,255,0.2)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  planTagText: { color: colors.white, fontSize: 10, fontWeight: '900', letterSpacing: 0.6 },
  painBadge: { backgroundColor: '#FEF3C7', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  painBadgeText: { color: '#92400E', fontSize: 10, fontWeight: '900' },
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
  exTitle: { ...typography.tiny, color: colors.textSecondary, fontWeight: '900', letterSpacing: 0.7 },
  exSub: { ...typography.tiny, color: colors.textMuted },
  exRow: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    backgroundColor: colors.white, borderRadius: radius.lg, padding: spacing.sm, marginBottom: spacing.sm, ...shadows.card,
  },
  exThumb: { backgroundColor: '#EAF0FF', borderRadius: 10, overflow: 'hidden' },
  exName: { ...typography.caption, color: colors.text, fontWeight: '800' },
  exMeta: { ...typography.tiny, color: colors.textSecondary, marginTop: 2 },
  exNote: { fontSize: 11, color: colors.primary, marginTop: 2 },
  swapBtn: { backgroundColor: '#EAF0FF', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 },
  swapText: { color: colors.primary, fontSize: 11, fontWeight: '800' },
  removeBtn: { padding: 4 },

  footer: {
    paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    backgroundColor: colors.canvas, borderTopWidth: 1, borderTopColor: colors.border,
  },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, padding: spacing.lg },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  modalTitle: { ...typography.h3, color: colors.text },
  swapOption: {
    flexDirection: 'row', alignItems: 'center', gap: 10,
    paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.divider,
  },
});
