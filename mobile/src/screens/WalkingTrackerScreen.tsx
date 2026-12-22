import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Svg, { Polyline, Circle, Line, Rect } from 'react-native-svg';
import * as Location from 'expo-location';
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { Text } from '../components/LocalizedText';
import { Icon } from '../components/Icon';
import { colors } from '../theme/colors';
import { radius, spacing } from '../theme/theme';
import { aiApi, healthApi, resolveAssetUrl } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { speakCoachText, stopCoachSpeech } from '../utils/bmiPlan';

type CoordPoint = {
  latitude: number;
  longitude: number;
  timestamp: number;
  accuracy?: number | null;
};

type WalkState = 'idle' | 'tracking' | 'paused' | 'stopped';

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2)
    + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2))
    * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export default function WalkingTrackerScreen() {
  const { user, profile, settings, lang, bumpCatalog } = useAppStore();
  const displayName = (user?.display_name || profile?.name || 'Athlete').trim().split(/\s+/)[0];
  const weightKg = Math.max(35, Number(profile?.weightKg || settings?.weight_kg || 68));
  const heightCm = Math.max(120, Number(profile?.heightCm || settings?.height_cm || 170));
  const strideMeters = (heightCm * 0.415) / 100;
  const userGoal = String(profile?.goal || settings?.main_goal || settings?.goal_type || 'keep_fit');

  const [walkState, setWalkState] = useState<WalkState>('idle');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [distanceMeters, setDistanceMeters] = useState(0);
  const [path, setPath] = useState<CoordPoint[]>([]);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<any>(null);
  const [permStatus, setPermStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const lastPointRef = useRef<CoordPoint | null>(null);
  const clapPlayerRef = useRef<AudioPlayer | null>(null);

  const cleanupTracking = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try {
      watchRef.current?.remove();
    } catch { /* ignore */ }
    watchRef.current = null;
  };

  useEffect(() => () => {
    cleanupTracking();
    stopCoachSpeech();
    try { clapPlayerRef.current?.remove?.(); } catch { /* ignore */ }
  }, []);

  // Second-by-second ticker while active
  useEffect(() => {
    if (walkState !== 'tracking') {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    timerRef.current = setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => {
      if (timerRef.current) {
        clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [walkState]);

  const startLocationWatcher = async () => {
    try { watchRef.current?.remove(); } catch { /* ignore */ }
    watchRef.current = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 1000,
        distanceInterval: 1,
      },
      (loc) => {
        if (!loc?.coords) return;
        const pt: CoordPoint = {
          latitude: loc.coords.latitude,
          longitude: loc.coords.longitude,
          timestamp: loc.timestamp || Date.now(),
          accuracy: loc.coords.accuracy ?? null,
        };
        if (pt.accuracy !== null && pt.accuracy !== undefined) {
          setGpsAccuracy(Math.round(pt.accuracy));
        }
        // Ignore inaccurate spikes (>45m GPS error)
        if (pt.accuracy && pt.accuracy > 45) return;

        const prev = lastPointRef.current;
        if (!prev) {
          lastPointRef.current = pt;
          setPath([pt]);
          return;
        }
        const delta = haversineMeters(prev.latitude, prev.longitude, pt.latitude, pt.longitude);
        const dtSec = Math.max(1, (pt.timestamp - prev.timestamp) / 1000);
        const instantSpeedMs = delta / dtSec;
        // Accept realistic human walking deltas (>= 1.2m to ignore standby drift, <= 7m/s to ignore cell jump)
        if (delta >= 1.2 && instantSpeedMs <= 7.0) {
          lastPointRef.current = pt;
          setDistanceMeters((d) => d + delta);
          setPath((arr) => (arr.length >= 250 ? [...arr.slice(-249), pt] : [...arr, pt]));
        }
      },
    );
  };

  const handleStartWalk = async () => {
    stopCoachSpeech();
    setAnalysis(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setPermStatus('denied');
        Alert.alert(
          'Location Permission Needed',
          'Please allow location access so V_build can track your route from home, pace, and calories.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      setPermStatus('granted');

      const enabled = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!enabled) {
        Alert.alert('Enable GPS Location', 'Turn on device Location/GPS to record accurate walking distance.');
      }

      setElapsedSec(0);
      setDistanceMeters(0);
      setPath([]);
      lastPointRef.current = null;
      setWalkState('tracking');

      const initial = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      }).catch(() => null);
      if (initial?.coords) {
        const startPt: CoordPoint = {
          latitude: initial.coords.latitude,
          longitude: initial.coords.longitude,
          timestamp: initial.timestamp || Date.now(),
          accuracy: initial.coords.accuracy ?? null,
        };
        lastPointRef.current = startPt;
        setPath([startPt]);
        if (startPt.accuracy) setGpsAccuracy(Math.round(startPt.accuracy));
      }

      await startLocationWatcher();
    } catch {
      Alert.alert('GPS Error', 'Could not start location tracking. Check GPS signal and retry.');
      setWalkState('idle');
    }
  };

  const handlePauseResume = async () => {
    if (walkState === 'tracking') {
      try { watchRef.current?.remove(); } catch { /* ignore */ }
      watchRef.current = null;
      setWalkState('paused');
    } else if (walkState === 'paused') {
      setWalkState('tracking');
      await startLocationWatcher().catch(() => {});
    }
  };

  // Live physiology computations every second (Compendium MET + LISS Zone-2 lipid ratio)
  const hours = elapsedSec / 3600;
  const km = distanceMeters / 1000;
  const avgSpeedKmh = hours > 0 ? Math.round((km / hours) * 10) / 10 : 0;
  const liveMet = avgSpeedKmh < 3.5 ? 2.8 : avgSpeedKmh < 4.8 ? 3.5 : avgSpeedKmh <= 6.0 ? 4.3 : 5.0;
  const liveCalories = Math.max(0, Math.round(liveMet * weightKg * hours));
  const liveFatGrams = Math.round(((liveCalories * (avgSpeedKmh >= 5.6 ? 0.55 : 0.64)) / 9) * 10) / 10;
  const liveSteps = Math.max(0, Math.round(distanceMeters / strideMeters));

  const playClapSound = () => {
    if (settings?.sound_enabled === false) return;
    const url = resolveAssetUrl('/api/assets/audio/sfx_cheer.mp3');
    if (!url) return;
    try {
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
      clapPlayerRef.current?.remove?.();
      const player = createAudioPlayer(url);
      clapPlayerRef.current = player;
      player.play();
    } catch { /* ignore audio fallback */ }
  };

  const handleStopWalk = async () => {
    cleanupTracking();
    setWalkState('stopped');
    playClapSound();

    const startPt = path[0];
    const endPt = path[path.length - 1];
    const roundedMeters = Math.round(distanceMeters);
    const roundedCal = Math.max(liveCalories, Math.round(elapsedSec * 0.06));
    const roundedSteps = Math.max(liveSteps, Math.round(elapsedSec * 1.1));

    setAnalyzing(true);
    try {
      if (user) {
        healthApi.logWalkSession({
          durationSec: elapsedSec,
          calories: roundedCal,
          steps: roundedSteps,
          distanceMeters: roundedMeters,
        }).then(() => bumpCatalog()).catch(() => {});
      }

      const { data } = await aiApi.walkAnalysis({
        durationSec: elapsedSec,
        distanceMeters: roundedMeters,
        steps: roundedSteps,
        avgSpeedKmh,
        weightKg,
        heightCm,
        startLat: startPt?.latitude,
        startLng: startPt?.longitude,
        endLat: endPt?.latitude,
        endLng: endPt?.longitude,
      });
      setAnalysis(data);
      if (settings?.voice_enabled !== false && data?.voiceSummary) {
        const activeLang = lang === 'te' ? 'te' : (lang || 'en');
        speakCoachText(data.voiceSummary, activeLang, settings?.voice_rate);
      }
    } catch {
      const mins = Math.round((elapsedSec / 60) * 10) / 10;
      const fallbackFat = Math.round(((roundedCal * 0.64) / 9) * 10) / 10;
      setAnalysis({
        source: 'physiology_engine',
        metrics: {
          durationSec: elapsedSec,
          minutes: mins,
          distanceMeters: roundedMeters,
          distanceKm: Math.round(km * 100) / 100,
          steps: roundedSteps,
          avgSpeedKmh,
          met: liveMet,
          totalCalories: roundedCal,
          activeCalories: Math.round(roundedCal * 0.72),
          fatOxidationPct: 64,
          fatBurnGrams: fallbackFat,
          cardioBoostPct: Math.min(100, Math.round((mins / 30) * 65 + 15)),
        },
        headline: `Morning Walk Complete · ${roundedCal} kcal (${fallbackFat}g Fat)`,
        caloriesSummary: `Burned ~${roundedCal} kcal in ${mins} mins at ${liveMet} MET pace (~${fallbackFat}g fat oxidized cleanly).`,
        gymPhysiqueGain: userGoal.includes('muscle')
          ? 'Brisk LISS walking delivers nutrients & clears leg soreness without raising cortisol or interfering with muscle hypertrophy.'
          : 'Zone 1-2 oxidative walking preserves muscle tissue while steadily burning fat.',
        improvementSummary: `Recorded ${roundedSteps.toLocaleString()} steps across ${(km).toFixed(2)} km.`,
        improvementSuggestion: 'Aim for 25-30 minutes at 4.8-5.6 km/h brisk pace (4.3 MET) for peak fat & vascular conditioning.',
        postWalkNutrition: 'Rehydrate with 300-400ml water and pair clean protein around breakfast.',
      });
    } finally {
      setAnalyzing(false);
    }
  };

  // Vector map projection of GPS points onto a 280x130 dark radar canvas
  const svgRoute = useMemo(() => {
    const W = 280;
    const H = 130;
    const PAD = 18;
    if (path.length === 0) return null;
    if (path.length === 1) {
      return {
        pointsStr: `${W / 2},${H / 2}`,
        start: { x: W / 2, y: H / 2 },
        end: { x: W / 2, y: H / 2 },
      };
    }
    const lats = path.map((p) => p.latitude);
    const lons = path.map((p) => p.longitude);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons);
    const maxLon = Math.max(...lons);
    const spanLat = Math.max(0.00015, maxLat - minLat);
    const spanLon = Math.max(0.00015, maxLon - minLon);

    const coords = path.map((p) => {
      const x = PAD + ((p.longitude - minLon) / spanLon) * (W - PAD * 2);
      const y = H - PAD - ((p.latitude - minLat) / spanLat) * (H - PAD * 2);
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
    });
    return {
      pointsStr: coords.map((c) => `${c.x},${c.y}`).join(' '),
      start: coords[0],
      end: coords[coords.length - 1],
    };
  }, [path]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.header}>
          <View>
            <Text style={styles.kicker}>GPS OUTDOOR TRACKER · {displayName.toUpperCase()}</Text>
            <Text style={styles.title}>Walking Tracker</Text>
          </View>
          <View style={styles.gpsBadge}>
            <Icon name="navigation" size={14} color={walkState === 'tracking' ? '#EF4444' : '#A1A1AA'} />
            <Text style={styles.gpsBadgeText}>
              {walkState === 'tracking'
                ? (gpsAccuracy ? `GPS ±${gpsAccuracy}m` : 'GPS LIVE')
                : permStatus === 'denied'
                  ? 'GPS OFF'
                  : 'READY'}
            </Text>
          </View>
        </View>

        {/* Live Radar Map Card */}
        <View style={styles.radarCard}>
          <View style={styles.radarTop}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="mapPin" size={14} color="#EF4444" />
              <Text style={styles.radarLabel}>
                {path[0]
                  ? `Home Start: ${path[0].latitude.toFixed(4)}, ${path[0].longitude.toFixed(4)}`
                  : 'Start from your house & tap Start Walk'}
              </Text>
            </View>
            <Text style={styles.metTag}>{liveMet} MET</Text>
          </View>

          <View style={styles.svgBox}>
            <Svg width="100%" height={130} viewBox="0 0 280 130">
              <Rect x="0" y="0" width="280" height="130" rx="12" fill="#0B0B0F" />
              <Line x1="0" y1="65" x2="280" y2="65" stroke="#1E1E26" strokeWidth="1" strokeDasharray="4,4" />
              <Line x1="140" y1="0" x2="140" y2="130" stroke="#1E1E26" strokeWidth="1" strokeDasharray="4,4" />
              {svgRoute ? (
                <>
                  <Polyline
                    points={svgRoute.pointsStr}
                    fill="none"
                    stroke="#EF4444"
                    strokeWidth="3.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  <Circle cx={svgRoute.start.x} cy={svgRoute.start.y} r="6" fill="#FFFFFF" />
                  <Circle cx={svgRoute.end.x} cy={svgRoute.end.y} r="7" fill="#E50914" stroke="#FFFFFF" strokeWidth="2" />
                </>
              ) : (
                <Circle cx="140" cy="65" r="9" fill="#260B0E" stroke="#EF4444" strokeWidth="2" />
              )}
            </Svg>
          </View>

          {/* Giant Per-Second Clock */}
          <Text style={styles.clockText}>{formatClock(elapsedSec)}</Text>
          <Text style={styles.clockSub}>
            {walkState === 'tracking'
              ? 'Tracking every second via GPS...'
              : walkState === 'paused'
                ? 'Walk paused'
                : walkState === 'stopped'
                  ? 'Session stopped — review your science report below'
                  : `Calibrated for ${weightKg} kg bodyweight`}
          </Text>

          {/* Live Telemetry Row */}
          <View style={styles.statsGrid}>
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{km >= 1 ? `${km.toFixed(2)} km` : `${Math.round(distanceMeters)} m`}</Text>
              <Text style={styles.statLbl}>Distance</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{liveCalories}</Text>
              <Text style={styles.statLbl}>Calories (kcal)</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{liveSteps}</Text>
              <Text style={styles.statLbl}>Est. Steps</Text>
            </View>
            <View style={styles.statCell}>
              <Text style={styles.statVal}>{avgSpeedKmh} km/h</Text>
              <Text style={styles.statLbl}>Avg Pace</Text>
            </View>
          </View>
        </View>

        {/* Action Buttons */}
        {walkState === 'idle' || walkState === 'stopped' ? (
          <TouchableOpacity style={styles.startBtn} activeOpacity={0.9} onPress={handleStartWalk}>
            <Icon name="play" size={20} color="#FFFFFF" />
            <Text style={styles.startBtnText}>
              {walkState === 'stopped' ? 'START NEW WALK' : 'START MORNING WALK'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={styles.activeBtns}>
            <TouchableOpacity style={styles.pauseBtn} activeOpacity={0.85} onPress={handlePauseResume}>
              <Icon name={walkState === 'tracking' ? 'pause' : 'play'} size={18} color="#FFFFFF" />
              <Text style={styles.pauseBtnText}>{walkState === 'tracking' ? 'PAUSE' : 'RESUME'}</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.stopBtn} activeOpacity={0.9} onPress={handleStopWalk}>
              <Icon name="check" size={18} color="#FFFFFF" />
              <Text style={styles.stopBtnText}>STOP &amp; FINISH</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Research-Grounded Post-Walk Analysis Report */}
        {analyzing && (
          <View style={styles.loadingCard}>
            <ActivityIndicator color="#EF4444" size="large" />
            <Text style={styles.loadingTitle}>Calculating Calories &amp; Body Gains...</Text>
            <Text style={styles.loadingSub}>
              Applying Compendium MET physiology, LISS fat-oxidation science &amp; Groq AI for {displayName}.
            </Text>
          </View>
        )}

        {!!analysis && !analyzing && (
          <View style={styles.reportWrap}>
            <View style={styles.reportHeaderRow}>
              <View style={styles.sourcePill}>
                <Icon name="sparkles" size={12} color="#FFFFFF" />
                <Text style={styles.sourcePillText}>
                  {analysis.source === 'groq' ? 'GROQ + RESEARCH REPORT' : 'MET + LISS SCIENCE REPORT'}
                </Text>
              </View>
              {!!analysis.voiceSummary && (
                <TouchableOpacity
                  style={styles.speakBtn}
                  onPress={() => speakCoachText(analysis.voiceSummary, lang === 'te' ? 'te' : (lang || 'en'), settings?.voice_rate)}
                >
                  <Icon name="volume" size={13} color="#EF4444" />
                  <Text style={styles.speakBtnText}>Speak</Text>
                </TouchableOpacity>
              )}
            </View>

            <Text style={styles.reportHeadline}>{analysis.headline}</Text>

            <View style={styles.gainHighlights}>
              <View style={styles.gainChip}>
                <Text style={styles.gainChipVal}>{analysis.metrics?.totalCalories ?? liveCalories} kcal</Text>
                <Text style={styles.gainChipLbl}>Total Burned</Text>
              </View>
              <View style={styles.gainChip}>
                <Text style={styles.gainChipVal}>{analysis.metrics?.fatBurnGrams ?? liveFatGrams} g</Text>
                <Text style={styles.gainChipLbl}>Est. Fat Oxidized</Text>
              </View>
              <View style={styles.gainChip}>
                <Text style={styles.gainChipVal}>+{analysis.metrics?.cardioBoostPct ?? 25}%</Text>
                <Text style={styles.gainChipLbl}>Conditioning</Text>
              </View>
            </View>

            <View style={styles.infoCard}>
              <Text style={styles.cardHeading}>CALORIES &amp; FAT METABOLISM</Text>
              <Text style={styles.cardBody}>{analysis.caloriesSummary}</Text>
            </View>

            <View style={styles.infoCard}>
              <Text style={styles.cardHeading}>BODY &amp; GYM PHYSIQUE GAINS</Text>
              <Text style={styles.cardBody}>{analysis.gymPhysiqueGain}</Text>
            </View>

            <View style={styles.infoCard}>
              <Text style={styles.cardHeading}>PROGRESS &amp; NEXT IMPROVEMENT</Text>
              <Text style={styles.cardBody}>{analysis.improvementSummary}</Text>
              <Text style={[styles.cardBody, { color: '#FCA5A5', marginTop: 6, fontWeight: '700' }]}>
                {analysis.improvementSuggestion}
              </Text>
            </View>

            <View style={styles.infoCard}>
              <Text style={styles.cardHeading}>POST-WALK HYDRATION &amp; MEAL TIP</Text>
              <Text style={styles.cardBody}>{analysis.postWalkNutrition}</Text>
            </View>
          </View>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  scroll: { padding: spacing.lg, paddingBottom: 40 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  kicker: { color: colors.primaryLight, fontSize: 10, fontWeight: '900', letterSpacing: 1.1 },
  title: { color: '#FFFFFF', fontSize: 24, fontWeight: '900', marginTop: 2 },
  gpsBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#16161C', borderWidth: 1, borderColor: '#2A2A35',
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
  },
  gpsBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '800' },
  radarCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: '#3A1115',
    borderRadius: radius.xl,
    padding: 16,
  },
  radarTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  radarLabel: { color: '#D4D4D8', fontSize: 11, fontWeight: '700' },
  metTag: {
    color: '#EF4444', fontSize: 11, fontWeight: '900',
    backgroundColor: '#260B0E', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999,
  },
  svgBox: { borderRadius: 12, overflow: 'hidden', borderWidth: 1, borderColor: '#23232C', marginBottom: 14 },
  clockText: { color: '#FFFFFF', fontSize: 42, fontWeight: '900', textAlign: 'center', letterSpacing: 1 },
  clockSub: { color: '#A1A1AA', fontSize: 12, textAlign: 'center', marginTop: 4, marginBottom: 16 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statCell: {
    width: '48.5%',
    backgroundColor: '#0E0E13',
    borderWidth: 1,
    borderColor: '#23232C',
    borderRadius: radius.lg,
    padding: 12,
    alignItems: 'center',
  },
  statVal: { color: '#FFFFFF', fontSize: 17, fontWeight: '900' },
  statLbl: { color: '#9CA3AF', fontSize: 11, marginTop: 3, fontWeight: '600' },
  startBtn: {
    marginTop: 16,
    height: 54,
    borderRadius: 999,
    backgroundColor: '#E50914',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  startBtnText: { color: '#FFFFFF', fontSize: 15, fontWeight: '900', letterSpacing: 0.8 },
  activeBtns: { flexDirection: 'row', gap: 10, marginTop: 16 },
  pauseBtn: {
    flex: 1,
    height: 52,
    borderRadius: 999,
    backgroundColor: '#1E1E26',
    borderWidth: 1,
    borderColor: '#343440',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pauseBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  stopBtn: {
    flex: 1.3,
    height: 52,
    borderRadius: 999,
    backgroundColor: '#E50914',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  stopBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  loadingCard: {
    marginTop: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 24,
    alignItems: 'center',
    gap: 8,
  },
  loadingTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', marginTop: 6 },
  loadingSub: { color: '#A1A1AA', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  reportWrap: { marginTop: 18, gap: 12 },
  reportHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sourcePill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#B91C1C', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5,
  },
  sourcePillText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  speakBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A',
    borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
  },
  speakBtnText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },
  reportHeadline: { color: colors.primaryLight, fontSize: 20, fontWeight: '900' },
  gainHighlights: { flexDirection: 'row', gap: 8 },
  gainChip: {
    flex: 1,
    backgroundColor: '#1B0B0D',
    borderWidth: 1,
    borderColor: '#52141A',
    borderRadius: radius.lg,
    padding: 10,
    alignItems: 'center',
  },
  gainChipVal: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  gainChipLbl: { color: '#FCA5A5', fontSize: 10, fontWeight: '700', marginTop: 2 },
  infoCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 14,
  },
  cardHeading: { color: '#EF4444', fontSize: 11, fontWeight: '900', letterSpacing: 0.9, marginBottom: 6 },
  cardBody: { color: '#E4E4E7', fontSize: 13, lineHeight: 19 },
});
