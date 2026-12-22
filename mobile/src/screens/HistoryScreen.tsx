import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, Modal, TextInput, Alert, Dimensions,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import Svg, { Line, Polyline, Circle, Rect, Path, Text as SvgText } from 'react-native-svg';
import type { MainTabParamList, RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography } from '../theme/theme';
import { Icon } from '../components/Icon';
import { ExerciseArt } from '../components/ExerciseArt';
import { achievementsApi, aiApi, healthApi, historyApi, usersApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { label } from '../i18n/labels';
import { ScreenEnter } from '../components/ScreenEnter';
import type { HistorySession } from '../types';
import { BmiGauge } from '../components/FitnessExtras';
import {
  buildVoiceCoachScript, computeBmiProfile, loadDailyAiSchedule, saveDailyAiSchedule,
  speakCoachText, stopCoachSpeech, type PerformanceSummary,
} from '../utils/bmiPlan';
import { fetchAiPerformanceMonitor, syncDailyAiCoach } from '../utils/dailyCoachSync';
import { load7DayMuscleBalance, type MuscleBucket } from '../utils/healthFilter';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Progress'>,
  NativeStackNavigationProp<RootStackParamList>
>;

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const isoDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000);

const PROGRESS_CACHE_TTL = 60_000;
let progressCache: {
  at: number; userId: string | number | null; limit: number;
  sessions: HistorySession[]; totals: any; badges: any[]; calendarDays: any[]; weights: any[];
} | null = null;

function formatImperialHeight(cm: number): string {
  if (!cm) return '—';
  const totalInches = Math.round(cm / 2.54);
  const ft = Math.floor(totalInches / 12);
  const inches = totalInches % 12;
  return `${ft} ft ${inches} in`;
}

