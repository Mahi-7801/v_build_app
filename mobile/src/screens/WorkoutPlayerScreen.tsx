import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, StyleSheet, TouchableOpacity, Pressable, Modal, Animated } from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, shadows, typography } from '../theme/theme';
import { Icon } from '../components/Icon';
import { Button } from '../components/Button';
import { TimerRing, RoundButton } from '../components/TimerRing';
import { ExerciseArt } from '../components/ExerciseArt';
import * as Speech from 'expo-speech';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import * as KeepAwake from 'expo-keep-awake';
import { historyApi, resolveAssetUrl } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { pointsForSession } from '../points';
import { recordTodayWorkoutCompletion, syncDailyAiCoach } from '../utils/dailyCoachSync';
import { normalizePainList } from '../utils/bmiPlan';
import {
  MUSIC_TRACKS, loadMusicPrefs, resolveMusicTrack, saveMusicPrefs, type MusicTrackId,
} from '../utils/workoutMusic';

type Props = NativeStackScreenProps<RootStackParamList, 'Player'>;
type Phase = 'countdown' | 'exercise' | 'rest' | 'done';

export default function WorkoutPlayerScreen({ route }: Props) {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { planId, title, items, voiceBrief } = route.params || {};
  const { profile, settings, lang } = useAppStore();

  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<Phase>('countdown');
  const [remaining, setRemaining] = useState(3);
  const [running, setRunning] = useState(false);
  const [paused, setPaused] = useState(false);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [calories, setCalories] = useState(0);
  const [finished, setFinished] = useState(false);
  const loggedRef = useRef(new Set<number>());
  const skippedRef = useRef(new Set<number>());
  const audioRef = useRef<AudioPlayer | null>(null);
  const sfxRef = useRef<AudioPlayer | null>(null);
  const musicRef = useRef<AudioPlayer | null>(null);
  const musicTrackLoadedIdRef = useRef<string>('');
  const duckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [musicChoice, setMusicChoice] = useState<MusicTrackId>('auto');
  const [musicVol, setMusicVol] = useState<number>(0.35);
  const playedAudioKeyRef = useRef<string>('');
  const playedCountdownRef = useRef<string>('');
  const playedHalfwayRef = useRef<string>('');
  const scale = useRef(new Animated.Value(1)).current;

  const current = items?.[index];
  const restMultiplier = Number(settings?.rest_multiplier ?? 1);
  const exerciseSec = Math.max(1, Number(current?.time_sec || 30));
  const restSec = Math.max(0, Math.round(Number(current?.rest_sec || 15) * restMultiplier));
  const voiceOn = settings?.voice_enabled !== false;
  const soundOn = settings?.sound_enabled !== false;
  const audioAllowed = voiceOn || soundOn;
  const resolvedAudioUrl = resolveAssetUrl(current?.audio_url);
  const speechLang = lang === 'te' ? 'te-IN' : String(lang || 'en').replace('_', '-');

  const activePains = normalizePainList(profile.concerns);
  const activeMusicTrack = settings?.sound_enabled === false && musicChoice === 'auto'
    ? null
    : resolveMusicTrack(musicChoice, `${title || ''} ${(items || []).map((x: any) => x.name).join(' ')}`);

  const duckMusicTemporarily = useCallback((ms = 2400) => {
    try {
      if (musicRef.current) {
        musicRef.current.volume = Math.max(0.06, musicVol * 0.28);
      }
      if (duckTimerRef.current) clearTimeout(duckTimerRef.current);
      duckTimerRef.current = setTimeout(() => {
        try {
          if (musicRef.current) musicRef.current.volume = musicVol;
        } catch { /* ignore */ }
      }, ms);
    } catch { /* ignore */ }
  }, [musicVol]);

  /** Speak coaching cues using the user's voice + rate settings (with music ducking). */
  const speak = useCallback((text: string) => {
    if (!voiceOn || !text) return;
    try {
      duckMusicTemporarily(2600);
      Speech.stop();
      Speech.speak(text, {
        language: speechLang,
        rate: Math.max(0.5, Math.min(2, Number(settings?.voice_rate || 100) / 100)),
        pitch: 1,
        onDone: () => {
          try { if (musicRef.current) musicRef.current.volume = musicVol; } catch { /* ignore */ }
        },
      });
    } catch { /* speech unavailable on this device */ }
  }, [voiceOn, speechLang, settings?.voice_rate, duckMusicTemporarily, musicVol]);

  const playClip = useCallback((ref: React.MutableRefObject<AudioPlayer | null>, urlPath: string | null, fallbackText?: string) => {
    const url = resolveAssetUrl(urlPath);
    if (!url) {
      if (fallbackText) speak(fallbackText);
      return;
    }
    try {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => { });
      if (ref === audioRef) duckMusicTemporarily(2200);
      ref.current?.remove?.();
      const player = createAudioPlayer(url);
      let fellBack = false;
      (player as any).addListener?.('playbackStatusUpdate', (status: any) => {
        if (status?.error && fallbackText && !fellBack) {
          fellBack = true;
          speak(fallbackText);
        }
      });
      ref.current = player;
      player.play();
    } catch {
      if (fallbackText) speak(fallbackText);
    }
  }, [speak, duckMusicTemporarily]);

  useEffect(() => {
    loadMusicPrefs().then((prefs) => {
      setMusicChoice(settings?.sound_enabled === false ? 'off' : prefs.track);
      setMusicVol(prefs.volume);
    }).catch(() => {});
  }, [settings?.sound_enabled]);

  useEffect(() => {
    const shouldPlay = running && !paused && !finished && !!activeMusicTrack;
    if (!shouldPlay || !activeMusicTrack) {
      try { musicRef.current?.pause?.(); } catch { /* ignore */ }
      return;
    }
    try {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => { });
      if (!musicRef.current || musicTrackLoadedIdRef.current !== activeMusicTrack.id) {
        musicRef.current?.remove?.();
        const player = createAudioPlayer(activeMusicTrack.asset);
        player.loop = true;
        player.volume = musicVol;
        musicRef.current = player;
        musicTrackLoadedIdRef.current = activeMusicTrack.id;
      } else {
        musicRef.current.volume = musicVol;
      }
      musicRef.current.play();
    } catch { /* ignore */ }
  }, [running, paused, finished, activeMusicTrack, musicVol]);

  // Keep the screen awake while a workout is active (Settings -> Keep screen on).
  useEffect(() => {
    if (settings?.keep_screen_on === false) return;
    KeepAwake.activateKeepAwakeAsync('homeworkout-player').catch(() => { });
    return () => { KeepAwake.deactivateKeepAwake('homeworkout-player').catch(() => { }); };
  }, [settings?.keep_screen_on]);

  useEffect(() => () => {
    if (duckTimerRef.current) clearTimeout(duckTimerRef.current);
    try { Speech.stop(); } catch { /* ignore */ }
    try { audioRef.current?.remove?.(); } catch { /* ignore */ }
    try { sfxRef.current?.remove?.(); } catch { /* ignore */ }
    try { musicRef.current?.remove?.(); } catch { /* ignore */ }
  }, []);

  // Pause active voice/SFX/music playback immediately if the workout pauses.
  useEffect(() => {
    if (!running || paused) {
      try { audioRef.current?.pause?.(); } catch { /* ignore */ }
      try { sfxRef.current?.pause?.(); } catch { /* ignore */ }
      try { musicRef.current?.pause?.(); } catch { /* ignore */ }
    }
  }, [running, paused]);

  // Countdown phase: "Get ready!" (3s), "Two" (2s), "One" (1s) + tick SFX.
  useEffect(() => {
    if (!running || paused || phase !== 'countdown' || remaining <= 0) return;
    const key = `cd:${index}:${remaining}`;
    if (playedCountdownRef.current === key) return;
    playedCountdownRef.current = key;
    if (soundOn) playClip(sfxRef, '/api/assets/audio/sfx_tick.mp3');
    if (voiceOn) {
      if (remaining === 3) playClip(audioRef, '/api/assets/audio/sys_get_ready.mp3', 'Get ready');
      else if (remaining === 2) playClip(audioRef, '/api/assets/audio/sys_2.mp3', '2');
      else if (remaining === 1) playClip(audioRef, '/api/assets/audio/sys_1.mp3', '1');
      else speak(String(remaining));
    }
  }, [remaining, phase, index, running, paused, soundOn, voiceOn, playClip, speak]);

  // Exercise start & Rest transition coaching audio cues.
  useEffect(() => {
    if (!running || paused) return;
    if (phase === 'exercise') {
      const stepKey = `ex:${index}:${resolvedAudioUrl || 'tts'}`;
      if (playedAudioKeyRef.current === stepKey) return;
      playedAudioKeyRef.current = stepKey;
      Speech.stop();
      if (resolvedAudioUrl && audioAllowed) {
        playClip(audioRef, resolvedAudioUrl, `${current?.name || 'Exercise'} , ${exerciseSec} seconds`);
      } else {
        speak(`${current?.name || 'Exercise'} , ${exerciseSec} seconds`);
      }
    } else if (phase === 'rest' && restSec > 0) {
      const stepKey = `rest:${index}`;
      if (playedAudioKeyRef.current === stepKey) return;
      playedAudioKeyRef.current = stepKey;
      if (soundOn) playClip(sfxRef, '/api/assets/audio/sfx_ding.mp3');
      if (voiceOn) playClip(audioRef, '/api/assets/audio/sys_rest.mp3', 'Take a rest');
    }
  }, [phase, index, running, paused, resolvedAudioUrl, audioAllowed, soundOn, voiceOn, playClip, speak, current?.name, exerciseSec, restSec]);

  // Continuous real-app coaching cues throughout exercise & rest ("keep going", halfway, "almost there", 3-2-1).
  useEffect(() => {
    if (!running || paused) return;
    if (phase === 'exercise') {
      const firstThird = Math.round((exerciseSec * 2) / 3);
      const half = Math.floor(exerciseSec / 2);

      if (voiceOn && exerciseSec >= 24 && remaining === firstThird && firstThird !== half) {
        const key = `third:${index}:${remaining}`;
        if (playedHalfwayRef.current !== key) {
          playedHalfwayRef.current = key;
          playClip(audioRef, '/api/assets/audio/sys_keep_it_up.mp3', 'Nice going! Keep it up!');
        }
      } else if (voiceOn && exerciseSec >= 12 && remaining === half && half > 4) {
        const key = `half:${index}`;
        if (playedHalfwayRef.current !== key) {
          playedHalfwayRef.current = key;
          playClip(audioRef, '/api/assets/audio/sys_halfway.mp3', 'Halfway there! Keep pushing.');
        }
      } else if (voiceOn && exerciseSec >= 14 && remaining === 6) {
        const key = `almost:${index}`;
        if (playedHalfwayRef.current !== key) {
          playedHalfwayRef.current = key;
          playClip(audioRef, '/api/assets/audio/sys_almost_there.mp3', 'Nice work! Almost there!');
        }
      }

      if (exerciseSec >= 8 && remaining >= 1 && remaining <= 3) {
        const key = `excd:${index}:${remaining}`;
        if (playedCountdownRef.current !== key) {
          playedCountdownRef.current = key;
          if (soundOn) playClip(sfxRef, '/api/assets/audio/sfx_tick.mp3');
          if (voiceOn) playClip(audioRef, `/api/assets/audio/sys_${remaining}.mp3`, String(remaining));
        }
      }
    } else if (phase === 'rest' && restSec > 0) {
      const nextCueAt = Math.min(restSec - 3, 6);
      if (voiceOn && restSec >= 8 && remaining === nextCueAt && nextCueAt > 3) {
        const key = `restnext:${index}`;
        if (playedHalfwayRef.current !== key) {
          playedHalfwayRef.current = key;
          const nextName = items?.[index + 1]?.name;
          if (nextName) {
            const painCue = activePains.length
              ? `. Keep form controlled to protect your ${activePains[0].toLowerCase()}`
              : '';
            speak(`Next: ${nextName}${painCue}`);
          } else playClip(audioRef, '/api/assets/audio/sys_next_up.mp3', 'Get ready for the next exercise');
        }
      }
      if (restSec >= 5 && remaining >= 1 && remaining <= 3) {
        const key = `restcd:${index}:${remaining}`;
        if (playedCountdownRef.current !== key) {
          playedCountdownRef.current = key;
          if (soundOn) playClip(sfxRef, '/api/assets/audio/sfx_tick.mp3');
          if (voiceOn) playClip(audioRef, `/api/assets/audio/sys_${remaining}.mp3`, String(remaining));
        }
      }
    }
  }, [remaining, phase, index, running, paused, exerciseSec, restSec, items, voiceOn, soundOn, playClip, speak]);

  const phaseDuration = phase === 'countdown' ? 3 : phase === 'exercise' ? exerciseSec : phase === 'rest' ? restSec : 0;
  const progress = phaseDuration > 0 ? (phaseDuration - remaining) / phaseDuration : 1;

  // start session once
  useEffect(() => {
    const planned = (items || []).reduce((a: number, i: any) => a + (i.time_sec || 0) + (i.rest_sec || 0), 0);
    historyApi.startSession({
      planId,
      title,
      plannedDurationSec: planned,
      exercisesTotal: items?.length || 0,
    }).then((r) => setSessionId(r.data.session?.id || null)).catch(() => { });
  }, [planId, title, items]);

  // pulse animation for the active exercise
  useEffect(() => {
    if (running && phase === 'exercise') {
      Animated.loop(
        Animated.sequence([
          Animated.timing(scale, { toValue: 1.04, duration: 900, useNativeDriver: true }),
          Animated.timing(scale, { toValue: 1, duration: 900, useNativeDriver: true }),
        ])
      ).start();
    } else {
      scale.setValue(1);
    }
    return () => { scale.setValue(1); };
  }, [running, phase, scale]);

  const finish = useCallback(() => {
    if (finished) return;
    setFinished(true);
    setRunning(false);
    const totalCount = items?.length || 0;
    const completedCount = Math.max(0, totalCount - skippedRef.current.size);
    if (sessionId) {
      historyApi.completeSession(sessionId, {
        durationSec: elapsed,
        totalCalories: calories,
        exercisesDone: completedCount,
      }).catch(() => { });
    }
    recordTodayWorkoutCompletion({
      calories,
      durationSec: elapsed,
      completedExercises: completedCount,
      totalExercises: totalCount,
      exerciseNames: (items || []).map((it: any) => String(it.name || '')),
    }).then(() => syncDailyAiCoach().catch(() => { })).catch(() => { });
    nav.replace('Result', {
      durationSec: elapsed,
      calories,
      exercisesDone: completedCount,
      exercisesTotal: totalCount,
      sessionId,
      title,
      pointsEarned: pointsForSession({
        durationSec: elapsed,
        calories,
        exercisesDone: completedCount,
      }),
    });
  }, [finished, sessionId, elapsed, calories, items, nav, title]);

  // ticking
  useEffect(() => {
    if (!running || paused || finished) return;
    const timer = setInterval(() => {
      setElapsed((e) => e + 1);
      setCalories((c) => c + 0.12);
      setRemaining((r) => {
        if (r > 1) return r - 1;

        // phase boundary
        if (phase === 'countdown') {
          setPhase('exercise');
          return exerciseSec;
        }
        if (phase === 'exercise') {
          if (sessionId && current && !loggedRef.current.has(index)) {
            loggedRef.current.add(index);
            historyApi.logExercise(sessionId, {
              exerciseId: current.exercise_id || null,
              sequence: index + 1,
              plannedSec: exerciseSec,
              actualSec: exerciseSec,
              reps: 0,
              calories: 0.12 * exerciseSec,
              skipped: false,
            }).catch(() => { });
          }
          const hasNext = index + 1 < (items?.length || 0);
          if (!hasNext) {
            finish();
            return 0;
          }
          if (restSec > 0) { setPhase('rest'); return restSec; }
          setIndex(index + 1);
          setPhase('exercise');
          return Number(items[index + 1].time_sec || 30);
        }
        // rest finished
        if (index + 1 < (items?.length || 0)) {
          setIndex(index + 1);
          setPhase('exercise');
          return Number(items[index + 1].time_sec || 30);
        }
        finish();
        return 0;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [running, paused, finished, phase, exerciseSec, restSec, index, items, sessionId, current, finish, scale]);

  const isPlaying = running && !paused;

  /** Pause and resume are explicit so the label and timer can never disagree. */
  const pauseWorkout = () => { setRunning(false); setPaused(true); };
  const resumeWorkout = () => { setPaused(false); setRunning(true); };
  const toggle = () => { if (isPlaying) pauseWorkout(); else resumeWorkout(); };

  const skip = () => {
    if (phase === 'countdown') { setPhase('exercise'); setRemaining(exerciseSec); return; }
    if (phase === 'exercise') {
      skippedRef.current.add(index);
      if (sessionId && current && !loggedRef.current.has(index)) {
        loggedRef.current.add(index);
        historyApi.logExercise(sessionId, {
          exerciseId: current.exercise_id || null,
          sequence: index + 1,
          plannedSec: exerciseSec,
          actualSec: 0,
          reps: 0,
          calories: 0,
          skipped: true,
        }).catch(() => { });
      }
      if (index + 1 < (items?.length || 0) && restSec > 0) { setPhase('rest'); setRemaining(restSec); }
      else next();
    } else {
      next();
    }
  };

  const next = () => {
    if (index + 1 < (items?.length || 0)) {
      setIndex(index + 1);
      setPhase('exercise');
      setRemaining(Number(items[index + 1].time_sec || 30));
    } else {
      finish();
    }
  };

  const displayTime = Math.max(0, remaining);
  const label = phase === 'countdown' ? String(displayTime)
    : phase === 'rest' ? `0:${String(displayTime).padStart(2, '0')}`
      : `${Math.floor(displayTime / 60)}:${String(displayTime % 60).padStart(2, '0')}`;

  const sublabel = phase === 'countdown' ? 'GET READY' : phase === 'rest' ? 'REST' : 'EXERCISE';
  const nextItem = items?.[index + 1];

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.header}>
        <TouchableOpacity onPress={pauseWorkout} style={styles.iconBtn}>
          <Icon name="close" size={20} color={colors.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={styles.title} numberOfLines={1}>{title}</Text>
          <Text style={styles.sub}>{index + 1} / {items?.length || 0} exercises</Text>
        </View>
        <TouchableOpacity onPress={pauseWorkout} style={styles.iconBtn}>
          <Icon name="pause" size={18} color={colors.text} />
        </TouchableOpacity>
      </View>

      <View style={styles.progressBar}>
        <View style={[styles.progressFill, { width: `${((index + (progress || 0)) / Math.max(1, items?.length || 1)) * 100}%` }]} />
      </View>
      <View style={styles.dots}>
        {(items || []).slice(0, 24).map((_: any, i: number) => (
          <View key={i} style={[styles.dot, i === index && styles.dotActive, i < index && styles.dotDone]} />
        ))}
      </View>
      {!!voiceBrief && (
        <TouchableOpacity onPress={() => speak(voiceBrief)} style={styles.voiceTipPill}>
          <Icon name="bell" size={12} color={colors.primary} />
          <Text style={styles.voiceTipText}>Tap to hear BMI &amp; Pain Coach Tip</Text>
        </TouchableOpacity>
      )}

      <Animated.View style={[styles.center, { transform: [{ scale }] }]}>
        <View style={[
          styles.phasePill,
          { backgroundColor: phase === 'rest' ? colors.success : phase === 'countdown' ? colors.pro : colors.primary },
        ]}>
          <Text style={styles.phaseText}>{sublabel}</Text>
        </View>
        <View style={styles.playerArt}>
          <ExerciseArt actionId={current?.action_id} uri={current?.lottie_path} size={132} />
        </View>
        <Text style={styles.exerciseName} numberOfLines={2}>
          {phase === 'countdown' ? 'Get ready!' : current?.name || `Exercise ${current?.action_id ?? index + 1}`}
        </Text>

        <TimerRing progress={progress} size={230} stroke={14} label={label} sublabel={sublabel} />

        <View style={styles.timerMeta}>
          <Text style={styles.metaText}>{phase === 'rest' ? 'Next in' : 'Time left'}</Text>
          <Text style={styles.metaValue}>{displayTime}s</Text>
        </View>
      </Animated.View>

      {/* segmented control bar */}
      <View style={styles.controls}>
        <Pressable
          style={({ pressed }) => [styles.controlBtn, styles.controlSide, pressed && styles.controlPressed]}
          onPress={() => {
            if (index > 0) {
              const prevIdx = index - 1;
              playedAudioKeyRef.current = '';
              playedCountdownRef.current = '';
              playedHalfwayRef.current = '';
              setIndex(prevIdx);
              setPhase('exercise');
              setRemaining(Number(items?.[prevIdx]?.time_sec || 30));
            }
          }}
        >
          <Icon name="back" size={18} color={colors.text} />
          <Text style={styles.controlText}>BACK</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.controlBtn, styles.controlMain, pressed && styles.controlMainPressed]}
          onPress={toggle}
        >
          <Icon name={isPlaying ? 'pause' : 'play'} size={20} color={colors.white} />
          <Text style={[styles.controlText, styles.controlTextMain]}>{isPlaying ? 'PAUSE' : 'PLAY'}</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.controlBtn, styles.controlSide, pressed && styles.controlPressed]}
          onPress={skip}
        >
          <Icon name="skip" size={18} color={colors.text} />
          <Text style={styles.controlText}>SKIP</Text>
        </Pressable>
      </View>

      {!!nextItem && (
        <View style={styles.upNext}>
          <Text style={styles.upNextLabel}>UP NEXT</Text>
          <Text style={styles.upNextName} numberOfLines={1}>{nextItem.name || `Exercise ${nextItem.action_id}`}</Text>
        </View>
      )}

      <View style={styles.statusRow}>
        <View style={styles.statusChip}>
          <Icon name="bell" size={12} color={voiceOn ? colors.primary : colors.textMuted} />
          <Text style={[styles.statusText, voiceOn && styles.statusOn]}>Voice {voiceOn ? 'ON' : 'OFF'}</Text>
        </View>
        <TouchableOpacity
          onPress={() => {
            const order: MusicTrackId[] = ['auto', 'power', 'flow', 'calm', 'off'];
            const next = order[(order.indexOf(musicChoice) + 1) % order.length];
            setMusicChoice(next);
            saveMusicPrefs({ track: next }).catch(() => {});
          }}
          style={styles.statusChip}
        >
          <Icon name="play" size={12} color={activeMusicTrack ? colors.primary : colors.textMuted} />
          <Text style={[styles.statusText, !!activeMusicTrack && styles.statusOn]}>
            {activeMusicTrack ? `Music: ${activeMusicTrack.label}` : 'Music: OFF'}
          </Text>
        </TouchableOpacity>
        <View style={styles.statusChip}>
          <Icon name="star" size={12} color={settings?.keep_screen_on === false ? colors.textMuted : colors.primary} />
          <Text style={[styles.statusText, settings?.keep_screen_on !== false && styles.statusOn]}>
            Screen {settings?.keep_screen_on === false ? 'OFF' : 'ON'}
          </Text>
        </View>
      </View>

      {/* Pause overlay - equivalent to the original PauseActivity */}
      <Modal visible={paused} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalIcon}><Icon name="pause" size={30} color={colors.white} /></View>
            <Text style={styles.modalTitle}>Workout paused</Text>
            <Text style={styles.modalText}>Take a breath — your timer is stopped.</Text>
            <Button title="Resume" full onPress={resumeWorkout} icon={<Icon name="play" size={16} color={colors.white} />} />
            <Button title="End workout" variant="ghost" full onPress={() => { setPaused(false); finish(); }} style={styles.endBtn} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  iconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  title: { ...typography.bodyBold, color: colors.text },
  sub: { ...typography.caption, color: colors.textSecondary, marginTop: 2 },
  progressBar: { height: 7, backgroundColor: colors.border, marginHorizontal: spacing.lg, marginTop: spacing.lg, borderRadius: 4, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.primary, borderRadius: 4 },
  dots: { flexDirection: 'row', justifyContent: 'center', gap: 4, marginTop: 8, paddingHorizontal: spacing.lg },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.border },
  dotActive: { width: 18, backgroundColor: colors.primary },
  dotDone: { backgroundColor: colors.primaryLight },
  voiceTipPill: {
    alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#EAF0FF', borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5, marginTop: 10,
  },
  voiceTipText: { color: colors.primary, fontSize: 11, fontWeight: '800' },
  phasePill: {
    borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 6,
    marginBottom: spacing.md,
  },
  phaseText: { ...typography.tiny, color: colors.white, fontWeight: '800', letterSpacing: 1.2 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.lg },
  playerArt: { backgroundColor: '#EAF0FF', borderRadius: 18, marginBottom: spacing.md, overflow: 'hidden' },
  exerciseName: { ...typography.h2, color: colors.text, textAlign: 'center', marginBottom: spacing.md, minHeight: 54 },
  timerMeta: { alignItems: 'center', marginTop: spacing.xl },
  metaText: { ...typography.caption, color: colors.textSecondary },
  metaValue: { ...typography.h3, color: colors.primary, marginTop: 2 },
  controls: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginHorizontal: spacing.lg, backgroundColor: colors.white,
    borderRadius: radius.md, padding: spacing.sm, ...shadows.card,
  },
  controlBtn: {
    flex: 1, height: 54, borderRadius: radius.sm,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  controlSide: { backgroundColor: colors.canvas },
  controlMain: { backgroundColor: colors.primary, flex: 1.25 },
  controlPressed: { transform: [{ scale: 0.96 }], opacity: 0.8 },
  controlMainPressed: { transform: [{ scale: 0.96 }], backgroundColor: colors.primaryDark },
  controlText: { ...typography.tiny, color: colors.text, fontWeight: '800', letterSpacing: 0.6 },
  controlTextMain: { color: colors.white },
  upNext: { alignItems: 'center', paddingBottom: spacing.xl },
  statusRow: { flexDirection: 'row', gap: spacing.sm, paddingBottom: spacing.xl },
  statusChip: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: colors.white, borderRadius: radius.pill,
    paddingHorizontal: 10, paddingVertical: 6,
  },
  statusText: { ...typography.tiny, color: colors.textMuted, fontWeight: '800' },
  statusOn: { color: colors.primary },
  upNextLabel: { ...typography.tiny, color: colors.textMuted, letterSpacing: 1.5 },
  upNextName: { ...typography.body, color: colors.textSecondary, marginTop: 4 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(28,33,44,0.6)', alignItems: 'center', justifyContent: 'center', padding: spacing.xl },
  modalCard: { width: '100%', backgroundColor: colors.white, borderRadius: radius.xl, padding: spacing.xl, alignItems: 'center' },
  modalIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  modalTitle: { ...typography.h2, color: colors.text, marginTop: spacing.lg },
  modalText: { ...typography.body, color: colors.textSecondary, textAlign: 'center', marginTop: spacing.sm, marginBottom: spacing.xl },
  endBtn: { marginTop: spacing.sm },
});
