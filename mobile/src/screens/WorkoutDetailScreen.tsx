import React, { useEffect, useMemo, useState } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { ExerciseArt } from '../components/ExerciseArt';
import { plansApi, exploreApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { computeBmiProfile, normalizePainList } from '../utils/bmiPlan';
import { findConflictingExercises, replaceConflictingExercises } from '../utils/healthFilter';
import { formatPlanMinutes, isInternalVariantWorkout, isStretchWorkout } from '../data/workoutFilters';
import type { PlanDetail } from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'WorkoutDetail'>;

export default function WorkoutDetailScreen({ route }: Props) {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { workoutId, planCode, planId } = route.params || {};
  const { user, profile, settings, lang } = useAppStore();
  const [detail, setDetail] = useState<PlanDetail | null>(null);
  const [workout, setWorkout] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [switchingAlt, setSwitchingAlt] = useState(false);
  const [selectedDay, setSelectedDay] = useState(0);
  const activePains = useMemo(() => normalizePainList(profile.concerns), [profile.concerns]);
  const [painSafeMode, setPainSafeMode] = useState(() => activePains.length > 0);
  useEffect(() => {
    if (activePains.length > 0) setPainSafeMode(true);
  }, [activePains.length]);

  const bmiProfile = useMemo(
    () => computeBmiProfile(profile.weightKg || settings.weight_kg, profile.heightCm || settings.height_cm),
    [profile.weightKg, settings.weight_kg, profile.heightCm, settings.height_cm],
  );

  const load = React.useCallback(async () => {
    setSelectedDay(0);
    setLoading(true);
    try {
      if (workoutId && planCode) {
        const [wRes, pRes] = await Promise.allSettled([
          exploreApi.workout(workoutId, lang),
          plansApi.detail(planCode),
        ]);
        const wk = wRes.status === 'fulfilled' ? wRes.value.data?.workout : null;
        if (wk) setWorkout(wk);
        if (pRes.status === 'fulfilled') {
          setDetail(pRes.value.data);
        } else {
          const fallbackTarget = wk?.planCode || (planId ? String(planId) : '');
          if (fallbackTarget && fallbackTarget !== planCode) {
            const p = await plansApi.detail(fallbackTarget);
            setDetail(p.data);
          }
        }
      } else if (workoutId) {
        const { data } = await exploreApi.workout(workoutId, lang);
        setWorkout(data.workout);
        const code = data.workout?.planCode;
        if (code) {
          try {
            const p = await plansApi.detail(code);
            setDetail(p.data);
          } catch {
            if (planId) {
              const p = await plansApi.detail(planId);
              setDetail(p.data);
            }
          }
        }
      } else {
        try {
          const p = await plansApi.detail(planCode || String(planId));
          setDetail(p.data);
        } catch {
          if (planId && String(planId) !== String(planCode)) {
            const p = await plansApi.detail(planId);
            setDetail(p.data);
          }
        }
      }
    } catch { /* keep empty state */ }
    finally { setLoading(false); }
  }, [workoutId, planCode, planId, lang]);

  useEffect(() => { load(); }, [load]);

  const start = async () => {
    if (!detail) return;
    setStarting(true);
    try {
      await plansApi.start(detail.plan.id);
      useAppStore.getState().refreshUser().catch(() => {});
    } catch { /* offline play still works */ }
    setStarting(false);
    nav.navigate('Player', {
      planId: detail.plan.id,
      planCode: detail.plan.code,
      title: workout?.name || detail.plan.name,
      items: displayedItems,
    });
  };

  const customizePlan = () => {
    const title = workout?.name || detail?.plan?.name || 'Custom Workout';
    const exIds = Array.from(new Set(displayedItems.map((it) => Number(it.exercise_id || 0)).filter(Boolean)));
    nav.navigate('CustomWorkoutBuilder', {
      initialName: `${title} (Custom)`,
      initialExerciseIds: exIds,
    });
  };

  const showAnotherPlan = async () => {
    if (switchingAlt) return;
    setSwitchingAlt(true);
    try {
      const cat = detail?.plan?.category || undefined;
      const curIsStretch = isStretchWorkout(detail?.plan?.name || '', cat);
      const res = await plansApi.list({ category: cat, limit: 60 });
      const candidates = (res.data?.items || []).filter(
        (p: any) =>
          p.id !== detail?.plan?.id
          && p.code !== detail?.plan?.code
          && (!p.is_pro || user?.is_pro)
          && !isInternalVariantWorkout(p.name, p.code)
          && !/stamina_core_pelvic/i.test(String(p.code || ''))
          && (curIsStretch || !isStretchWorkout(p.name, p.category))
      );
      if (candidates.length) {
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        nav.replace('WorkoutDetail', { planId: pick.id, planCode: pick.code });
        return;
      }
      nav.navigate('AiPlan', { initialMode: 'ai' });
    } catch {
      nav.navigate('AiPlan', { initialMode: 'ai' });
    } finally {
      setSwitchingAlt(false);
    }
  };

  if (loading) {
    return <View style={[styles.root, styles.center]}><ActivityIndicator color={colors.primary} size="large" /></View>;
  }

  const plan = detail?.plan;
  const allItems = detail?.items || [];
  const days = detail?.days || [];
  // Multi-day plans (e.g. 7__4_beginner has 28 days) must be played one day at a time.
  const activeDay = days[selectedDay];
  const rawDayItems = activeDay ? allItems.filter((i) => i.day_id === activeDay.id) : allItems;
  // Never display identical repeated exercises within the same workout day.
  const dayItems = (() => {
    const seen = new Set<string>();
    const unique: any[] = [];
    for (const item of rawDayItems) {
      const k = String(item?.name || item?.exercise_id || item?.action_id || '').trim().toLowerCase();
      if (k && seen.has(k)) continue;
      if (k) seen.add(k);
      unique.push({ ...item, sequence: unique.length + 1 });
    }
    return unique;
  })();
  const conflicts = findConflictingExercises(dayItems, profile.concerns, bmiProfile.category);
  const conflictIdSet = new Set(conflicts.map((c: any) => String(c.id ?? c.name)));
  const displayedItems = painSafeMode && conflicts.length
    ? replaceConflictingExercises(dayItems, profile.concerns, bmiProfile.category, {
        title: plan?.name,
        category: plan?.category,
        code: plan?.code,
      })
    : dayItems;
  const minutes = displayedItems.length
    ? Math.max(3, Math.round(displayedItems.reduce((a, i) => a + i.time_sec + i.rest_sec, 0) / 60))
    : formatPlanMinutes(plan?.duration_sec, workout?.minutes || 7);
  const locked = ((workout?.lock === '1_1') || !!plan?.is_pro) && !user?.is_pro;

  if (!detail && !workout) {
    return (
      <SafeAreaView style={styles.root}>
        <View style={styles.topBar}>
          <TouchableOpacity onPress={() => nav.goBack()} style={styles.iconBtn}>
            <Icon name="back" size={22} color={colors.text} />
          </TouchableOpacity>
        </View>
        <View style={[styles.center, { flex: 1, padding: spacing.xl }]}>
          <Icon name="info" size={40} color={colors.textMuted} />
          <Text style={[styles.title, { textAlign: 'center' }]}>Workout data unavailable</Text>
          <Text style={[styles.desc, { textAlign: 'center' }]}>Please check your connection and open the workout again.</Text>
          <View style={{ marginTop: spacing.lg, width: '100%', maxWidth: 220 }}>
            <Button title="Retry" full onPress={load} />
          </View>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => nav.goBack()} style={styles.iconBtn}>
          <Icon name="back" size={22} color={colors.text} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          <ExerciseArt actionId={displayedItems[0]?.action_id} uri={displayedItems[0]?.lottie_path} size={170} />
          {locked && (
            <View style={styles.proBadge}><Icon name="lock" size={13} color="#FDE047" /><Text style={styles.proText}>V_BUILD_PRO</Text></View>
          )}
        </View>

        <Text style={styles.title}>{workout?.name || plan?.name || 'Workout'}</Text>
        <Text style={styles.desc}>{workout?.description || plan?.description || 'A quick, effective workout you can do anywhere — no equipment needed.'}</Text>

        <View style={styles.facts}>
          <Fact icon="clock" value={`${minutes || workout?.minutes || 7} min`} label="Duration" />
          <Fact icon="dumbbell" value={String(displayedItems.length || plan?.total_exercises || 0)} label="Exercises" />
          <Fact icon="flame" value={String(plan?.level || workout?.level || 1)} label="Level" />
        </View>

        {conflicts.length > 0 && (
          <View style={[styles.safetyBanner, painSafeMode && styles.safetyBannerSafe]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.safetyTitle, painSafeMode && { color: '#EF4444' }]}>
                {painSafeMode
                  ? `Pain-Safe Active · ${conflicts.length} move${conflicts.length > 1 ? 's' : ''} adapted`
                  : `${conflicts.length} exercise${conflicts.length > 1 ? 's' : ''} may strain ${activePains.length ? activePains.join('/') : 'your BMI profile'}`}
              </Text>
              <Text style={styles.safetySub}>
                {painSafeMode
                  ? 'Conflicting moves have been replaced with low-impact alternatives.'
                  : 'Tap Make Pain-Safe to swap risky exercises automatically.'}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => setPainSafeMode((v) => !v)}
              style={[styles.safetyBtn, painSafeMode && styles.safetyBtnOn]}
            >
              <Text style={[styles.safetyBtnText, painSafeMode && { color: colors.white }]}>
                {painSafeMode ? 'Original' : 'Make Pain-Safe'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {days.length > 1 && (
          <View style={styles.dayPicker}>
            <Text style={styles.sectionTitle}>Choose a day</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {days.map((d, i) => (
                <TouchableOpacity
                  key={d.id}
                  onPress={() => setSelectedDay(i)}
                  style={[styles.dayChip, selectedDay === i && styles.dayChipActive]}
                >
                  <Text style={[styles.dayChipText, selectedDay === i && styles.dayChipTextActive]}>Day {d.day_index}</Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        )}

        {!!displayedItems.length && (
          <View style={styles.exerciseList}>
            <Text style={styles.sectionTitle}>Exercises {days.length > 1 ? `· Day ${activeDay?.day_index}` : ''}</Text>
            {displayedItems.map((it, i) => {
              const orig = dayItems[i];
              const isConflictOrig = !painSafeMode && conflictIdSet.has(String(it.id ?? it.name));
              const wasSwapped = painSafeMode && orig && orig.name !== it.name;
              return (
                <TouchableOpacity
                  key={`${it.id || i}-${it.name}`}
                  style={styles.exerciseRow}
                  onPress={() => nav.navigate('ExerciseDetail', {
                    exerciseId: it.exercise_id || undefined,
                    actionId: it.action_id,
                    name: it.name || undefined,
                  })}
                >
                  <View style={styles.num}><Text style={styles.numText}>{i + 1}</Text></View>
                  <ExerciseArt actionId={it.action_id} uri={it.lottie_path} size={42} glyph="◉" style={styles.thumb} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.exName}>{it.name || it.slug || `Exercise ${it.action_id}`}</Text>
                    <Text style={styles.exMeta}>
                      {it.time_sec}s · {it.rest_sec}s rest
                      {isConflictOrig ? ' · Caution for joint/BMI' : wasSwapped ? ` · Safe swap for ${orig.name}` : ''}
                    </Text>
                  </View>
                  <Icon name="chevron" size={16} color={colors.textMuted} />
                </TouchableOpacity>
              );
            })}
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {locked ? (
          <Button title="Unlock V_BUILD_PRO" onPress={() => nav.navigate('Pro')} full icon={<Icon name="lock" size={18} color="#FDE047" />} />
        ) : (
          <>
            <View style={styles.secondaryActions}>
              <TouchableOpacity onPress={customizePlan} style={styles.secBtn}>
                <Icon name="filter" size={14} color={colors.primaryLight} />
                <Text style={styles.secBtnText}>Customize</Text>
              </TouchableOpacity>
              <TouchableOpacity onPress={showAnotherPlan} disabled={switchingAlt} style={styles.secBtn}>
                <Icon name="share" size={14} color={colors.primaryLight} />
                <Text style={styles.secBtnText}>{switchingAlt ? 'Loading...' : 'Show another plan'}</Text>
              </TouchableOpacity>
            </View>
            <Button title="Start workout" onPress={start} loading={starting} full icon={<Icon name="play" size={16} color={colors.white} />} />
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

function Fact({ icon, value, label }: { icon: any; value: string; label: string }) {
  return (
    <View style={[styles.fact, shadows.card]}>
      <Icon name={icon} size={18} color={colors.primaryLight} />
      <Text style={styles.factValue}>{value}</Text>
      <Text style={styles.factLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  center: { alignItems: 'center', justifyContent: 'center' },
  topBar: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center', ...shadows.card },
  content: { padding: spacing.lg, paddingBottom: 30 },
  hero: {
    height: 210, borderRadius: radius.xl, marginTop: spacing.md,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
    ...shadows.button,
  },
  heroGlyph: { fontSize: 100, color: 'rgba(255,255,255,0.85)', fontWeight: '300' },
  proBadge: { position: 'absolute', top: 14, right: 14, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#0A0A0D', borderWidth: 1, borderColor: '#F59E0B', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill },
  proText: { color: colors.white, fontSize: 11, fontWeight: '800' },
  title: { ...typography.h1, color: colors.primaryLight, marginTop: spacing.xl },
  desc: { ...typography.body, color: colors.textSecondary, marginTop: spacing.sm },
  facts: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xl },
  fact: { flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, alignItems: 'center', gap: 4 },
  factValue: { ...typography.h3, color: colors.text },
  factLabel: { ...typography.tiny, color: colors.textSecondary, textTransform: 'uppercase' },
  exerciseList: { marginTop: spacing.xxl },
  dayPicker: { marginTop: spacing.xl },
  dayChip: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    borderRadius: radius.pill, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.border, marginRight: spacing.sm,
  },
  dayChipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  dayChipText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },
  dayChipTextActive: { color: colors.white },
  sectionTitle: { ...typography.h3, color: colors.primaryLight, marginBottom: spacing.md },
  exerciseRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, marginBottom: spacing.sm },
  num: { width: 30, height: 30, borderRadius: 15, backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, alignItems: 'center', justifyContent: 'center' },
  numText: { ...typography.caption, color: colors.primaryLight, fontWeight: '800' },
  thumb: { backgroundColor: colors.redTint, borderRadius: 10, overflow: 'hidden' },
  exName: { ...typography.bodyBold, color: colors.text },
  exMeta: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  footer: { padding: spacing.lg, backgroundColor: colors.canvas, gap: 10 },
  secondaryActions: { flexDirection: 'row', gap: 10 },
  secBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    height: 40, borderRadius: radius.pill, backgroundColor: colors.redTint,
    borderWidth: 1, borderColor: colors.redBorder,
  },
  secBtnText: { color: colors.primaryLight, fontSize: 12, fontWeight: '800' },
  safetyBanner: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: spacing.md,
    backgroundColor: '#291B07', borderRadius: radius.lg, padding: spacing.md,
    borderWidth: 1, borderColor: '#52340B',
  },
  safetyBannerSafe: { backgroundColor: '#260B0E', borderColor: '#EF4444' },
  safetyTitle: { fontSize: 12, fontWeight: '900', color: '#F59E0B' },
  safetySub: { fontSize: 11, color: colors.textSecondary, marginTop: 2, lineHeight: 16 },
  safetyBtn: {
    backgroundColor: '#B45309', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 8,
  },
  safetyBtnOn: { backgroundColor: '#E50914' },
  safetyBtnText: { color: colors.white, fontSize: 11, fontWeight: '800' },
});
