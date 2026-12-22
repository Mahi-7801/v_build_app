import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  Linking,
  Platform,
  Dimensions,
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

const NativeWebView = Platform.OS !== 'web'
  ? (require('react-native-webview').WebView as typeof import('react-native-webview').WebView)
  : null;

const { height: SCREEN_H } = Dimensions.get('window');
const MAP_HEIGHT = Math.min(345, Math.max(245, Math.round(SCREEN_H * 0.39)));

type CoordPoint = {
  latitude: number;
  longitude: number;
  timestamp: number;
  accuracy?: number | null;
};

type WalkState = 'idle' | 'tracking' | 'paused' | 'stopped';
type MapStyle = 'street' | 'satellite' | 'dark';
type WalkTab = 'live' | 'calendar';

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
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function formatWallTime(d: Date): string {
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function buildMonthGrid(year: number, month: number) {
  const firstDay = new Date(year, month - 1, 1).getDay(); // 0=Sun..6=Sat
  const daysInMonth = new Date(year, month, 0).getDate();
  const cells: Array<{ key: string; day: number | null; iso: string | null }> = [];
  for (let i = 0; i < firstDay; i += 1) {
    cells.push({ key: `pad-${i}`, day: null, iso: null });
  }
  const mm = String(month).padStart(2, '0');
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dd = String(d).padStart(2, '0');
    cells.push({ key: `d-${d}`, day: d, iso: `${year}-${mm}-${dd}` });
  }
  return cells;
}

/** Static interactive Leaflet Google-Maps-style HTML shell updated cleanly via injectJavaScript. */
function buildWalkingMapHtml(initLat: number, initLng: number): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1.0,maximum-scale=1.0,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<style>
  html, body, #map { margin:0; padding:0; width:100%; height:100%; background:#E5E3DF; overflow:hidden; font-family:-apple-system,Roboto,sans-serif; }
  .home-pin {
    display:flex; align-items:center; gap:6px;
    background:#121216; color:#FFFFFF; padding:5px 10px 5px 6px;
    border-radius:999px; border:2px solid #EF4444; box-shadow:0 4px 14px rgba(0,0,0,0.45);
    font-size:11px; font-weight:800; white-space:nowrap;
  }
  .home-dot {
    width:20px; height:20px; border-radius:10px; background:#E50914;
    display:flex; align-items:center; justify-content:center; font-size:11px;
  }
  .you-wrap { position:relative; display:flex; align-items:center; gap:8px; }
  .you-pulse {
    width:24px; height:24px; border-radius:12px; background:rgba(229,9,20,0.28);
    display:flex; align-items:center; justify-content:center;
    animation: pulse 1.6s infinite ease-out;
  }
  .you-core {
    width:14px; height:14px; border-radius:7px; background:#E50914;
    border:2.5px solid #FFFFFF; box-shadow:0 2px 8px rgba(0,0,0,0.5);
  }
  .you-label {
    background:#121216; color:#FFFFFF; padding:4px 9px; border-radius:999px;
    border:1.5px solid #3A1115; font-size:11px; font-weight:800; white-space:nowrap;
    box-shadow:0 3px 10px rgba(0,0,0,0.35);
  }
  .you-met {
    background:rgba(18,18,22,0.88); color:#D4D4D8; padding:2px 8px; border-radius:999px;
    font-size:10px; font-weight:700; margin-top:3px; display:inline-block;
  }
  @keyframes pulse {
    0% { transform:scale(0.95); opacity:0.95; }
    70% { transform:scale(1.55); opacity:0.25; }
    100% { transform:scale(0.95); opacity:0.95; }
  }
  .leaflet-control-attribution { font-size:8px !important; opacity:0.65; }
</style>
</head>
<body>
<div id="map"></div>
<script>
  var map = L.map('map', { zoomControl: false, attributionControl: true }).setView([${initLat}, ${initLng}], 17);

  var gStreet = L.tileLayer('https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}', { maxZoom: 20, attribution: 'Map' });
  var osmFallback = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: 'OSM' });
  var gSat = L.tileLayer('https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}', { maxZoom: 20, attribution: 'Satellite' });
  var esriFallback = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19 });
  var darkLayer = L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png', { maxZoom: 19 });

  var activeLayer = gStreet.addTo(map);
  var switchedToOsm = false;
  gStreet.on('tileerror', function() {
    if (!switchedToOsm && activeLayer === gStreet) {
      switchedToOsm = true;
      map.removeLayer(gStreet);
      activeLayer = osmFallback.addTo(map);
    }
  });
  var switchedSat = false;
  gSat.on('tileerror', function() {
    if (!switchedSat && activeLayer === gSat) {
      switchedSat = true;
      map.removeLayer(gSat);
      activeLayer = esriFallback.addTo(map);
    }
  });

  var casingLine = L.polyline([], { color: '#FFFFFF', weight: 8, opacity: 0.9, lineJoin: 'round' }).addTo(map);
  var routeLine = L.polyline([], { color: '#E50914', weight: 5, opacity: 1, lineJoin: 'round' }).addTo(map);
  var homeMarker = null;
  var liveMarker = null;

  window.setMapStyle = function(mode) {
    try { map.removeLayer(activeLayer); } catch(e){}
    if (mode === 'satellite') {
      activeLayer = (switchedSat ? esriFallback : gSat).addTo(map);
    } else if (mode === 'dark') {
      activeLayer = darkLayer.addTo(map);
    } else {
      activeLayer = (switchedToOsm ? osmFallback : gStreet).addTo(map);
    }
  };

  window.zoomMap = function(delta) {
    if (delta > 0) map.zoomIn();
    else map.zoomOut();
  };

  window.recenterMap = function(lat, lng) {
    if (typeof lat === 'number' && typeof lng === 'number') {
      map.setView([lat, lng], Math.max(map.getZoom(), 17), { animate: true });
    }
  };

  window.updateWalkMap = function(payload) {
    if (!payload) return;
    var pts = Array.isArray(payload.points) ? payload.points : [];
    if (pts.length > 0) {
      var latlngs = pts.map(function(p) { return [p.lat, p.lng]; });
      casingLine.setLatLngs(latlngs);
      routeLine.setLatLngs(latlngs);

      var first = latlngs[0];
      var last = latlngs[latlngs.length - 1];
      var homeIcon = L.divIcon({
        className: '',
        html: '<div class="home-pin"><span class="home-dot">&#8962;</span><span>HOME START</span></div>',
        iconSize: [110, 32],
        iconAnchor: [16, 16]
      });
      if (!homeMarker) {
        homeMarker = L.marker(first, { icon: homeIcon }).addTo(map);
      } else if (pts.length === 1) {
        homeMarker.setLatLng(first);
      }

      var speedTxt = payload.speedKmh !== undefined ? (payload.speedKmh + ' km/h') : '0 km/h';
      var metTxt = payload.met ? (payload.met + ' MET') : '';
      var youIcon = L.divIcon({
        className: '',
        html: '<div class="you-wrap"><div class="you-pulse"><div class="you-core"></div></div><div><div class="you-label">YOU &middot; ' + speedTxt + '</div>' + (metTxt ? '<div class="you-met">' + metTxt + '</div>' : '') + '</div></div>',
        iconSize: [160, 44],
        iconAnchor: [12, 12]
      });
      if (!liveMarker) {
        liveMarker = L.marker(last, { icon: youIcon }).addTo(map);
      } else {
        liveMarker.setLatLng(last);
        liveMarker.setIcon(youIcon);
      }
      if (payload.follow !== false) {
        map.panTo(last, { animate: true });
      }
    } else if (payload.center && typeof payload.center.lat === 'number') {
      var c = [payload.center.lat, payload.center.lng];
      if (!window.__didInitialView) {
        window.__didInitialView = true;
        map.setView(c, 17, { animate: false });
      } else {
        map.panTo(c, { animate: true });
      }
      var readyIcon = L.divIcon({
        className: '',
        html: '<div class="you-wrap"><div class="you-pulse"><div class="you-core"></div></div><div class="you-label">YOU &middot; HOME</div></div>',
        iconSize: [130, 30],
        iconAnchor: [12, 12]
      });
      if (!liveMarker) {
        liveMarker = L.marker(c, { icon: readyIcon }).addTo(map);
      } else {
        liveMarker.setLatLng(c);
        liveMarker.setIcon(readyIcon);
      }
    }
  };