export default function HistoryScreen() {
  const nav = useNavigation<Nav>();
  const lang = useAppStore((s) => s.lang);
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const isPro = !!user?.is_pro;
  const [historyLimit, setHistoryLimit] = useState(40);
  const canReuse = progressCache && progressCache.userId === (user?.id ?? null);
  const [sessions, setSessions] = useState<HistorySession[]>(() => (canReuse ? progressCache!.sessions : []));
  const [totals, setTotals] = useState(() => (canReuse ? progressCache!.totals : { sessions: 0, total_seconds: 0, total_calories: 0 }));
  const [badges, setBadges] = useState<any[]>(() => (canReuse ? progressCache!.badges : []));
  const [calendarDays, setCalendarDays] = useState<any[]>(() => (canReuse ? progressCache!.calendarDays : []));
  const [weights, setWeights] = useState<any[]>(() => (canReuse ? progressCache!.weights : []));
  const [refreshing, setRefreshing] = useState(false);
  const [metricModal, setMetricModal] = useState(false);
  const [weightInput, setWeightInput] = useState('');
  const [heightInput, setHeightInput] = useState('');
  const [speakingBmi, setSpeakingBmi] = useState(false);
  const [perfMonitor, setPerfMonitor] = useState<PerformanceSummary | null>(null);
  const [muscleBalance, setMuscleBalance] = useState<Array<{ label: MuscleBucket; count: number }>>([]);
  const [weeklyReport, setWeeklyReport] = useState<any>(null);
  const [applyingHabitSched, setApplyingHabitSched] = useState(false);
  const scrollRef = useRef<any>(null);
  const recordsRef = useRef<any>(null);

  useEffect(() => () => stopCoachSpeech(), []);

  const load = useCallback(async (force = false) => {
    fetchAiPerformanceMonitor().then((p) => setPerfMonitor(p)).catch(() => {});
    load7DayMuscleBalance().then((m) => setMuscleBalance(m)).catch(() => {});
    aiApi.weeklyReport().then((r) => setWeeklyReport(r.data)).catch(() => {});
    const uid = user?.id ?? null;
    if (!uid) { setRefreshing(false); return; }
    if (!force && progressCache && progressCache.userId === uid
      && progressCache.limit === historyLimit && Date.now() - progressCache.at < PROGRESS_CACHE_TTL) {
      setSessions(progressCache.sessions);
      setTotals(progressCache.totals);
      setBadges(progressCache.badges);
      setCalendarDays(progressCache.calendarDays);
      setWeights(progressCache.weights);
      setRefreshing(false);
      return;
    }
    try {
      const [h, d, a, cal, hl] = await Promise.all([
        historyApi.list({ limit: historyLimit }),
        usersApi.dashboard().catch(() => null),
        achievementsApi.mine().catch(() => null),
        historyApi.calendar().catch(() => ({ data: { days: [] } })),
        healthApi.list().catch(() => ({ data: { records: [] } })),
      ]);
      const nextSessions = h.data.items || [];
      const nextTotals = d?.data?.totals || { sessions: 0, total_seconds: 0, total_calories: 0 };
      const nextBadges = a?.data?.achievements || [];
      const nextCal = cal.data?.days || [];
      const recs = (hl.data?.records || []).filter((r: any) => r.weight_kg != null);
      setSessions(nextSessions);
      setTotals(nextTotals);
      setBadges(nextBadges);
      setCalendarDays(nextCal);
      setWeights(recs);
      progressCache = {
        at: Date.now(), userId: uid, limit: historyLimit,
        sessions: nextSessions, totals: nextTotals, badges: nextBadges, calendarDays: nextCal, weights: recs,
      };
      const latest = recs[recs.length - 1];
      setWeightInput(latest ? String(latest.weight_kg) : String(profile.weightKg || settings.weight_kg || ''));
      setHeightInput(String(profile.heightCm || settings.height_cm || ''));
    } catch { /* ignore */ }
    finally { setRefreshing(false); }
  }, [historyLimit, profile.heightCm, profile.weightKg, settings.height_cm, settings.weight_kg, user?.id]);

  useFocusEffect(useCallback(() => { load(false); }, [load]));

  // --- Calendar & Streaks ---
  const doneDates = new Set(calendarDays.filter((d: any) => Number(d.sessions) > 0).map((d: any) => String(d.activity_date).slice(0, 10)));
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  let streak = 0;
  let cursor = doneDates.has(isoDate(today)) ? new Date(today) : new Date(yesterday);
  while (doneDates.has(isoDate(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  const reportWeek = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(today.getDate() - (3 - i));
    return {
      key: i,
      name: DAY_NAMES[d.getDay()].charAt(0),
      date: d.getDate(),
      done: doneDates.has(isoDate(d)),
      isToday: i === 3,
    };
  });

  // --- Weight & BMI ---
  const isImperial = settings?.units === 'imperial';
  const toDisplayWeight = (kg: number) => (isImperial ? +(kg * 2.20462).toFixed(1) : +kg.toFixed(1));
  const weightUnit = isImperial ? 'lbs' : 'kg';

  const latestWeightKg = weights.length
    ? Number(weights[weights.length - 1].weight_kg)
    : Number(profile.weightKg || settings.weight_kg || 75);
  const allWeightsKg = weights.map((w: any) => Number(w.weight_kg)).filter((v: number) => Number.isFinite(v) && v > 0);
  if (!allWeightsKg.length && latestWeightKg > 0) allWeightsKg.push(latestWeightKg);
  const heaviestKg = allWeightsKg.length ? Math.max(...allWeightsKg) : latestWeightKg;
  const lightestKg = allWeightsKg.length ? Math.min(...allWeightsKg) : latestWeightKg;

  const heightCm = Number(profile.heightCm || settings.height_cm || 175);
  const bmi = latestWeightKg > 0 && heightCm > 0 ? latestWeightKg / ((heightCm / 100) ** 2) : 0;
  const bmiStatus = !bmi ? '—' : bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy weight' : bmi < 30 ? 'Overweight' : 'Obese';
  const bmiDotColor = !bmi ? '#71717A' : bmi < 18.5 ? '#FB7185' : bmi < 25 ? '#EF4444' : bmi < 30 ? '#F59E0B' : '#DC2626';

  const weightPoints = weights.slice(-7).map((w: any) => ({
    val: toDisplayWeight(Number(w.weight_kg)),
    day: String(new Date(w.record_date).getDate() || ''),
  }));
  if (!weightPoints.length && latestWeightKg > 0) {
    weightPoints.push({ val: toDisplayWeight(latestWeightKg), day: String(today.getDate()) });
  }

  const addWeight = async () => {
    const w = parseFloat(weightInput);
    if (!Number.isFinite(w) || w <= 0) return;
    const date = isoDate(new Date());
    try { await healthApi.sync([{ date, weightKg: w }], 'manual'); } catch { /* keep local value */ }
    const h = parseFloat(heightInput);
    if (Number.isFinite(h) && h > 0) await updateSettings({ height_cm: h } as any);
    await useAppStore.getState().updateProfile({
      weightKg: w,
      ...(Number.isFinite(h) && h > 0 ? { heightCm: h } : {}),
    }).catch(() => {});
    syncDailyAiCoach({ weightKg: w, heightCm: Number.isFinite(h) && h > 0 ? h : undefined }).catch(() => {});
    setWeights((prev) => [...prev.filter((r: any) => r.record_date !== date), { record_date: date, weight_kg: w }]
      .sort((a: any, b: any) => String(a.record_date).localeCompare(String(b.record_date))));
    setMetricModal(false);
  };

  const scrollToRecords = () => {
    setHistoryLimit(200);
    setTimeout(() => {
      recordsRef.current?.measureLayout(
        scrollRef.current,
        (_x: number, y: number) => scrollRef.current?.scrollTo({ y: Math.max(0, y - 16), animated: true }),
        () => {}
      );
    }, 80);
  };

  // --- SVG Chart Metrics ---
  const chartW = Math.max(260, SCREEN_WIDTH - 68);
  const chartH = 152;
  const padL = 38;
  const padR = 16;
  const padT = 26;
  const padB = 26;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const dispVals = weightPoints.map((p) => p.val);
  const rawMin = Math.min(...dispVals);
  const rawMax = Math.max(...dispVals);
  const yCenter = (rawMin + rawMax) / 2;
  const yHalfSpan = Math.max(0.9, (rawMax - rawMin) * 0.7);
  const yMin = +(yCenter - yHalfSpan).toFixed(1);
  const yMax = +(yCenter + yHalfSpan).toFixed(1);
  const yTicks = Array.from({ length: 7 }, (_, i) => +(yMax - ((yMax - yMin) * i) / 6).toFixed(1));
  const valToY = (v: number) => padT + ((yMax - v) / Math.max(0.1, yMax - yMin)) * plotH;

  const dayColumns = reportWeek.map((d) => String(d.date));
  const ptCoords = weightPoints.length === 1
    ? [{ x: padL + plotW / 2, y: valToY(weightPoints[0].val), val: weightPoints[0].val }]
    : weightPoints.map((p, i) => ({
        x: padL + (plotW * i) / Math.max(1, weightPoints.length - 1),
        y: valToY(p.val),
        val: p.val,
      }));
  const latestPt = ptCoords[ptCoords.length - 1];

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(true); }} tintColor="#EF4444" />}
      >
        <ScreenEnter>
          {/* 1. Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>REPORT</Text>
          </View>

          {/* 2. Top 3-Column Summary Card */}
          <View style={styles.summaryCard}>
            <View style={styles.summaryCol}>
              <View style={styles.summaryIconWrap}>
                <View style={styles.summaryBlob} />
                <Icon name="medal" size={22} color="#EF4444" />
              </View>
              <Text style={styles.summaryValue}>{totals.sessions}</Text>
              <Text style={styles.summaryLbl}>Workout</Text>
            </View>
            <View style={styles.summaryCol}>
              <View style={styles.summaryIconWrap}>
                <View style={styles.summaryBlob} />
                <Icon name="flame" size={22} color="#EF4444" />
              </View>
              <Text style={styles.summaryValue}>{Math.round(totals.total_calories)}</Text>
              <Text style={styles.summaryLbl}>Kcal</Text>
            </View>
            <View style={styles.summaryCol}>
              <View style={styles.summaryIconWrap}>
                <View style={styles.summaryBlob} />
                <Icon name="clock" size={22} color="#EF4444" />
              </View>
              <Text style={styles.summaryValue}>{Math.round(totals.total_seconds / 60)}</Text>
              <Text style={styles.summaryLbl}>Minute</Text>
            </View>
          </View>

          {/* 3. History Card */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>History</Text>
            <TouchableOpacity onPress={scrollToRecords}>
              <Text style={styles.sectionBlueLink}>All records</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.whiteCard}>
            <View style={styles.weekLettersRow}>
              {reportWeek.map((d) => (
                <Text key={`l-${d.key}`} style={styles.weekLetter}>{d.name}</Text>
              ))}
            </View>
            <View style={styles.weekNumbersRow}>
              {reportWeek.map((d) => (
                <View
                  key={`n-${d.key}`}
                  style={[
                    styles.weekNumCircle,
                    d.done && styles.weekNumDone,
                    d.isToday && !d.done && styles.weekNumToday,
                  ]}
                >
                  <Text
                    style={[
                      styles.weekNumText,
                      d.done && styles.weekNumTextDone,
                      d.isToday && !d.done && styles.weekNumTextToday,
                    ]}
                  >
                    {d.date}
                  </Text>
                </View>
              ))}
            </View>
            <View style={styles.cardDivider} />
            <Text style={styles.streakLbl}>Day Streak</Text>
            <View style={styles.streakValRow}>
              <Icon name="flame" size={18} color="#FF4B5C" />
              <Text style={styles.streakVal}>{streak}</Text>
            </View>
          </View>

          {/* 4. Weight Section & SVG Trend Line Chart */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>Weight</Text>
            <TouchableOpacity style={styles.bluePillBtn} onPress={() => setMetricModal(true)}>
              <Text style={styles.bluePillText}>Log</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.whiteCard}>
            <View style={styles.weightTopRow}>
              <View>
                <Text style={styles.mutedSmall}>Current</Text>
                <Text style={styles.weightBig}>{toDisplayWeight(latestWeightKg)} {weightUnit}</Text>
              </View>
              <View style={styles.weightRightCols}>
                <View style={styles.weightStatPair}>
                  <Text style={styles.mutedSmall}>Heaviest</Text>
                  <Text style={styles.weightStatVal}>{toDisplayWeight(heaviestKg)}</Text>
                </View>
                <View style={styles.weightStatPair}>
                  <Text style={styles.mutedSmall}>Lightest</Text>
                  <Text style={styles.weightStatVal}>{toDisplayWeight(lightestKg)}</Text>
                </View>
              </View>
            </View>

            <View style={{ marginTop: 12, alignItems: 'center' }}>
              <Svg width={chartW} height={chartH}>
                {yTicks.map((tickVal, idx) => {
                  const y = padT + (plotH * idx) / 6;
                  return (
                    <React.Fragment key={idx}>
                      <Line
                        x1={padL}
                        y1={y}
                        x2={chartW - padR}
                        y2={y}
                        stroke="#23232C"
                        strokeWidth={1}
                        strokeDasharray="3,3"
                      />
                      <SvgText x={0} y={y + 3} fontSize={10} fill="#9CA3AF" fontWeight="600">
                        {tickVal}
                      </SvgText>
                    </React.Fragment>
                  );
                })}

                {ptCoords.length > 1 && (
                  <Polyline
                    points={ptCoords.map((p) => `${p.x},${p.y}`).join(' ')}
                    fill="none"
                    stroke="#EF4444"
                    strokeWidth={2.5}
                  />
                )}

                {ptCoords.map((pt, i) => (
                  <React.Fragment key={i}>
                    <Circle cx={pt.x} cy={pt.y} r={6} fill="#121216" stroke="#EF4444" strokeWidth={2.5} />
                    <Circle cx={pt.x} cy={pt.y} r={2} fill="#EF4444" />
                  </React.Fragment>
                ))}

                {latestPt && (() => {
                  const bw = 54;
                  const bh = 22;
                  const bx = Math.min(chartW - bw - 4, Math.max(padL, latestPt.x - bw / 2));
                  const by = Math.max(2, latestPt.y - 34);
                  return (
                    <React.Fragment>
                      <Rect x={bx} y={by} width={bw} height={bh} rx={8} fill="#52141A" />
                      <Path
                        d={`M ${latestPt.x - 4} ${by + bh - 1} L ${latestPt.x + 4} ${by + bh - 1} L ${latestPt.x} ${by + bh + 4} Z`}
                        fill="#52141A"
                      />
                      <SvgText
                        x={bx + bw / 2}
                        y={by + 15}
                        fontSize={11}
                        fontWeight="800"
                        fill="#FFFFFF"
                        textAnchor="middle"
                      >
                        {latestPt.val.toFixed(1)}
                      </SvgText>
                    </React.Fragment>
                  );
                })()}

                {dayColumns.map((lbl, i) => {
                  const x = padL + (plotW * i) / 6;
                  return (
                    <SvgText
                      key={i}
                      x={x}
                      y={chartH - 4}
                      fontSize={11}
                      fill="#6B7280"
                      fontWeight="600"
                      textAnchor="middle"
                    >
                      {lbl}
                    </SvgText>
                  );
                })}
              </Svg>
            </View>
          </View>

          {/* 5. BMI Section */}
          <View style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>BMI</Text>
            <TouchableOpacity style={styles.bluePillBtn} onPress={() => setMetricModal(true)}>
              <Text style={styles.bluePillText}>Edit</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.whiteCard}>
            <View style={styles.bmiTopRow}>
              <Text style={styles.bmiNum}>{bmi ? bmi.toFixed(1) : '--'}</Text>
              <View style={styles.bmiStatusWrap}>
                <View style={[styles.bmiStatusDot, { backgroundColor: bmiDotColor }]} />
                <Text style={styles.bmiStatusText}>{bmiStatus}</Text>
              </View>
            </View>

            <BmiGauge value={bmi} />

            <View style={[styles.cardDivider, { marginTop: 14, marginBottom: 14 }]} />

            <TouchableOpacity style={styles.heightRow} onPress={() => setMetricModal(true)}>
              <Text style={styles.mutedSmall}>Height</Text>
              <View style={styles.heightRight}>
                <Text style={styles.heightVal}>
                  {isImperial ? formatImperialHeight(heightCm) : `${Math.round(heightCm)} cm`}
                </Text>
                <Icon name="pencil" size={14} color="#9CA3AF" />
              </View>
            </TouchableOpacity>

            {/* Compact Personal BMI Coach & Voice Shortcut inside BMI card */}
            {(() => {
              const bp = computeBmiProfile(latestWeightKg, heightCm);
              const voiceText = buildVoiceCoachScript({
                bmiProfile: bp,
                painAreas: profile.concerns,
                lang,
              });
              const toggleBmiVoice = () => {
                if (speakingBmi) { stopCoachSpeech(); setSpeakingBmi(false); }
                else {
                  setSpeakingBmi(true);
                  speakCoachText(voiceText, lang, settings?.voice_rate, () => setSpeakingBmi(false));
                }
              };
              return (
                <View style={styles.bmiCoachBtns}>
                  <TouchableOpacity
                    style={styles.bmiPlanBtn}
                    onPress={() => {
                      stopCoachSpeech();
                      setSpeakingBmi(false);
                      if (isPro) nav.navigate('AiPlan', { initialMode: 'bmi' });
                      else nav.navigate('Pro');
                    }}
                  >
                    <Icon name={isPro ? 'star' : 'lock'} size={14} color="#FFFFFF" />
                    <Text style={styles.bmiPlanBtnText}>{isPro ? 'BMI Coach Plan' : 'BMI Coach · PRO'}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.bmiVoiceBtn, speakingBmi && styles.bmiVoiceBtnOn]}
                    onPress={() => isPro ? toggleBmiVoice() : nav.navigate('Pro')}
                  >
                    <Icon name={isPro ? 'volume' : 'lock'} size={14} color={speakingBmi ? '#FFFFFF' : '#EF4444'} />
                    <Text style={[styles.bmiVoiceBtnText, speakingBmi && { color: '#FFFFFF' }]}>
                      {!isPro ? 'Voice · PRO' : speakingBmi ? 'Stop Voice' : 'Voice Advice'}
                    </Text>
                  </TouchableOpacity>
                </View>
              );
            })()}
          </View>

          {/* 6. 7-Day Habit & Optimal Voice Schedule Card */}
          {!!weeklyReport && (
            <>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeading}>7-Day Habit &amp; Schedule</Text>
                <View style={styles.habitCountPill}>
                  <Text style={styles.habitCountText}>{weeklyReport.activeDays || 0}d · {weeklyReport.workouts7d || 0} done</Text>
                </View>
              </View>
              <View style={styles.whiteCard}>
                <Text style={styles.habitPatternHeading}>{weeklyReport.habitPattern || 'Usage Window Pattern'}</Text>
                <View style={styles.habitWindows}>
                  {[
                    { key: 'morning', label: 'Morning', icon: 'star' },
                    { key: 'afternoon', label: 'Afternoon', icon: 'clock' },
                    { key: 'evening', label: 'Evening', icon: 'flame' },
                  ].map((slot) => {
                    const info = weeklyReport.windows?.[slot.key] || { opens: 0, workouts: 0, sharePct: 0, avgTime: '--:--' };
                    const pct = Math.min(100, Math.max(info.sharePct > 0 ? 10 : 0, Number(info.sharePct || 0)));
                    return (
                      <View key={slot.key} style={styles.habitRow}>
                        <View style={styles.habitLblWrap}>
                          <Icon name={slot.icon as any} size={13} color="#EF4444" />
                          <Text style={styles.habitLbl}>{slot.label}</Text>
                        </View>
                        <View style={styles.habitTrack}>
                          {pct > 0 && <View style={[styles.habitFill, { width: `${pct}%` }]} />}
                        </View>
                        <Text style={styles.habitMeta}>{info.opens} open · {info.avgTime}</Text>
                      </View>
                    );
                  })}
                </View>
                {false && !!weeklyReport.reportTe && (
                  <View style={styles.habitTeBox}>
                    <View style={styles.habitTeHead}>
                      <Text style={styles.habitTeLabel}>తెలుగు అలవాటు నివేదిక</Text>
                      <TouchableOpacity
                        style={styles.habitSpeakBtn}
                        onPress={() => isPro ? speakCoachText(weeklyReport.reportTe, 'te', settings?.voice_rate) : nav.navigate('Pro')}
                      >
                        <Icon name={isPro ? 'volume' : 'lock'} size={11} color="#FFFFFF" />
                        <Text style={styles.habitSpeakText}>{isPro ? 'Speak' : 'PRO'}</Text>
                      </TouchableOpacity>
                    </View>
                    <Text style={styles.habitTeBody}>{weeklyReport.reportTe}</Text>
                  </View>
                )}
                {!!weeklyReport.suggestedSchedule && (
                  <TouchableOpacity
                    style={[styles.bmiPlanBtn, { marginTop: 10 }]}
                    disabled={applyingHabitSched}
                    onPress={async () => {
                      if (!isPro) { nav.navigate('Pro'); return; }
                      const sug = weeklyReport.suggestedSchedule;
                      if (!sug) return;
                      setApplyingHabitSched(true);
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
                        const activeLang = lang === 'te' ? 'te' : (lang || 'en');
                        const voiceMsg = activeLang === 'te' ? weeklyReport.reportTe : weeklyReport.reportEn;
                        await updateSettings({
                          morning_time: nextSched.morningTime,
                          afternoon_enabled: nextSched.afternoonEnabled ? 1 : 0,
                          afternoon_time: nextSched.afternoonTime,
                          evening_time: nextSched.eveningTime,
                          preferred_voice_lang: activeLang,
                        } as any);
                        await syncDailyAiCoach({ scheduleOverride: nextSched, syncServerSlots: true });
                        if (settings?.voice_enabled !== false && voiceMsg) {
                          speakCoachText(voiceMsg, activeLang, settings?.voice_rate);
                        }
                        Alert.alert(
                          'Voice Reminders Updated',
                          `${activeLang === 'te' ? 'Telugu' : 'Smart'} voice reminders synced (${nextSched.morningTime}${nextSched.afternoonEnabled ? `, ${nextSched.afternoonTime}` : ''}, ${nextSched.eveningTime}).`
                        );
                      } finally {
                        setApplyingHabitSched(false);
                      }
                    }}
                  >
                    <Icon name={isPro ? 'bell' : 'lock'} size={14} color="#FFFFFF" />
                    <Text style={styles.bmiPlanBtnText}>
                      {!isPro
                        ? 'Unlock Smart Voice Times · V_BUILD_PRO'
                        : applyingHabitSched
                        ? 'Saving...'
                        : `Apply Smart Times (${weeklyReport.suggestedSchedule.morningTime}${weeklyReport.suggestedSchedule.afternoonEnabled ? ` / ${weeklyReport.suggestedSchedule.afternoonTime}` : ''} / ${weeklyReport.suggestedSchedule.eveningTime})`}
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            </>
          )}

          {/* 7. AI Day-by-Day Monitor */}
          {!!perfMonitor && (
            <>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeading}>Day {perfMonitor.dayNumber} Progress</Text>
                <Text style={styles.sectionBlueLink}>Score {perfMonitor.score}/100</Text>
              </View>
              <View style={styles.whiteCard}>
                <Text style={styles.mutedSmall}>{perfMonitor.reason}</Text>
                <View style={styles.aiBarsRow}>
                  {perfMonitor.dailyLog.map((d, idx) => {
                    const active = Number(d.sessions || 0) > 0;
                    const h = active ? Math.min(40, Math.max(16, Math.round(Number(d.minutes || 10) * 1.4))) : 7;
                    return (
                      <View key={d.date} style={styles.aiBarCol}>
                        <View style={[styles.aiBar, { height: h }, active && { backgroundColor: '#991B1B' }, idx === perfMonitor.dailyLog.length - 1 && active && { backgroundColor: '#EF4444' }]} />
                        <Text style={styles.aiBarLabel}>{d.label}</Text>
                      </View>
                    );
                  })}
                </View>
                {muscleBalance.length > 0 && (() => {
                  const maxM = Math.max(1, ...muscleBalance.map((m) => m.count));
                  return (
                    <View style={styles.muscleWrap}>
                      {muscleBalance.map((m) => {
                        const pct = m.count > 0 ? Math.max(12, Math.round((m.count / maxM) * 100)) : 0;
                        return (
                          <View key={m.label} style={styles.muscleRow}>
                            <Text style={styles.muscleLbl}>{m.label}</Text>
                            <View style={styles.habitTrack}>
                              {pct > 0 && <View style={[styles.habitFill, { width: `${pct}%` }]} />}
                            </View>
                            <Text style={styles.muscleCount}>{m.count}</Text>
                          </View>
                        );
                      })}
                    </View>
                  );
                })()}
              </View>
            </>
          )}

          {/* 8. Achievements */}
          {!!badges.length && (
            <>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionHeading}>Achievements</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.badgeList}>
                {badges.map((b: any) => (
                  <View key={b.id} style={styles.badgeCard}>
                    <Icon name="award" size={18} color={b.unlocked_at ? '#EF4444' : '#71717A'} />
                    <Text style={styles.badgeTitle} numberOfLines={2}>{b.title}</Text>
                    <Text style={styles.badgeSub}>{b.unlocked_at ? 'Unlocked' : `${b.progress || 0}/${b.threshold}`}</Text>
                  </View>
                ))}
              </ScrollView>
            </>
          )}

          {/* 9. Recent Records List */}
          <View ref={recordsRef} style={styles.sectionHeaderRow}>
            <Text style={styles.sectionHeading}>{label(lang, 'recentWorkouts')}</Text>
            <Text style={styles.mutedSmall}>{sessions.length} total</Text>
          </View>
          <View style={styles.recordsBox}>
            {sessions.map((s) => (
              <TouchableOpacity
                key={s.id}
                style={styles.recordRow}
                onPress={() => {
                  if (s.plan_id) nav.navigate('WorkoutDetail', { planId: s.plan_id });
                  else nav.navigate('Workouts');
                }}
              >
                <View style={styles.recordArt}><ExerciseArt actionId={15} size={42} glyph="◆" /></View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.recordTitle} numberOfLines={1}>{s.title}</Text>
                  <Text style={styles.mutedSmall}>
                    {new Date(s.started_at).toLocaleDateString()} · {Math.round(s.duration_sec / 60)} min · {Math.round(Number(s.total_calories))} kcal · {s.status === 'completed' ? 'Done' : 'Stopped early (0 pts)'}
                  </Text>
                </View>
                <Icon name="chevron" size={15} color="#9CA3AF" />
              </TouchableOpacity>
            ))}
            {!sessions.length && (
              <View style={styles.emptyRecords}>
                <Text style={styles.mutedSmall}>No completed workouts recorded yet.</Text>
              </View>
            )}
          </View>

          <View style={{ height: 32 }} />
        </ScreenEnter>
      </ScrollView>

      <Modal visible={metricModal} transparent animationType="slide" onRequestClose={() => setMetricModal(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Log Weight &amp; Height</Text>
            <Text style={styles.modalLabel}>Weight (kg)</Text>
            <TextInput style={styles.modalInput} keyboardType="numeric" value={weightInput}
              onChangeText={setWeightInput} placeholder="e.g. 74.8" />
            <Text style={styles.modalLabel}>Height (cm)</Text>
            <TextInput style={styles.modalInput} keyboardType="numeric" value={heightInput}
              onChangeText={setHeightInput} placeholder="e.g. 175" />
            <TouchableOpacity style={styles.modalSave} onPress={addWeight}>
              <Text style={styles.modalSaveText}>Save</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCancel} onPress={() => setMetricModal(false)}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  scroll: { paddingBottom: 32 },

  header: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14 },
  headerTitle: { fontSize: 22, fontWeight: '900', color: '#EF4444', letterSpacing: -0.3 },

  summaryCard: {
    marginHorizontal: 18, backgroundColor: '#121216', borderRadius: 18,
    paddingVertical: 18, paddingHorizontal: 10, flexDirection: 'row',
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  summaryCol: { flex: 1, alignItems: 'center', gap: 5 },
  summaryIconWrap: { width: 34, height: 30, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  summaryBlob: {
    position: 'absolute', right: 3, bottom: 2, width: 15, height: 15, borderRadius: 8, backgroundColor: '#52141A',
  },
  summaryValue: { fontSize: 24, fontWeight: '900', color: '#FFFFFF' },
  summaryLbl: { fontSize: 12, color: '#A1A1AA', fontWeight: '600' },

  sectionHeaderRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, marginTop: 22, marginBottom: 10,
  },
  sectionHeading: { fontSize: 19, fontWeight: '900', color: '#EF4444' },
  sectionBlueLink: { fontSize: 13, fontWeight: '700', color: '#EF4444' },
  bluePillBtn: {
    backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 20, paddingVertical: 7,
  },
  bluePillText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },

  whiteCard: {
    marginHorizontal: 18, backgroundColor: '#121216', borderRadius: 18, padding: 18,
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },

  weekLettersRow: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  weekLetter: { width: 34, textAlign: 'center', fontSize: 12, fontWeight: '600', color: '#A1A1AA' },
  weekNumbersRow: { flexDirection: 'row', justifyContent: 'space-between' },
  weekNumCircle: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  weekNumToday: { borderWidth: 1.5, borderColor: '#EF4444', backgroundColor: '#260B0E' },
  weekNumDone: { backgroundColor: '#E50914' },
  weekNumText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  weekNumTextToday: { color: '#EF4444', fontWeight: '900' },
  weekNumTextDone: { color: '#FFFFFF', fontWeight: '900' },
  cardDivider: { height: 1, backgroundColor: '#23232C', marginVertical: 16 },
  streakLbl: { fontSize: 13, color: '#A1A1AA', fontWeight: '600', marginBottom: 6 },
  streakValRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  streakVal: { fontSize: 17, fontWeight: '900', color: '#FFFFFF' },

  weightTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' },
  mutedSmall: { fontSize: 12, color: '#A1A1AA', fontWeight: '600' },
  weightBig: { fontSize: 26, fontWeight: '900', color: '#FFFFFF', marginTop: 4 },
  weightRightCols: { gap: 4, minWidth: 112 },
  weightStatPair: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 14 },
  weightStatVal: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },

  bmiTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  bmiNum: { fontSize: 28, fontWeight: '900', color: '#FFFFFF' },
  bmiStatusWrap: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  bmiStatusDot: { width: 12, height: 12, borderRadius: 6 },
  bmiStatusText: { fontSize: 15, fontWeight: '600', color: '#E4E4E7' },
  heightRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heightRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heightVal: { fontSize: 16, fontWeight: '800', color: '#FFFFFF' },

  bmiCoachBtns: { flexDirection: 'row', gap: 8, marginTop: 14 },
  bmiPlanBtn: {
    flex: 1.2, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    height: 38, borderRadius: 999, backgroundColor: '#E50914',
  },
  bmiPlanBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '800' },
  bmiVoiceBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6,
    height: 38, borderRadius: 999, backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A',
  },
  bmiVoiceBtnOn: { backgroundColor: '#E50914', borderColor: '#EF4444' },
  bmiVoiceBtnText: { color: '#EF4444', fontSize: 12, fontWeight: '800' },

  habitCountPill: { backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  habitCountText: { fontSize: 11, fontWeight: '800', color: '#EF4444' },
  habitPatternHeading: { fontSize: 15, fontWeight: '800', color: '#FFFFFF', marginBottom: 10 },
  habitWindows: { gap: 8 },
  habitRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  habitLblWrap: { width: 76, flexDirection: 'row', alignItems: 'center', gap: 5 },
  habitLbl: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },
  habitTrack: { flex: 1, height: 7, borderRadius: 4, backgroundColor: '#1E1E26', overflow: 'hidden' },
  habitFill: { height: 7, borderRadius: 4, backgroundColor: '#EF4444' },
  habitMeta: { width: 92, textAlign: 'right', fontSize: 11, fontWeight: '700', color: '#A1A1AA' },
  habitTeBox: {
    marginTop: 12, padding: 11, borderRadius: 12, backgroundColor: '#180B0D',
    borderWidth: 1, borderColor: '#52141A', gap: 6,
  },
  habitTeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  habitTeLabel: { fontSize: 11, fontWeight: '900', color: '#EF4444' },
  habitSpeakBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4,
  },
  habitSpeakText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  habitTeBody: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: '#FFFFFF' },

  aiBarsRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', height: 54, marginTop: 12, gap: 6 },
  aiBarCol: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  aiBar: { width: '65%', borderRadius: 4, backgroundColor: '#23232C' },
  aiBarLabel: { fontSize: 10, color: '#A1A1AA', marginTop: 4 },
  muscleWrap: { marginTop: 12, paddingTop: 10, borderTopWidth: 1, borderTopColor: '#23232C', gap: 6 },
  muscleRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  muscleLbl: { width: 64, fontSize: 11, fontWeight: '700', color: '#A1A1AA' },
  muscleCount: { width: 22, textAlign: 'right', fontSize: 11, fontWeight: '800', color: '#FFFFFF' },

  badgeList: { paddingHorizontal: 18, gap: 10 },
  badgeCard: {
    width: 118, backgroundColor: '#121216', borderRadius: 16, padding: 12, alignItems: 'center', gap: 5,
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 1,
  },
  badgeTitle: { fontSize: 11, fontWeight: '800', color: '#FFFFFF', textAlign: 'center' },
  badgeSub: { fontSize: 10, color: '#A1A1AA' },

  recordsBox: {
    marginHorizontal: 18, backgroundColor: '#121216', borderRadius: 18, overflow: 'hidden',
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  recordRow: {
    flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14,
    borderBottomWidth: 1, borderBottomColor: '#1C1C24',
  },
  recordArt: { width: 42, height: 42, borderRadius: 10, backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', alignItems: 'center', justifyContent: 'center' },
  recordTitle: { fontSize: 14, fontWeight: '800', color: '#FFFFFF' },
  emptyRecords: { padding: 24, alignItems: 'center' },

  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', justifyContent: 'flex-end' },
  modalCard: { backgroundColor: colors.surface, borderTopLeftRadius: 22, borderTopRightRadius: 22, borderTopWidth: 1, borderColor: colors.border, padding: spacing.lg, paddingBottom: spacing.xl },
  modalTitle: { ...typography.h3, color: colors.primaryLight, marginBottom: 16 },
  modalLabel: { ...typography.tiny, color: colors.textSecondary, fontWeight: '800', marginBottom: 6, marginTop: 10 },
  modalInput: {
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: 14, paddingVertical: 0, height: 48, ...typography.body, color: colors.text,
    includeFontPadding: false, textAlignVertical: 'center',
  },
  modalSave: { backgroundColor: '#E50914', borderRadius: radius.pill, paddingVertical: 13, alignItems: 'center', marginTop: 20 },
  modalSaveText: { ...typography.bodyBold, color: colors.white },
  modalCancel: { alignItems: 'center', paddingVertical: 12 },
  modalCancelText: { ...typography.caption, color: colors.textMuted },
});
