import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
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
const MAP_HEIGHT = Math.min(390, Math.max(265, Math.round(SCREEN_H * 0.43)));

type CoordPoint = {
  latitude: number;
  longitude: number;
  timestamp: number;
  accuracy?: number | null;
};

type WalkState = 'idle' | 'tracking' | 'paused' | 'stopped';
type MapStyle = 'street' | 'satellite' | 'dark';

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
      var metTxt = payload.met ? (payload.met + ' MET · Brisk') : '';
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

  const [walkState, setWalkState] = useState<WalkState>('idle');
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

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const watchRef = useRef<Location.LocationSubscription | null>(null);
  const lastPointRef = useRef<CoordPoint | null>(null);
  const clapPlayerRef = useRef<AudioPlayer | null>(null);
  const webViewRef = useRef<any>(null);

  // Build HTML shell once with initial coords so map never reloads while walking
  const mapHtml = useMemo(
    () => buildWalkingMapHtml(centerCoord.lat, centerCoord.lng),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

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

  // Preview user's real location right away if permission is already granted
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

  // Second-by-second live clock ticker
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

  // Live physiology computations every second (Compendium MET + LISS Zone-2 lipid ratio)
  const hours = elapsedSec / 3600;
  const km = distanceMeters / 1000;
  const avgSpeedKmh = hours > 0 ? Math.round((km / hours) * 10) / 10 : 0;
  const liveMet = avgSpeedKmh < 3.5 ? 2.8 : avgSpeedKmh < 4.8 ? 3.5 : avgSpeedKmh <= 6.0 ? 4.3 : 5.0;
  const liveCalories = Math.max(0, Math.round(liveMet * weightKg * hours));
  const liveFatGrams = Math.round(((liveCalories * (avgSpeedKmh >= 5.6 ? 0.55 : 0.64)) / 9) * 10) / 10;
  const liveSteps = Math.max(0, Math.round(distanceMeters / strideMeters));

  // Push live path & markers into Leaflet WebView without reloading page
  useEffect(() => {
    if (!mapReady || !webViewRef.current) return;
    const payload = {
      points: path.map((p) => ({ lat: p.latitude, lng: p.longitude })),
      center: centerCoord,
      speedKmh: avgSpeedKmh,
      met: liveMet,
      follow: followUser,
    };
    const js = `window.updateWalkMap && window.updateWalkMap(${JSON.stringify(payload)}); true;`;
    webViewRef.current.injectJavaScript(js);
  }, [mapReady, path, centerCoord, avgSpeedKmh, liveMet, followUser]);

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
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setPermStatus('denied');
        Alert.alert(
          'Location Permission Needed',
          'Allow GPS access so V_build can show your real street route from home and calculate calories.',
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
        Alert.alert('Turn On GPS', 'Enable device Location / GPS for accurate street route tracking.');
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
      const cur = await Location.getForegroundPermissionsAsync();
      if (!cur.granted) {
        const asked = await Location.requestForegroundPermissionsAsync();
        if (asked.granted) setPermStatus('granted');
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null);
      if (pos?.coords) {
        target = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCenterCoord(target);
        if (pos.coords.accuracy) setGpsAccuracy(Math.round(pos.coords.accuracy));
      }
    } catch { /* keep current */ }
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
        improvementSummary: `Recorded ${roundedSteps.toLocaleString()} steps across ${km.toFixed(2)} km.`,
        improvementSuggestion: 'Aim for 25-30 minutes at 4.8-5.6 km/h brisk pace (4.3 MET) for peak fat & vascular conditioning.',
        postWalkNutrition: 'Rehydrate with 300-400ml water and pair clean protein around breakfast.',
      });
    } finally {
      setAnalyzing(false);
    }
  };

  // Web fallback vector path projection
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
      {/* Google-Maps-Style Upper Interactive Map Viewport (independent touch from sheet ScrollView) */}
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

        {/* Top Floating Status Pill (matching Google Maps overlay mockup) */}
        <View style={styles.mapTopPill}>
          <View style={[styles.liveDot, walkState === 'tracking' && styles.liveDotOn]} />
          <View>
            <Text style={styles.mapTopTitle}>GPS MORNING WALK · {displayName.toUpperCase()}</Text>
            <Text style={styles.mapTopSub}>
              {walkState === 'tracking'
                ? (gpsAccuracy ? `±${gpsAccuracy}m LIVE` : 'GPS LIVE')
                : permStatus === 'denied'
                  ? 'Location Permission Needed'
                  : `${mapStyle.toUpperCase()} MAP · READY`}
            </Text>
          </View>
        </View>

        {/* Right Google-Maps Controls: Layers, Recenter, Zoom +/- */}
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

      {/* Slide-Up Red & Black Telemetry + Gains Scrollable Bottom Sheet */}
      <ScrollView style={styles.sheetScroll} contentContainerStyle={styles.sheetContent} showsVerticalScrollIndicator={false}>
        <View style={styles.dragHandle} />

          <Text style={styles.clockText}>{formatClock(elapsedSec)}</Text>
          <Text style={styles.clockSub}>
            {walkState === 'tracking'
              ? 'TRACKING EVERY SECOND'
              : walkState === 'paused'
                ? 'PAUSED'
                : walkState === 'stopped'
                  ? 'WALK STOPPED · CLAP CELEBRATION & GAINS READY'
                  : `READY FROM HOME · ${weightKg} KG · ${liveMet} MET`}
          </Text>

          {/* 4 Metric Tiles matching mockup */}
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

          {/* Primary Controls */}
          {walkState === 'idle' || walkState === 'stopped' ? (
            <TouchableOpacity style={styles.startBtn} activeOpacity={0.9} onPress={handleStartWalk}>
              <Icon name="play" size={19} color="#FFFFFF" />
              <Text style={styles.startBtnText}>
                {walkState === 'stopped' ? 'START NEW WALK' : 'START MORNING WALK'}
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

          {/* Compact Live Insight Bar matching mockup */}
          {!analysis && !analyzing && (
            <View style={styles.quickGainCard}>
              <View style={styles.gainPill}>
                <Text style={styles.gainPillText}>GYM RECOVERY &amp; FAT LOSS GAIN</Text>
              </View>
              <Text style={styles.quickGainBody}>
                {walkState === 'tracking'
                  ? `Active ${avgSpeedKmh} km/h (${liveMet} MET) — clears leg fatigue cleanly · Zero muscle loss`
                  : 'Starts GPS street route from home, tracks every second, plays celebration claps & analyzes fat/muscle gains.'}
              </Text>
            </View>
          )}

          {/* Post-Stop Loading */}
          {analyzing && (
            <View style={styles.loadingCard}>
              <ActivityIndicator color="#EF4444" size="large" />
              <Text style={styles.loadingTitle}>Calculating Calories &amp; Body Gains...</Text>
              <Text style={styles.loadingSub}>
                Using Compendium MET science, LISS fat-oxidation research &amp; Groq AI for {displayName}.
              </Text>
            </View>
          )}

          {/* Full Research-Grounded Post-Walk Analysis Report */}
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

              <View style={styles.infoCard}>
                <Text style={styles.cardHeading}>POST-WALK HYDRATION &amp; MEAL TIP</Text>
                <Text style={styles.cardBody}>{analysis.postWalkNutrition}</Text>
              </View>
            </View>
          )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  scroll: { paddingBottom: 32 },
  mapContainer: {
    height: MAP_HEIGHT,
    width: '100%',
    backgroundColor: '#16161C',
    position: 'relative',
  },
  mapWebView: { flex: 1, backgroundColor: '#E5E3DF' },
  webFallbackBox: { flex: 1, backgroundColor: '#141418' },
  mapTopPill: {
    position: 'absolute',
    top: 12,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(18, 18, 22, 0.92)',
    borderWidth: 1,
    borderColor: '#3A1115',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#71717A' },
  liveDotOn: { backgroundColor: '#EF4444' },
  mapTopTitle: { color: '#FFFFFF', fontSize: 11, fontWeight: '900', letterSpacing: 0.4 },
  mapTopSub: { color: '#FCA5A5', fontSize: 10, fontWeight: '700', marginTop: 1 },
  mapRightControls: {
    position: 'absolute',
    top: 12,
    right: 12,
    alignItems: 'center',
    gap: 8,
  },
  mapCircleBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 4,
  },
  zoomCard: {
    backgroundColor: 'rgba(255,255,255,0.95)',
    borderRadius: 12,
    overflow: 'hidden',
    elevation: 4,
  },
  zoomBtn: { width: 38, height: 34, alignItems: 'center', justifyContent: 'center' },
  zoomDivider: { height: 1, backgroundColor: '#E4E4E7' },
  sheetScroll: {
    flex: 1,
    marginTop: -18,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    backgroundColor: '#0D0D12',
    borderTopWidth: 1,
    borderColor: '#2A2A35',
  },
  sheetContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: 10,
    paddingBottom: 28,
  },
  dragHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3F3F46',
    alignSelf: 'center',
    marginBottom: 12,
  },
  clockText: { color: '#FFFFFF', fontSize: 40, fontWeight: '900', textAlign: 'center', letterSpacing: 1 },
  clockSub: { color: '#A1A1AA', fontSize: 10, fontWeight: '800', letterSpacing: 1, textAlign: 'center', marginTop: 2, marginBottom: 14 },
  metricsRow: { flexDirection: 'row', gap: 8 },
  metricTile: {
    flex: 1,
    backgroundColor: '#15151C',
    borderWidth: 1,
    borderColor: '#262632',
    borderRadius: radius.lg,
    paddingVertical: 10,
    paddingHorizontal: 6,
    alignItems: 'center',
  },
  metricVal: { color: '#FFFFFF', fontSize: 14, fontWeight: '900' },
  metricLbl: { color: '#9CA3AF', fontSize: 10, marginTop: 2, fontWeight: '600' },
  startBtn: {
    marginTop: 14,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#E50914',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  startBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', letterSpacing: 0.7 },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 14 },
  pauseBtn: {
    flex: 1,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#16161E',
    borderWidth: 1,
    borderColor: '#343440',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  pauseBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '800' },
  stopBtn: {
    flex: 1.25,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  stopBtnText: { color: '#FFFFFF', fontSize: 13, fontWeight: '900' },
  quickGainCard: {
    marginTop: 12,
    backgroundColor: '#14141A',
    borderWidth: 1,
    borderColor: '#2E1115',
    borderRadius: 14,
    padding: 12,
  },
  gainPill: {
    alignSelf: 'flex-start',
    backgroundColor: '#3A1115',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 3,
    marginBottom: 6,
  },
  gainPillText: { color: '#FCA5A5', fontSize: 10, fontWeight: '900', letterSpacing: 0.7 },
  quickGainBody: { color: '#D4D4D8', fontSize: 12, lineHeight: 17 },
  loadingCard: {
    marginTop: 16,
    backgroundColor: '#14141A',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  loadingTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', marginTop: 4 },
  loadingSub: { color: '#A1A1AA', fontSize: 12, textAlign: 'center', lineHeight: 17 },
  reportWrap: { marginTop: 16, gap: 10 },
  reportHeadRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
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
  reportHeadline: { color: colors.primaryLight, fontSize: 19, fontWeight: '900' },
  infoCard: {
    backgroundColor: '#14141A',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 14,
  },
  cardHeading: { color: '#EF4444', fontSize: 11, fontWeight: '900', letterSpacing: 0.9, marginBottom: 5 },
  cardBody: { color: '#E4E4E7', fontSize: 13, lineHeight: 19 },
});