</script>
</body>
</html>`;
}

export default function WalkingTrackerScreen() {
  const { user, profile, settings, lang, bumpCatalog } = useAppStore();
  const displayName = (user?.display_name || profile?.name || 'Athlete').trim().split(/\s+/)[0];
  const weightKg = Math.max(35, Number(profile?.weightKg || settings?.weight_kg || 68));
  const heightCm = Math.max(120, Number(profile?.heightCm || settings?.height_cm || 170));
  const strideMeters = (heightCm * 0.415) / 100;
  const userGoal = String(profile?.goal || settings?.main_goal || settings?.goal_type || 'keep_fit');

  const [activeTab, setActiveTab] = useState<WalkTab>('live');
  const [nowClock, setNowClock] = useState<Date>(() => new Date());

  // Pre-walk AI planning questions state (initialized from saved AI intake target if set)
  const savedWalkKm = useMemo(() => {
    try {
      const es = typeof settings?.eating_schedule_json === 'string'
        ? JSON.parse(settings.eating_schedule_json)
        : settings?.eating_schedule_json;
      return es?.walkTargetKm ? String(es.walkTargetKm) : '2.0';
    } catch { return '2.0'; }
  }, [settings?.eating_schedule_json]);
  const [targetKmInput, setTargetKmInput] = useState(savedWalkKm);
  const [walkMode, setWalkMode] = useState<'brisk_liss' | 'gym_recovery' | 'light_stroll'>('brisk_liss');
  const [preFeeling, setPreFeeling] = useState<'fresh' | 'after_meal' | 'tired' | 'sore'>('fresh');
  const [prePlanLoading, setPrePlanLoading] = useState(false);
  const [preWalkPlan, setPreWalkPlan] = useState<any>(null);

  // Live tracking state
  const [walkState, setWalkState] = useState<WalkState>('idle');
  useEffect(() => {
    if (walkState === 'idle' && savedWalkKm) setTargetKmInput(savedWalkKm);
  }, [savedWalkKm, walkState]);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [distanceMeters, setDistanceMeters] = useState(0);
  const [path, setPath] = useState<CoordPoint[]>([]);
  const [centerCoord, setCenterCoord] = useState<{ lat: number; lng: number }>({ lat: 16.5062, lng: 80.6480 });
  const [mapReady, setMapReady] = useState(false);
  const [mapStyle, setMapStyle] = useState<MapStyle>('street');
  const [followUser, setFollowUser] = useState(true);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<any>(null);
  const [permStatus, setPermStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');

  // History & 2-Month Calendar state
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyData, setHistoryData] = useState<any>(null);
  const [calMonthTab, setCalMonthTab] = useState<'this' | 'last'>('this');
  const [selectedDateIso, setSelectedDateIso] = useState<string | null>(null);
  const [expandedWalkId, setExpandedWalkId] = useState<number | null>(null);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const lastPointRef = useRef<CoordPoint | null>(null);
  const clapPlayerRef = useRef<AudioPlayer | null>(null);
  const webViewRef = useRef<any>(null);

  const mapHtml = useMemo(
    () => buildWalkingMapHtml(centerCoord.lat, centerCoord.lng),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const loadHistory = useCallback(async () => {
    if (!user) return;
    setHistoryLoading(true);
    try {
      const { data } = await healthApi.walkHistory();
      setHistoryData(data);
      if (!selectedDateIso && data?.todayIso) setSelectedDateIso(data.todayIso);
    } catch { /* offline graceful */ } finally {
      setHistoryLoading(false);
    }
  }, [user, selectedDateIso]);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  // Real-time wall clock every 1 second
  useEffect(() => {
    const t = setInterval(() => setNowClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  const cleanupTracking = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    try { watchRef.current?.remove(); } catch { /* ignore */ }
    watchRef.current = null;
  };

  useEffect(() => () => {
    cleanupTracking();
    stopCoachSpeech();
    try { clapPlayerRef.current?.remove?.(); } catch { /* ignore */ }
  }, []);

  // Preview user's real location on mount if already granted
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const cur = await Location.getForegroundPermissionsAsync();
        if (!alive) return;
        if (cur.granted) {
          setPermStatus('granted');
          const pos = await Location.getLastKnownPositionAsync().catch(() => null)
            || await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
          if (alive && pos?.coords) {
            setCenterCoord({ lat: pos.coords.latitude, lng: pos.coords.longitude });
            if (pos.coords.accuracy) setGpsAccuracy(Math.round(pos.coords.accuracy));
          }
        }
      } catch { /* ignore */ }
    })();
    return () => { alive = false; };
  }, []);

  // Second-by-second walk ticker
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

  const targetDistanceMeters = Math.max(200, Math.round((parseFloat(targetKmInput) || 2) * 1000));
  const hours = elapsedSec / 3600;
  const km = distanceMeters / 1000;
  const avgSpeedKmh = hours > 0 ? Math.round((km / hours) * 10) / 10 : 0;
  const liveMet = avgSpeedKmh < 3.5 ? 2.8 : avgSpeedKmh < 4.8 ? 3.5 : avgSpeedKmh <= 6.0 ? 4.3 : 5.0;
  const liveCalories = Math.max(0, Math.round(liveMet * weightKg * hours));
  const liveFatGrams = Math.round(((liveCalories * (avgSpeedKmh >= 5.6 ? 0.55 : 0.64)) / 9) * 10) / 10;
  const liveSteps = Math.max(0, Math.round(distanceMeters / strideMeters));
  const goalPct = Math.min(100, Math.round((distanceMeters / targetDistanceMeters) * 100));

  useEffect(() => {
    if (!mapReady || !webViewRef.current) return;
    const payload = {
      points: path.map((p) => ({ lat: p.latitude, lng: p.longitude })),
      center: centerCoord,
      speedKmh: avgSpeedKmh,
      met: liveMet,
      follow: followUser,
    };
    webViewRef.current.injectJavaScript(`window.updateWalkMap && window.updateWalkMap(${JSON.stringify(payload)}); true;`);
  }, [mapReady, path, centerCoord, avgSpeedKmh, liveMet, followUser]);

  const askPreWalkAiPlan = async () => {
    setPrePlanLoading(true);
    try {
      const { data } = await aiApi.walkPlan({
        targetDistanceMeters,
        walkMode,
        feeling: preFeeling,
        weightKg,
        lang: lang === 'te' ? 'te' : (lang || 'en'),
      });
      if (data?.preWalkPlan) setPreWalkPlan(data.preWalkPlan);
    } catch {
      const estSpeed = walkMode === 'light_stroll' ? 3.8 : walkMode === 'gym_recovery' ? 4.6 : 5.2;
      const met = estSpeed >= 4.8 ? 4.3 : 3.5;
      const estMin = Math.max(4, Math.round((targetDistanceMeters / 1000 / estSpeed) * 60));
      const estCal = Math.round(met * weightKg * (estMin / 60));
      setPreWalkPlan({
        headline: `${(targetDistanceMeters / 1000).toFixed(1)} km Target · ~${estCal} kcal`,
        estMinutes: estMin,
        targetSpeedKmh: estSpeed,
        expectedCalories: estCal,
        coachTip: `Maintain ~${estSpeed} km/h for ${estMin} mins to maximize Zone-2 fat oxidation & recovery.`,
      });
    } finally {
      setPrePlanLoading(false);
    }
  };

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
        if (pt.accuracy !== null && pt.accuracy !== undefined) setGpsAccuracy(Math.round(pt.accuracy));
        setCenterCoord({ lat: pt.latitude, lng: pt.longitude });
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
        if (delta >= 1.2 && instantSpeedMs <= 7.0) {
          lastPointRef.current = pt;
          setDistanceMeters((d) => d + delta);
          setPath((arr) => (arr.length >= 400 ? [...arr.slice(-399), pt] : [...arr, pt]));
        }
      },
    );
  };

  const handleStartWalk = async () => {
    stopCoachSpeech();
    setAnalysis(null);
    setFollowUser(true);
    // Ask pre-walk AI target plan if not fetched yet
    if (!preWalkPlan) {
      askPreWalkAiPlan().catch(() => {});
    }
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setPermStatus('denied');
        Alert.alert(
          'Location Permission Needed',
          'Allow GPS access so V_build can map your walk from home and measure real distance & calories.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => Linking.openSettings() },
          ],
        );
        return;
      }
      setPermStatus('granted');
      const enabled = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!enabled) Alert.alert('Turn On GPS', 'Enable device Location / GPS for accurate street route tracking.');

      setElapsedSec(0);
      setDistanceMeters(0);
      setPath([]);
      lastPointRef.current = null;
      setWalkState('tracking');

      const initial = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }).catch(() => null);
      if (initial?.coords) {
        const startPt: CoordPoint = {
          latitude: initial.coords.latitude,
          longitude: initial.coords.longitude,
          timestamp: initial.timestamp || Date.now(),
          accuracy: initial.coords.accuracy ?? null,
        };
        lastPointRef.current = startPt;
        setPath([startPt]);
        setCenterCoord({ lat: startPt.latitude, lng: startPt.longitude });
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

  const handleCycleMapStyle = () => {
    const next: MapStyle = mapStyle === 'street' ? 'satellite' : mapStyle === 'satellite' ? 'dark' : 'street';
    setMapStyle(next);
    if (webViewRef.current) {
      webViewRef.current.injectJavaScript(`window.setMapStyle && window.setMapStyle('${next}'); true;`);
    }
  };

  const handleZoom = (delta: number) => {
    if (webViewRef.current) {
      webViewRef.current.injectJavaScript(`window.zoomMap && window.zoomMap(${delta}); true;`);
    }
  };

  const handleRecenter = async () => {
    setFollowUser(true);
    let target = path.length ? { lat: path[path.length - 1].latitude, lng: path[path.length - 1].longitude } : centerCoord;
    try {
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (pos?.coords) {
        target = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCenterCoord(target);
        if (pos.coords.accuracy) setGpsAccuracy(Math.round(pos.coords.accuracy));
      }
    } catch { /* keep */ }
    if (webViewRef.current) {
      webViewRef.current.injectJavaScript(`window.recenterMap && window.recenterMap(${target.lat}, ${target.lng}); true;`);
    }
  };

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
    } catch { /* ignore */ }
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
    const fallbackFat = Math.round(((roundedCal * 0.64) / 9) * 10) / 10;

    setAnalyzing(true);
    let finalAnalysis = null;
    try {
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
      finalAnalysis = data;
      setAnalysis(data);
      if (settings?.voice_enabled !== false && data?.voiceSummary) {
        const activeLang = lang === 'te' ? 'te' : (lang || 'en');
        speakCoachText(data.voiceSummary, activeLang, settings?.voice_rate);
      }
    } catch {
      const mins = Math.round((elapsedSec / 60) * 10) / 10;
      finalAnalysis = {
        source: 'physiology_engine',
        metrics: {
          durationSec: elapsedSec, minutes: mins, distanceMeters: roundedMeters,
          distanceKm: Math.round(km * 100) / 100, steps: roundedSteps, avgSpeedKmh,
          met: liveMet, totalCalories: roundedCal, fatBurnGrams: fallbackFat,
          cardioBoostPct: Math.min(100, Math.round((mins / 30) * 65 + 15)),
        },
        headline: `Morning Walk Complete · ${roundedCal} kcal (${fallbackFat}g Fat)`,
        caloriesSummary: `Burned ~${roundedCal} kcal in ${mins} mins at ${liveMet} MET pace (~${fallbackFat}g fat oxidized).`,
        gymPhysiqueGain: userGoal.includes('muscle')
          ? 'Brisk LISS walking delivers nutrients & clears leg soreness without raising cortisol or interfering with muscle hypertrophy.'
          : 'Zone 1-2 oxidative walking preserves muscle tissue while steadily burning fat.',
        improvementSummary: `Recorded ${roundedSteps.toLocaleString()} steps across ${km.toFixed(2)} km.`,
        improvementSuggestion: 'Aim for 25-30 minutes at 4.8-5.6 km/h brisk pace (4.3 MET) for peak fat & vascular conditioning.',
        postWalkNutrition: 'Rehydrate with 300-400ml water and pair clean protein around breakfast.',
      };
      setAnalysis(finalAnalysis);
    } finally {
      setAnalyzing(false);
    }

    if (user) {
      await healthApi.logWalkSession({
        durationSec: elapsedSec,
        calories: finalAnalysis?.metrics?.totalCalories ?? roundedCal,
        fatGrams: finalAnalysis?.metrics?.fatBurnGrams ?? fallbackFat,
        steps: roundedSteps,
        distanceMeters: roundedMeters,
        targetDistanceMeters,
        avgSpeedKmh,
        metValue: finalAnalysis?.metrics?.met ?? liveMet,
        walkMode,
        analysis: finalAnalysis,
      }).catch(() => {});
      bumpCatalog();
      loadHistory();
    }
  };

  // Calendar computations (This Month & Last Month)
  const fallbackNow = nowClock;
  const fallbackThis = {
    year: fallbackNow.getFullYear(),
    month: fallbackNow.getMonth() + 1,
    label: fallbackNow.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
    totalWalks: 0, activeDays: 0, totalDistanceKm: 0, totalCalories: 0, totalSteps: 0, byDate: {},
  };
  const lastDt = new Date(fallbackNow.getFullYear(), fallbackNow.getMonth() - 1, 1);
  const fallbackLast = {
    year: lastDt.getFullYear(),
    month: lastDt.getMonth() + 1,
    label: lastDt.toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
    totalWalks: 0, activeDays: 0, totalDistanceKm: 0, totalCalories: 0, totalSteps: 0, byDate: {},
  };

  const thisMonth = historyData?.thisMonth || fallbackThis;
  const lastMonth = historyData?.lastMonth || fallbackLast;
  const activeMonth = calMonthTab === 'this' ? thisMonth : lastMonth;
  const monthGrid = useMemo(
    () => buildMonthGrid(Number(activeMonth.year), Number(activeMonth.month)),
    [activeMonth.year, activeMonth.month],
  );
  const selectedDayInfo = selectedDateIso ? activeMonth.byDate?.[selectedDateIso] || null : null;
  const selectedDaySessions: any[] = useMemo(() => {
    const list: any[] = Array.isArray(historyData?.sessions) ? historyData.sessions : [];
    if (!selectedDateIso) return list;
    const hit = list.filter((s) => s.date === selectedDateIso);
    return hit.length ? hit : [];
  }, [historyData?.sessions, selectedDateIso]);

  const svgFallback = useMemo(() => {
    const W = 280; const H = 160; const PAD = 20;
    if (!path.length) return null;
    if (path.length === 1) return { pointsStr: `${W / 2},${H / 2}`, start: { x: W / 2, y: H / 2 }, end: { x: W / 2, y: H / 2 } };
    const lats = path.map((p) => p.latitude); const lons = path.map((p) => p.longitude);
    const minLat = Math.min(...lats); const maxLat = Math.max(...lats);
    const minLon = Math.min(...lons); const maxLon = Math.max(...lons);
    const spanLat = Math.max(0.00015, maxLat - minLat); const spanLon = Math.max(0.00015, maxLon - minLon);
    const pts = path.map((p) => ({
      x: Math.round((PAD + ((p.longitude - minLon) / spanLon) * (W - PAD * 2)) * 10) / 10,
      y: Math.round((H - PAD - ((p.latitude - minLat) / spanLat) * (H - PAD * 2)) * 10) / 10,
    }));
    return { pointsStr: pts.map((c) => `${c.x},${c.y}`).join(' '), start: pts[0], end: pts[pts.length - 1] };
  }, [path]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      {/* Top Switch Bar with Live Real Time */}
      <View style={styles.topHeaderBar}>
        <View>
          <Text style={styles.headerTitle}>Walking Tracker</Text>
          <Text style={styles.realTimeClock}>
            {nowClock.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })} · {formatWallTime(nowClock)}
          </Text>
        </View>
        <View style={styles.tabSwitchWrap}>
          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'live' && styles.tabPillOn]}
            onPress={() => setActiveTab('live')}
          >
            <Text style={[styles.tabPillText, activeTab === 'live' && styles.tabPillTextOn]}>Live Map</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.tabPill, activeTab === 'calendar' && styles.tabPillOn]}
            onPress={() => { setActiveTab('calendar'); loadHistory(); }}
          >
            <Text style={[styles.tabPillText, activeTab === 'calendar' && styles.tabPillTextOn]}>History &amp; Cal</Text>
          </TouchableOpacity>
        </View>
      </View>

      {activeTab === 'live' ? (
        <View style={{ flex: 1 }}>
          {/* Google-Maps-Style Upper Interactive Map Viewport */}
          <View style={styles.mapContainer}>
            {NativeWebView ? (
              <NativeWebView
                ref={webViewRef}
                source={{ html: mapHtml }}
                style={styles.mapWebView}
                originWhitelist={['*']}
                javaScriptEnabled
                domStorageEnabled
                onLoadEnd={() => setMapReady(true)}
              />
            ) : (
              <View style={styles.webFallbackBox}>
                <Svg width="100%" height="100%" viewBox="0 0 280 160">
                  <Rect x="0" y="0" width="280" height="160" fill="#181820" />
                  <Line x1="0" y1="80" x2="280" y2="80" stroke="#282834" strokeWidth="1" />
                  <Line x1="140" y1="0" x2="140" y2="160" stroke="#282834" strokeWidth="1" />
                  {svgFallback && (
                    <>
                      <Polyline points={svgFallback.pointsStr} fill="none" stroke="#E50914" strokeWidth="4" />
                      <Circle cx={svgFallback.start.x} cy={svgFallback.start.y} r="6" fill="#FFFFFF" />
                      <Circle cx={svgFallback.end.x} cy={svgFallback.end.y} r="7" fill="#E50914" />
                    </>
                  )}
                </Svg>
              </View>
            )}

            <View style={styles.mapTopPill}>
              <View style={[styles.liveDot, walkState === 'tracking' && styles.liveDotOn]} />
              <View>
                <Text style={styles.mapTopTitle}>HOME TO ROUTE · {displayName.toUpperCase()}</Text>
                <Text style={styles.mapTopSub}>
                  {walkState === 'tracking'
                    ? (gpsAccuracy ? `±${gpsAccuracy}m GPS · ${formatWallTime(nowClock)}` : `GPS LIVE · ${formatWallTime(nowClock)}`)
                    : permStatus === 'denied'
                      ? 'Location Permission Needed'
                      : `${mapStyle.toUpperCase()} MAP · ${(targetDistanceMeters / 1000).toFixed(1)} KM GOAL`}
                </Text>
              </View>
            </View>

            <View style={styles.mapRightControls}>
              <TouchableOpacity style={styles.mapCircleBtn} onPress={handleCycleMapStyle} activeOpacity={0.85}>
                <Icon name="layers" size={18} color="#18181B" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.mapCircleBtn} onPress={handleRecenter} activeOpacity={0.85}>
                <Icon name="locate" size={18} color="#E50914" />
              </TouchableOpacity>
              <View style={styles.zoomCard}>
                <TouchableOpacity style={styles.zoomBtn} onPress={() => handleZoom(1)} activeOpacity={0.75}>
                  <Icon name="plus" size={17} color="#18181B" />
                </TouchableOpacity>
                <View style={styles.zoomDivider} />
                <TouchableOpacity style={styles.zoomBtn} onPress={() => handleZoom(-1)} activeOpacity={0.75}>
                  <Icon name="minus" size={17} color="#18181B" />
                </TouchableOpacity>
              </View>
            </View>
          </View>

          {/* Bottom Sheet: Telemetry + Pre-Walk AI Questions + Post-Walk Report */}
          <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent} showsVerticalScrollIndicator={false}>
            <View style={styles.dragHandle} />

            <Text style={styles.clockText}>{formatClock(elapsedSec)}</Text>
            <Text style={styles.clockSub}>
              {walkState === 'tracking'
                ? `GOAL ${(targetDistanceMeters / 1000).toFixed(1)} KM · ${goalPct}% COMPLETE`
                : walkState === 'paused'
                  ? 'WALK PAUSED'
                  : walkState === 'stopped'
                    ? 'STOPPED · CLAPS PLAYED & REPORT SAVED'
                    : `READY · ${weightKg} KG · TARGET ${(targetDistanceMeters / 1000).toFixed(1)} KM`}
            </Text>

            {/* Target Distance Progress Bar */}
            {walkState === 'tracking' && (
              <View style={styles.goalBarWrap}>
                <View style={[styles.goalBarFill, { width: `${Math.max(4, goalPct)}%` }]} />
              </View>
            )}

            <View style={styles.metricsRow}>
              <View style={styles.metricTile}>
                <Text style={styles.metricVal}>{km >= 1 ? `${km.toFixed(2)} km` : `${Math.round(distanceMeters)} m`}</Text>
                <Text style={styles.metricLbl}>Distance</Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricVal}>{liveCalories} kcal</Text>
                <Text style={styles.metricLbl}>Calories</Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricVal}>{liveSteps.toLocaleString()}</Text>
                <Text style={styles.metricLbl}>Steps</Text>
              </View>
              <View style={styles.metricTile}>
                <Text style={styles.metricVal}>{liveFatGrams} g</Text>
                <Text style={styles.metricLbl}>Fat Burned</Text>
              </View>
            </View>

            {/* Pre-Walk Questions (shown when idle before walk starts) */}
            {walkState === 'idle' && (
              <View style={styles.preWalkCard}>
                <Text style={styles.preWalkTitle}>BEFORE YOU START · HOW FAR ARE YOU WALKING?</Text>
                <View style={styles.presetRow}>
                  {['0.5', '1.0', '2.0', '3.0', '5.0'].map((d) => (
                    <TouchableOpacity
                      key={d}
                      style={[styles.presetChip, targetKmInput === d && styles.presetChipOn]}
                      onPress={() => { setTargetKmInput(d); setPreWalkPlan(null); }}
                    >
                      <Text style={[styles.presetText, targetKmInput === d && styles.presetTextOn]}>{d} km</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                <View style={styles.customKmRow}>
                  <Text style={styles.customKmLabel}>Custom distance:</Text>
                  <View style={styles.kmInputBox}>
                    <TextInput
                      style={styles.kmInput}
                      value={targetKmInput}
                      onChangeText={(v) => { setTargetKmInput(v); setPreWalkPlan(null); }}
                      keyboardType="decimal-pad"
                      placeholder="2.0"
                      placeholderTextColor="#71717A"
                      maxLength={5}
                      maxFontSizeMultiplier={1.2}
                      multiline={false}
                    />
                    <Text style={styles.kmInputUnit}>km</Text>
                  </View>
                </View>

                <View style={[styles.presetRow, { marginTop: 8 }]}>
                  {([
                    { k: 'brisk_liss' as const, l: 'Brisk Fat Burn' },
                    { k: 'gym_recovery' as const, l: 'Gym Recovery' },
                    { k: 'light_stroll' as const, l: 'Light Stroll' },
                  ]).map((m) => (
                    <TouchableOpacity
                      key={m.k}
                      style={[styles.modeChip, walkMode === m.k && styles.presetChipOn]}
                      onPress={() => { setWalkMode(m.k); setPreWalkPlan(null); }}
                    >
                      <Text style={[styles.presetText, walkMode === m.k && styles.presetTextOn]}>{m.l}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <View style={[styles.presetRow, { marginTop: 8 }]}>
                  {([
                    { k: 'fresh' as const, l: 'Fresh' },
                    { k: 'after_meal' as const, l: 'Post Meal' },
                    { k: 'tired' as const, l: 'Tired' },
                    { k: 'sore' as const, l: 'Leg Sore' },
                  ]).map((f) => (
                    <TouchableOpacity
                      key={f.k}
                      style={[styles.modeChip, preFeeling === f.k && styles.presetChipOn]}
                      onPress={() => { setPreFeeling(f.k); setPreWalkPlan(null); }}
                    >
                      <Text style={[styles.presetText, preFeeling === f.k && styles.presetTextOn]}>{f.l}</Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <TouchableOpacity style={styles.askAiBtn} onPress={askPreWalkAiPlan} disabled={prePlanLoading}>
                  {prePlanLoading
                    ? <ActivityIndicator size="small" color="#FFFFFF" />
                    : <Text style={styles.askAiBtnText}>Ask AI Target Plan Before Walking</Text>}
                </TouchableOpacity>

                {!!preWalkPlan && (
                  <View style={styles.aiPreviewBox}>
                    <Text style={styles.aiPreviewHead}>{preWalkPlan.headline}</Text>
                    <Text style={styles.aiPreviewBody}>{preWalkPlan.coachTip}</Text>
                  </View>
                )}
              </View>
            )}

            {/* Start / Pause / Stop Buttons */}
            {walkState === 'idle' || walkState === 'stopped' ? (
              <TouchableOpacity style={styles.startBtn} activeOpacity={0.9} onPress={handleStartWalk}>
                <Icon name="play" size={19} color="#FFFFFF" />
                <Text style={styles.startBtnText}>
                  {walkState === 'stopped' ? 'START NEW WALK' : `START ${(targetDistanceMeters / 1000).toFixed(1)} KM WALK`}
                </Text>
              </TouchableOpacity>
            ) : (
              <View style={styles.actionRow}>
                <TouchableOpacity style={styles.pauseBtn} activeOpacity={0.85} onPress={handlePauseResume}>
                  <Icon name={walkState === 'tracking' ? 'pause' : 'play'} size={17} color="#FFFFFF" />
                  <Text style={styles.pauseBtnText}>{walkState === 'tracking' ? 'PAUSE' : 'RESUME'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.stopBtn} activeOpacity={0.9} onPress={handleStopWalk}>
                  <Icon name="check" size={17} color="#FFFFFF" />
                  <Text style={styles.stopBtnText}>STOP &amp; FINISH</Text>
                </TouchableOpacity>
              </View>
            )}

            {analyzing && (
              <View style={styles.loadingCard}>
                <ActivityIndicator color="#EF4444" size="large" />
                <Text style={styles.loadingTitle}>Calculating Calories &amp; Body Gains...</Text>
              </View>
            )}

            {!!analysis && !analyzing && (
              <View style={styles.reportWrap}>
                <View style={styles.reportHeadRow}>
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
              </View>
            )}
          </ScrollView>
        </View>
      ) : (
        /* History & 2-Month Calendar Tab */
        <ScrollView contentContainerStyle={styles.calScroll} showsVerticalScrollIndicator={false}>
          {/* This Month vs Last Month Summary Cards */}
          <View style={styles.monthCompareRow}>
            <TouchableOpacity
              style={[styles.monthSummaryCard, calMonthTab === 'this' && styles.monthSummaryOn]}
              onPress={() => { setCalMonthTab('this'); setSelectedDateIso(null); }}
            >
              <Text style={styles.monthKicker}>THIS MONTH</Text>
              <Text style={styles.monthLabel}>{thisMonth.label}</Text>
              <Text style={styles.monthStat}>{thisMonth.totalDistanceKm} km · {thisMonth.totalCalories} kcal</Text>
              <Text style={styles.monthSub}>{thisMonth.totalWalks} walks · {thisMonth.activeDays} days</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.monthSummaryCard, calMonthTab === 'last' && styles.monthSummaryOn]}
              onPress={() => { setCalMonthTab('last'); setSelectedDateIso(null); }}
            >
              <Text style={styles.monthKicker}>LAST MONTH</Text>
              <Text style={styles.monthLabel}>{lastMonth.label}</Text>
              <Text style={styles.monthStat}>{lastMonth.totalDistanceKm} km · {lastMonth.totalCalories} kcal</Text>
              <Text style={styles.monthSub}>{lastMonth.totalWalks} walks · {lastMonth.activeDays} days</Text>
            </TouchableOpacity>
          </View>

          {/* 7-Column Month Calendar */}
          <View style={styles.calCard}>
            <View style={styles.calHeaderRow}>
              <Text style={styles.calCardTitle}>{activeMonth.label} Walking Calendar</Text>
              {historyLoading && <ActivityIndicator size="small" color="#EF4444" />}
            </View>
            <View style={styles.weekDaysRow}>
              {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((w, idx) => (
                <Text key={idx} style={styles.weekDayHdr}>{w}</Text>
              ))}
            </View>
            <View style={styles.calGrid}>
              {monthGrid.map((cell) => {
                if (!cell.day || !cell.iso) {
                  return <View key={cell.key} style={styles.calCellEmpty} />;
                }
                const info = activeMonth.byDate?.[cell.iso];
                const walked = !!info && info.walks > 0;
                const isToday = cell.iso === historyData?.todayIso;
                const isSel = cell.iso === selectedDateIso;
                return (
                  <TouchableOpacity
                    key={cell.key}
                    style={[
                      styles.calCell,
                      walked && styles.calCellWalked,
                      isToday && styles.calCellToday,
                      isSel && styles.calCellSelected,
                    ]}
                    onPress={() => setSelectedDateIso(isSel ? null : cell.iso)}
                  >
                    <Text style={[styles.calDayNum, walked && { color: '#FFFFFF', fontWeight: '900' }]}>{cell.day}</Text>
                    {walked && <Text style={styles.calMiniKm}>{(info.distanceMeters / 1000).toFixed(1)}k</Text>}
                  </TouchableOpacity>
                );
              })}
            </View>

            {!!selectedDateIso && (
              <View style={styles.selectedDayBanner}>
                <Text style={styles.selectedDayText}>
                  {selectedDateIso}: {selectedDayInfo
                    ? `${selectedDayInfo.walks} walk(s) · ${(selectedDayInfo.distanceMeters / 1000).toFixed(2)} km · ${selectedDayInfo.calories} kcal`
                    : 'No walks logged on this date'}
                </Text>
                <TouchableOpacity onPress={() => setSelectedDateIso(null)}>
                  <Text style={styles.showAllLink}>Show All</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>

          {/* All Walk History List */}
          <View style={styles.histHeadRow}>
            <Text style={styles.histTitle}>Walk History</Text>
            <Text style={styles.histCount}>{historyData?.allTimeTotals?.totalWalks || 0} total walks</Text>
          </View>

          {selectedDaySessions.length ? selectedDaySessions.map((w) => {
            const expanded = expandedWalkId === w.id;
            return (
              <TouchableOpacity
                key={w.id}
                style={styles.histRowCard}
                onPress={() => setExpandedWalkId(expanded ? null : w.id)}
              >
                <View style={styles.histRowTop}>
                  <View style={styles.histIcon}><Icon name="walk" size={18} color="#EF4444" /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.histRowTitle}>
                      {w.distanceMeters >= 1000 ? `${(w.distanceMeters / 1000).toFixed(2)} km` : `${w.distanceMeters} m`} Walk · {w.calories} kcal
                    </Text>
                    <Text style={styles.histRowMeta}>
                      {w.date} {w.startedAt ? `· ${new Date(w.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''} · {Math.max(1, Math.round(w.durationSec / 60))} min · {w.avgSpeedKmh} km/h
                    </Text>
                  </View>
                  <Text style={styles.histFatBadge}>{w.fatGrams}g fat</Text>
                </View>
                {expanded && !!w.analysis && (
                  <View style={styles.histDetail}>
                    {!!w.analysis.headline && <Text style={styles.histDetailHead}>{w.analysis.headline}</Text>}
                    {!!w.analysis.gymPhysiqueGain && <Text style={styles.histDetailBody}>{w.analysis.gymPhysiqueGain}</Text>}
                    {!!w.analysis.improvementSuggestion && (
                      <Text style={[styles.histDetailBody, { color: '#FCA5A5', marginTop: 4 }]}>{w.analysis.improvementSuggestion}</Text>
                    )}
                  </View>
                )}
              </TouchableOpacity>
            );
          }) : (
            <View style={styles.emptyHistBox}>
              <Text style={styles.emptyHistText}>
                {selectedDateIso ? 'No walk records for this day.' : 'No walks recorded yet. Start your first morning walk!'}
              </Text>
            </View>
          )}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  topHeaderBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
    backgroundColor: '#0A0A0D',
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E26',
  },
  headerTitle: { color: '#EF4444', fontSize: 18, fontWeight: '900' },
  realTimeClock: { color: '#D4D4D8', fontSize: 11, fontWeight: '700', marginTop: 2 },
  tabSwitchWrap: {
    flexDirection: 'row',
    backgroundColor: '#14141A',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#262632',
    padding: 3,
  },
  tabPill: { paddingHorizontal: 11, paddingVertical: 6, borderRadius: 999 },
  tabPillOn: { backgroundColor: '#E50914' },
  tabPillText: { color: '#A1A1AA', fontSize: 11, fontWeight: '800' },
  tabPillTextOn: { color: '#FFFFFF' },
  mapContainer: {
    height: MAP_HEIGHT,
    width: '100%',
    backgroundColor: '#16161C',
    position: 'relative',
  },
  mapWebView: { flex: 1, backgroundColor: '#E5E3DF' },
  webFallbackBox: { flex: 1, backgroundColor: '#141418' },
  mapTopPill: {
    position: 'absolute', top: 10, left: 12,
    flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(18, 18, 22, 0.92)', borderWidth: 1, borderColor: '#3A1115',
    borderRadius: 12, paddingHorizontal: 10, paddingVertical: 7,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#71717A' },
  liveDotOn: { backgroundColor: '#EF4444' },
  mapTopTitle: { color: '#FFFFFF', fontSize: 10, fontWeight: '900', letterSpacing: 0.4 },
  mapTopSub: { color: '#FCA5A5', fontSize: 10, fontWeight: '700', marginTop: 1 },
  mapRightControls: { position: 'absolute', top: 10, right: 12, alignItems: 'center', gap: 8 },
  mapCircleBtn: {
    width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center', justifyContent: 'center', elevation: 4,
  },
  zoomCard: { backgroundColor: 'rgba(255,255,255,0.95)', borderRadius: 12, overflow: 'hidden', elevation: 4 },
  zoomBtn: { width: 36, height: 32, alignItems: 'center', justifyContent: 'center' },
  zoomDivider: { height: 1, backgroundColor: '#E4E4E7' },
  sheetScroll: {
    flex: 1, marginTop: -16, borderTopLeftRadius: 24, borderTopRightRadius: 24,
    backgroundColor: '#0D0D12', borderTopWidth: 1, borderColor: '#2A2A35',
  },
  sheetContent: { paddingHorizontal: spacing.lg, paddingTop: 10, paddingBottom: 28 },
  dragHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: '#3F3F46', alignSelf: 'center', marginBottom: 10 },
  clockText: { color: '#FFFFFF', fontSize: 36, fontWeight: '900', textAlign: 'center', letterSpacing: 1 },
  clockSub: { color: '#A1A1AA', fontSize: 10, fontWeight: '800', letterSpacing: 0.9, textAlign: 'center', marginTop: 2, marginBottom: 10 },
  goalBarWrap: { height: 6, borderRadius: 3, backgroundColor: '#1E1E26', marginBottom: 12, overflow: 'hidden' },
  goalBarFill: { height: 6, borderRadius: 3, backgroundColor: '#E50914' },
  metricsRow: { flexDirection: 'row', gap: 8 },
  metricTile: {
    flex: 1, backgroundColor: '#15151C', borderWidth: 1, borderColor: '#262632',
    borderRadius: radius.lg, paddingVertical: 9, paddingHorizontal: 5, alignItems: 'center',
  },
  metricVal: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  metricLbl: { color: '#9CA3AF', fontSize: 10, marginTop: 2, fontWeight: '600' },
  preWalkCard: {
    marginTop: 12, backgroundColor: '#14141A', borderWidth: 1, borderColor: '#3A1115',
    borderRadius: 16, padding: 12,
  },
  preWalkTitle: { color: '#EF4444', fontSize: 10, fontWeight: '900', letterSpacing: 0.8, marginBottom: 8 },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  presetChip: {
    backgroundColor: '#1D1D26', borderWidth: 1, borderColor: '#2D2D3A',
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6,
  },
  modeChip: {
    backgroundColor: '#1D1D26', borderWidth: 1, borderColor: '#2D2D3A',
    borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5,
  },
  presetChipOn: { backgroundColor: '#E50914', borderColor: '#FF4D5A' },
  presetText: { color: '#D4D4D8', fontSize: 11, fontWeight: '700' },
  presetTextOn: { color: '#FFFFFF', fontWeight: '900' },
  customKmRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 10,
  },
  customKmLabel: { color: '#A1A1AA', fontSize: 12, fontWeight: '700' },
  kmInputBox: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#0E0E13',
    borderWidth: 1, borderColor: '#52141A', borderRadius: 12,
    paddingHorizontal: 12, minWidth: 104, minHeight: 44,
  },
  kmInput: {
    flex: 1, minWidth: 46, paddingHorizontal: 2, paddingVertical: 6, includeFontPadding: false,
    textAlignVertical: 'center', color: '#FFFFFF', fontSize: 15, fontWeight: '800', textAlign: 'center',
  },
  kmInputUnit: { color: '#EF4444', fontSize: 12, fontWeight: '800', marginLeft: 4 },
  askAiBtn: {
    marginTop: 10, backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A',
    borderRadius: 999, paddingVertical: 8, alignItems: 'center',
  },
  askAiBtnText: { color: '#FCA5A5', fontSize: 12, fontWeight: '800' },
  aiPreviewBox: { marginTop: 8, backgroundColor: '#1A0A0D', borderRadius: 10, padding: 10 },
  aiPreviewHead: { color: '#FFFFFF', fontSize: 12, fontWeight: '900' },
  aiPreviewBody: { color: '#FCA5A5', fontSize: 11, marginTop: 3, lineHeight: 16 },
  startBtn: {
    marginTop: 14, height: 48, borderRadius: 12, backgroundColor: '#E50914',
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  startBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', letterSpacing: 0.7 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  pauseBtn: {
    flex: 1, height: 48, borderRadius: 12, backgroundColor: '#16161E', borderWidth: 1, borderColor: '#343440',
    alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6,
  },
  pauseBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  stopBtn: {
    flex: 1.25, height: 48, borderRadius: 12, backgroundColor: '#E50914',
    alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6,
  },
  stopBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  loadingCard: {
    marginTop: 16, backgroundColor: '#14141A', borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.xl, padding: 22, alignItems: 'center', gap: 8,
  },
  loadingTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  reportWrap: { marginTop: 16, gap: 10 },
  reportHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sourcePill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#B91C1C', borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5,
  },
  sourcePillText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  speakBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
  },
  speakBtnText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },
  reportHeadline: { color: colors.primaryLight, fontSize: 19, fontWeight: '900' },
  infoCard: { backgroundColor: '#14141A', borderWidth: 1, borderColor: colors.border, borderRadius: radius.xl, padding: 14 },
  cardHeading: { color: '#EF4444', fontSize: 11, fontWeight: '900', letterSpacing: 0.9, marginBottom: 5 },
  cardBody: { color: '#E4E4E7', fontSize: 13, lineHeight: 19 },
  calScroll: { padding: spacing.lg, paddingBottom: 36, gap: 14 },
  monthCompareRow: { flexDirection: 'row', gap: 10 },
  monthSummaryCard: {
    flex: 1, backgroundColor: '#131319', borderWidth: 1, borderColor: '#262632', borderRadius: 16, padding: 12,
  },
  monthSummaryOn: { backgroundColor: '#24090C', borderColor: '#EF4444' },
  monthKicker: { color: '#EF4444', fontSize: 10, fontWeight: '900', letterSpacing: 0.8 },
  monthLabel: { color: '#FFFFFF', fontSize: 16, fontWeight: '900', marginTop: 2 },
  monthStat: { color: '#E4E4E7', fontSize: 12, fontWeight: '800', marginTop: 4 },
  monthSub: { color: '#9CA3AF', fontSize: 11, marginTop: 2 },
  calCard: { backgroundColor: '#131319', borderWidth: 1, borderColor: '#262632', borderRadius: 18, padding: 14 },
  calHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  calCardTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '900' },
  weekDaysRow: { flexDirection: 'row', marginBottom: 6 },
  weekDayHdr: { flex: 1, textAlign: 'center', color: '#71717A', fontSize: 11, fontWeight: '800' },
  calGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  calCellEmpty: { width: '14.28%', height: 42 },
  calCell: {
    width: '14.28%', height: 42, alignItems: 'center', justifyContent: 'center',
    borderRadius: 10, marginVertical: 1,
  },
  calCellWalked: { backgroundColor: '#8B0710' },
  calCellToday: { borderWidth: 1.5, borderColor: '#EF4444' },
  calCellSelected: { borderWidth: 2, borderColor: '#FFFFFF' },
  calDayNum: { color: '#D4D4D8', fontSize: 12, fontWeight: '700' },
  calMiniKm: { color: '#FCA5A5', fontSize: 8, fontWeight: '800', marginTop: 1 },
  selectedDayBanner: {
    marginTop: 10, backgroundColor: '#1E090C', borderRadius: 10, padding: 10,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8,
  },
  selectedDayText: { flex: 1, color: '#FCA5A5', fontSize: 11, fontWeight: '700' },
  showAllLink: { color: '#FFFFFF', fontSize: 11, fontWeight: '800', textDecorationLine: 'underline' },
  histHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  histTitle: { color: '#EF4444', fontSize: 16, fontWeight: '900' },
  histCount: { color: '#9CA3AF', fontSize: 12, fontWeight: '700' },
  histRowCard: { backgroundColor: '#131319', borderWidth: 1, borderColor: '#262632', borderRadius: 16, padding: 12 },
  histRowTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  histIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#260B0E', alignItems: 'center', justifyContent: 'center' },
  histRowTitle: { color: '#FFFFFF', fontSize: 14, fontWeight: '800' },
  histRowMeta: { color: '#9CA3AF', fontSize: 11, marginTop: 2 },
  histFatBadge: {
    color: '#FCA5A5', backgroundColor: '#260B0E', borderRadius: 999,
    paddingHorizontal: 8, paddingVertical: 4, fontSize: 10, fontWeight: '800',
  },
  histDetail: { marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#262632' },
  histDetailHead: { color: '#EF4444', fontSize: 12, fontWeight: '900', marginBottom: 4 },
  histDetailBody: { color: '#D4D4D8', fontSize: 12, lineHeight: 17 },
  emptyHistBox: { backgroundColor: '#131319', borderRadius: 16, padding: 24, alignItems: 'center' },
  emptyHistText: { color: '#9CA3AF', fontSize: 13, fontWeight: '600', textAlign: 'center' },
});
