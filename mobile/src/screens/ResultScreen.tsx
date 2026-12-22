import React, { useEffect, useRef, useState } from 'react';
import { View, StyleSheet, Animated, Share, TouchableOpacity, ScrollView, Alert } from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { achievementsApi, aiApi, resolveAssetUrl } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { formatPoints } from '../points';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { PAIN_OPTIONS, saveLocalEffort, togglePainSelection, type EffortLevel } from '../utils/bmiPlan';
import { syncDailyAiCoach } from '../utils/dailyCoachSync';

type Props = NativeStackScreenProps<RootStackParamList, 'Result'>;

export default function ResultScreen({ route }: Props) {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { durationSec, calories, exercisesDone, exercisesTotal, sessionId, title, pointsEarned = 0, completed, stopReason } = route.params || {};
  const qualified = exercisesTotal
    ? Number(exercisesDone || 0) >= Math.max(1, Math.ceil(exercisesTotal * 0.5))
    : Number(exercisesDone || 0) > 0;
  const isCompleted = completed !== false && qualified && Number(pointsEarned || 0) > 0;
  const displayPoints = isCompleted ? Number(pointsEarned || 0) : 0;
  const pop = useRef(new Animated.Value(0.6)).current;
  const { user, profile, settings, addPoints, refreshUser, pointsTarget, proDiscountPercent } = useAppStore();
  const [effort, setEffort] = useState<EffortLevel>('just_right');
  const [postPains, setPostPains] = useState<string[]>(profile.concerns?.length ? profile.concerns : ['No pain']);
  const [savingLoop, setSavingLoop] = useState(false);
  const [loopStatus, setLoopStatus] = useState<string>('');
  const isMorningSlot = new Date().getHours() < 14;
  const cheerRef = useRef<AudioPlayer | null>(null);
  const voiceRef = useRef<AudioPlayer | null>(null);

  useEffect(() => {
    Animated.spring(pop, { toValue: 1, friction: 6, useNativeDriver: true }).start();
    if (isCompleted && displayPoints > 0) addPoints(displayPoints);
    if (sessionId) {
      if (isCompleted) achievementsApi.recalculate().catch(() => {});
      refreshUser();
    }
  }, [pop, sessionId, isCompleted, displayPoints, addPoints, refreshUser]);

  // Play workout completion cheer + congratulatory coaching cue ONLY when genuinely completed.
  useEffect(() => {
    if (!isCompleted) return;
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    if (settings?.sound_enabled !== false) {
      const cheerUrl = resolveAssetUrl('/api/assets/audio/sfx_cheer.mp3');
      if (cheerUrl) {
        try {
          const p = createAudioPlayer(cheerUrl);
          cheerRef.current = p;
          p.play();
        } catch { /* ignore */ }
      }
    }
    const t = setTimeout(() => {
      if (settings?.voice_enabled !== false) {
        const cueUrl = resolveAssetUrl('/api/assets/audio/sys_complete.mp3');
        if (cueUrl) {
          try {
            const p = createAudioPlayer(cueUrl);
            voiceRef.current = p;
            p.play();
          } catch { /* ignore */ }
        }
      }
    }, 350);
    return () => {
      clearTimeout(t);
      try { cheerRef.current?.remove?.(); } catch { /* ignore */ }
      try { voiceRef.current?.remove?.(); } catch { /* ignore */ }
    };
  }, [isCompleted, settings?.sound_enabled, settings?.voice_enabled]);

  const totalPoints = Number(user?.points || 0);
  const progress = Math.min(100, (totalPoints / pointsTarget) * 100);
  const hasDiscount = totalPoints >= pointsTarget;

  const mins = Math.max(1, Math.round((durationSec || 0) / 60));
  const completionPct = exercisesTotal ? Math.round(((exercisesDone || 0) / exercisesTotal) * 100) : 100;

  const chooseEffort = async (val: EffortLevel) => {
    setEffort(val);
    await saveLocalEffort(val);
    syncDailyAiCoach({ effort: val }).catch(() => {});
  };

  const submitSessionLoopFeedback = async () => {
    setSavingLoop(true);
    try {
      const cleanPains = postPains.filter((p) => !/^no pain$/i.test(p));
      if (isMorningSlot) {
        const energyLevel = effort === 'easy' ? 'high' : effort === 'hard' ? 'low' : 'medium';
        const res = await aiApi.morningCheckin({
          minutesDone: mins,
          availableTimeMin: 15,
          energyLevel,
          pains: cleanPains,
          morningCompleted: true,
        });
        if (cleanPains.length) await useAppStore.getState().updateProfile({ concerns: cleanPains });
        useAppStore.getState().bumpCatalog();
        const alertInfo = res.data?.reliefAlert;
        if (alertInfo?.showAlert) {
          Alert.alert(alertInfo.title, alertInfo.message);
        }
        setLoopStatus(alertInfo?.message || 'Evening workout updated on Home!');
      } else {
        const feeling = cleanPains.length ? 'pain' : effort === 'hard' ? 'tired' : effort === 'easy' ? 'easy' : 'good';
        const res = await aiApi.dayFeedback({ feeling, pains: cleanPains });
        if (cleanPains.length) await useAppStore.getState().updateProfile({ concerns: cleanPains });
        useAppStore.getState().bumpCatalog();
        setLoopStatus(res.data?.message || 'Tomorrow’s Home plan updated!');
      }
    } catch {
      setLoopStatus('Saved locally — Home plan updated.');
    } finally {
      setSavingLoop(false);
    }
  };

  const share = async () => {
    try {
      await Share.share({
        message: `I just finished "${title}" in ${mins} minutes and burned ${Math.round(calories || 0)} calories with V_build! 💪`,
      });
    } catch { /* cancelled */ }
  };

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <Animated.View style={{ transform: [{ scale: pop }], alignItems: 'center' }}>
          <View style={[styles.badge, !isCompleted && { backgroundColor: '#260B0E', borderWidth: 1.5, borderColor: colors.primary }]}>
            <Icon name={isCompleted ? 'trophy' : 'pause'} size={46} color={colors.white} />
          </View>
        </Animated.View>
        <Text style={styles.congrats}>{isCompleted ? 'Workout complete!' : 'Workout stopped early'}</Text>
        <Text style={styles.sub}>
          {isCompleted
            ? `${title} — great job showing up today.`
            : stopReason === 'too_many_skipped'
              ? `${title} — finished ${exercisesDone || 0}/${exercisesTotal || 0} moves. Complete at least 50% without skipping to mark done & earn +5 points.`
              : `${title} — stopped midway (${exercisesDone || 0}/${exercisesTotal || 0} moves done). Finish your workout to mark done & earn +5 points.`}
        </Text>

        <View style={styles.stats}>
          <ResultStat icon="clock" value={`${mins}`} unit="min" label="Duration" />
          <ResultStat icon="flame" value={`${Math.round(calories || 0)}`} unit="kcal" label="Calories" />
          <ResultStat icon="check" value={`${exercisesDone || 0}`} unit={`/${exercisesTotal || 0}`} label="Exercises" />
        </View>

        {isCompleted && (
        <View style={styles.aiPerfCard}>
          <Text style={styles.aiPerfKicker}>AI DAY-BY-DAY CALIBRATION · {completionPct}% DONE</Text>
          <Text style={styles.aiPerfSub}>How did today&apos;s pace feel? AI adjusts tomorrow&apos;s intensity automatically.</Text>
          <View style={styles.effortRow}>
            {([
              { key: 'easy' as const, label: 'Easy (+Time)' },
              { key: 'just_right' as const, label: 'Just Right' },
              { key: 'hard' as const, label: 'Hard (Ease Next)' },
            ]).map((item) => {
              const on = effort === item.key;
              return (
                <TouchableOpacity
                  key={item.key}
                  onPress={() => chooseEffort(item.key)}
                  style={[styles.effortChip, on && styles.effortChipOn]}
                >
                  <Text style={[styles.effortChipText, on && styles.effortChipTextOn]}>{item.label}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <Text style={[styles.aiPerfSub, { marginTop: 12, fontWeight: '800' }]}>
            Any pain or discomfort after this workout?
          </Text>
          <View style={styles.painWrap}>
            {PAIN_OPTIONS.map((p) => {
              const on = postPains.includes(p);
              return (
                <TouchableOpacity
                  key={p}
                  onPress={() => setPostPains(togglePainSelection(postPains, p))}
                  style={[styles.painChip, on && styles.painChipOn]}
                >
                  <Text style={[styles.painChipText, on && styles.painChipTextOn]}>{p}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
          <TouchableOpacity
            onPress={submitSessionLoopFeedback}
            disabled={savingLoop}
            style={styles.loopSubmitBtn}
          >
            <Text style={styles.loopSubmitText}>
              {savingLoop
                ? 'Analyzing with AI...'
                : isMorningSlot
                  ? 'Save Morning Result & Build Evening Plan'
                  : 'Save Day Feedback & Adapt Tomorrow'}
            </Text>
          </TouchableOpacity>
          {!!loopStatus && <Text style={styles.loopStatusText}>{loopStatus}</Text>}
        </View>
        )}

        <View style={styles.pointsCard}>
          <View style={styles.pointsTop}>
            <View style={styles.pointsIcon}><Icon name="flame" size={22} color={isCompleted ? '#FF7A00' : '#71717A'} /></View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.pointsEarned, !isCompleted && { color: '#A1A1AA' }]}>
                {isCompleted ? `+${formatPoints(displayPoints)} fire points` : '+0 fire points (not completed)'}
              </Text>
              <Text style={styles.pointsTotal}>
                {hasDiscount
                  ? `${formatPoints(totalPoints)} points · PRO reward unlocked`
                  : `${formatPoints(totalPoints)} / ${formatPoints(pointsTarget)} points to PRO reward`}
              </Text>
            </View>
            {hasDiscount && (
              <View style={styles.discountChip}>
                <Text style={styles.discountText}>{proDiscountPercent}% OFF</Text>
              </View>
            )}
          </View>
          <View style={styles.progressTrack}>
            <View style={[styles.progressFill, { width: `${progress}%` }]} />
          </View>
          {!hasDiscount && (
            <Text style={styles.pointsHint}>
              Earn {formatPoints(Math.max(0, pointsTarget - totalPoints))} more to get {proDiscountPercent}% off PRO.
            </Text>
          )}
        </View>

        <View style={styles.quote}>
          <Text style={styles.quoteText}>“The body achieves what the mind believes.”</Text>
        </View>
      </ScrollView>

      <View style={styles.footer}>
        <Button title="Back to home" full onPress={() => nav.reset({ index: 0, routes: [{ name: 'Main' }] })} />
        <TouchableOpacity onPress={share} style={styles.share}>
          <Icon name="share" size={18} color={colors.primaryLight} />
          <Text style={styles.shareText}>Share your result</Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

function ResultStat({ icon, value, unit, label }: { icon: any; value: string; unit: string; label: string }) {
  return (
    <View style={[styles.stat, shadows.card]}>
      <Icon name={icon} size={20} color={colors.primaryLight} />
      <View style={styles.statRow}>
        <Text style={styles.statValue}>{value}</Text>
        <Text style={styles.statUnit}>{unit}</Text>
      </View>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: spacing.lg, paddingTop: spacing.xl, paddingBottom: 16 },
  aiPerfCard: {
    width: '100%', marginTop: spacing.lg, backgroundColor: '#180B0D',
    borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: colors.redBorder,
  },
  aiPerfKicker: { fontSize: 10, fontWeight: '900', color: colors.primaryLight, letterSpacing: 0.7 },
  aiPerfSub: { fontSize: 12, color: colors.textSecondary, marginTop: 4 },
  effortRow: { flexDirection: 'row', gap: 6, marginTop: 10 },
  effortChip: {
    flex: 1, backgroundColor: colors.surface, borderRadius: radius.pill, paddingVertical: 8,
    alignItems: 'center', borderWidth: 1, borderColor: colors.border,
  },
  effortChipOn: { backgroundColor: colors.primary, borderColor: colors.primary },
  effortChipText: { fontSize: 11, fontWeight: '800', color: colors.textSecondary },
  effortChipTextOn: { color: colors.white },
  painWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  painChip: {
    paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
  },
  painChipOn: { backgroundColor: '#260B0E', borderColor: '#EF4444' },
  painChipText: { fontSize: 11, fontWeight: '700', color: colors.textSecondary },
  painChipTextOn: { color: '#EF4444', fontWeight: '800' },
  loopSubmitBtn: {
    marginTop: 12, backgroundColor: colors.primary, borderRadius: radius.pill,
    paddingVertical: 10, alignItems: 'center',
  },
  loopSubmitText: { color: colors.white, fontSize: 12, fontWeight: '800' },
  loopStatusText: { fontSize: 11, color: '#EF4444', fontWeight: '700', marginTop: 8, textAlign: 'center' },
  badge: {
    width: 112, height: 112, borderRadius: 56, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center', ...shadows.button,
  },
  congrats: { ...typography.h1, color: colors.primaryLight, marginTop: spacing.xl },
  sub: { ...typography.body, color: colors.textSecondary, marginTop: spacing.sm, textAlign: 'center' },
  stats: { flexDirection: 'row', gap: spacing.sm, width: '100%', marginTop: spacing.xxl },
  stat: { flex: 1, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, padding: spacing.md, alignItems: 'center', gap: 4 },
  statRow: { flexDirection: 'row', alignItems: 'baseline', gap: 2 },
  statValue: { ...typography.h2, color: colors.text },
  statUnit: { ...typography.tiny, color: colors.textMuted },
  statLabel: { ...typography.tiny, color: colors.textSecondary, textTransform: 'uppercase' },
  pointsCard: {
    width: '100%', marginTop: spacing.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.md, padding: spacing.md, ...shadows.card,
  },
  pointsTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pointsIcon: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: '#2A1809', borderWidth: 1, borderColor: '#52340B',
    alignItems: 'center', justifyContent: 'center',
  },
  pointsEarned: { ...typography.bodyBold, color: '#F59E0B' },
  pointsTotal: { ...typography.tiny, color: colors.textSecondary, marginTop: 2 },
  discountChip: { backgroundColor: '#2A1809', borderWidth: 1, borderColor: '#52340B', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 5 },
  discountText: { fontSize: 10, fontWeight: '900', color: '#F59E0B' },
  progressTrack: { height: 8, borderRadius: 4, backgroundColor: colors.surfaceAlt, marginTop: spacing.md, overflow: 'hidden' },
  progressFill: { height: 8, borderRadius: 4, backgroundColor: '#EF4444' },
  pointsHint: { ...typography.tiny, color: colors.textMuted, marginTop: 8 },
  quote: { marginTop: spacing.xl, paddingHorizontal: spacing.lg },
  quoteText: { ...typography.body, color: colors.textSecondary, fontStyle: 'italic', textAlign: 'center' },
  footer: { padding: spacing.lg },
  share: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, marginTop: spacing.lg },
  shareText: { ...typography.body, color: colors.primaryLight, fontWeight: '700' },
});
