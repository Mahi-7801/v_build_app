import React, { useMemo, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text } from '../components/LocalizedText';
import { Icon, type IconName } from '../components/Icon';
import { colors } from '../theme/colors';
import { radius, spacing } from '../theme/theme';
import { aiApi, apiMessage } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { resetTo } from '../navigation/navigationRef';

type IntakeQuestion = {
  id: string;
  category: string;
  question: string;
  whyAsked?: string;
  options: Array<{ value: string; label: string; tag?: string }>;
};

const GOAL_OPTIONS: Array<{ value: string; title: string; sub: string; icon: IconName }> = [
  { value: 'build_muscle', title: 'Build Muscle & Gym Physique', sub: 'Strength, chest, arms, hypertrophy & mass gain', icon: 'dumbbell' },
  { value: 'lose_weight', title: 'Lose Weight & Fat Burn', sub: 'Calorie burn, core trimming & low-impact cardio', icon: 'flame' },
  { value: 'keep_fit', title: 'Keep Fit & Mobility', sub: 'Stamina, posture, joint health & daily energy', icon: 'heartPulse' },
];

const FOCUS_OPTIONS = ['Chest', 'Arm', 'Abs', 'Leg', 'Shoulder & Back', 'Full Body'];
const LEVEL_OPTIONS = [
  { value: 'beginner', label: 'Beginner', sub: 'New or restarting' },
  { value: 'intermediate', label: 'Intermediate', sub: 'Train regularly' },
  { value: 'advanced', label: 'Advanced', sub: 'High strength' },
];
const PAIN_OPTIONS = ['No Pain', 'Knee', 'Lower Back', 'Shoulder', 'Wrist', 'Ankle', 'Hip', 'Neck'];
const HEALTH_OPTIONS = [
  'Healthy / No conditions',
  'High BP',
  'Low BP',
  'Diabetes',
  'Asthma / Breathing',
  'Heart Sensitivity',
  'Fatigue / Low Stamina',
];
const DIET_OPTIONS = [
  { value: 'high_protein', label: 'High Protein' },
  { value: 'balanced', label: 'Balanced Home Diet' },
  { value: 'veg_protein', label: 'Veg Protein' },
  { value: 'calorie_deficit', label: 'Light / Fat Loss' },
];
const BREAKFAST_TIMES = ['07:00', '08:00', '09:00', '10:00'];
const LUNCH_TIMES = ['12:30', '13:30', '14:30'];
const DINNER_TIMES = ['19:30', '20:30', '21:30', '22:30'];
const WAKE_TIMES = ['05:30', '06:30', '07:30', '08:30'];
const BED_TIMES = ['21:30', '22:30', '23:00', '23:30', '00:30'];
const TRAIN_SLOTS = [
  { value: 'morning', label: 'Morning' },
  { value: 'afternoon', label: 'Afternoon' },
  { value: 'evening', label: 'Evening' },
  { value: 'flexible', label: 'Flexible' },
];

export default function OnboardingScreen() {
  const { user, lang, completeAiIntake, signOut } = useAppStore();
  const displayName = (user?.display_name || 'Member').trim().split(/\s+/)[0];

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [gender, setGender] = useState<'male' | 'female' | 'other'>('male');
  const [age, setAge] = useState('24');
  const [goal, setGoal] = useState<'build_muscle' | 'lose_weight' | 'keep_fit'>('build_muscle');
  const [focusAreas, setFocusAreas] = useState<string[]>(['Chest', 'Arm']);
  const [pushupLevel, setPushupLevel] = useState<'beginner' | 'intermediate' | 'advanced'>('intermediate');
  const [weightKg, setWeightKg] = useState('68');
  const [heightCm, setHeightCm] = useState('173');

  const [concerns, setConcerns] = useState<string[]>(['No Pain']);
  const [healthConditions, setHealthConditions] = useState<string[]>(['Healthy / No conditions']);

  const [dietType, setDietType] = useState('high_protein');
  const [breakfastTime, setBreakfastTime] = useState('08:00');
  const [lunchTime, setLunchTime] = useState('13:30');
  const [dinnerTime, setDinnerTime] = useState('20:30');
  const [mealsPerDay, setMealsPerDay] = useState('4');
  const [wakeTime, setWakeTime] = useState('06:30');
  const [bedtimeTime, setBedtimeTime] = useState('23:00');
  const [preferredWorkoutSlot, setPreferredWorkoutSlot] = useState('morning');

  // Step 4: Live Groq AI Questions
  const [qLoading, setQLoading] = useState(false);
  const [qError, setQError] = useState<string | null>(null);
  const [groqMeta, setGroqMeta] = useState<{
    source: string;
    internetOk: boolean;
    greeting: string;
    groqStatus?: string;
  } | null>(null);
  const [questions, setQuestions] = useState<IntakeQuestion[]>([]);
  const [qaAnswers, setQaAnswers] = useState<Record<string, { value: string; label: string }>>({});
  const [savingAll, setSavingAll] = useState(false);

  const bmiValue = useMemo(() => {
    const w = Number(weightKg);
    const h = Number(heightCm);
    if (!w || !h || h < 90) return null;
    const m = h / 100;
    return Math.round((w / (m * m)) * 10) / 10;
  }, [weightKg, heightCm]);

  const toggleMulti = (
    list: string[],
    setList: (v: string[]) => void,
    item: string,
    noneLabel?: string,
  ) => {
    if (noneLabel && item === noneLabel) {
      setList([noneLabel]);
      return;
    }
    const clean = noneLabel ? list.filter((x) => x !== noneLabel) : [...list];
    const next = clean.includes(item) ? clean.filter((x) => x !== item) : [...clean, item];
    if (!next.length && noneLabel) setList([noneLabel]);
    else if (next.length) setList(next);
  };

  const buildPayloadBase = () => {
    const cleanConcerns = concerns.filter((c) => c !== 'No Pain');
    const cleanHealth = healthConditions.length ? healthConditions : ['Healthy / No conditions'];
    return {
      gender,
      age: Number(age) || 24,
      goal,
      focusAreas: focusAreas.length ? focusAreas : ['Full Body'],
      pushupLevel,
      weightKg: Number(weightKg) || 68,
      heightCm: Number(heightCm) || 170,
      concerns: cleanConcerns,
      healthConditions: cleanHealth,
      dietType,
      eatingSchedule: {
        breakfastTime: breakfastTime.trim() || '08:00',
        lunchTime: lunchTime.trim() || '13:30',
        dinnerTime: dinnerTime.trim() || '20:30',
        mealsPerDay,
      },
      wakeTime: wakeTime.trim() || '06:30',
      bedtimeTime: bedtimeTime.trim() || '23:00',
      preferredWorkoutSlot,
      lang: lang === 'te' ? 'te' : (lang || 'en'),
    };
  };

  const loadGroqQuestions = async () => {
    setStep(4);
    setQLoading(true);
    setQError(null);
    try {
      const { data } = await aiApi.intakeQuestions(buildPayloadBase());
      const qs = Array.isArray(data?.questions) ? data.questions : [];
      if (!qs.length) {
        setQError('Could not load AI questions right now. Check your internet connection and retry.');
      } else {
        setQuestions(qs);
        setGroqMeta({
          source: String(data?.source || 'groq'),
          internetOk: data?.internetOk !== false,
          greeting: String(data?.greeting || `Hi ${displayName}! Answer these quick coach questions.`),
          groqStatus: data?.groqStatus,
        });
        setQaAnswers({});
      }
    } catch (e: any) {
      setQError(`Internet connection issue (${apiMessage(e)}). Turn on mobile data or Wi-Fi and tap Retry.`);
    } finally {
      setQLoading(false);
    }
  };

  const allAnswered = questions.length > 0 && questions.every((q) => !!qaAnswers[q.id]?.value);

  const handleFinishIntake = async () => {
    if (!allAnswered) {
      Alert.alert('Answer all questions', 'Please pick one answer for each AI question so we can filter your workouts.');
      return;
    }
    setSavingAll(true);
    try {
      const qaPairs = questions.map((q) => ({
        id: q.id,
        category: q.category,
        question: q.question,
        selectedValue: qaAnswers[q.id]?.value,
        selectedLabel: qaAnswers[q.id]?.label,
      }));
      await completeAiIntake({
        ...buildPayloadBase(),
        qaPairs,
      });
      resetTo('Main');
    } catch (e: any) {
      Alert.alert('Could not save profile', apiMessage(e));
    } finally {
      setSavingAll(false);
    }
  };

  const handleSwitchAccount = async () => {
    await signOut();
    resetTo('Auth');
  };

  return (
    <SafeAreaView style={styles.root}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {/* Top Progress Header */}
        <View style={styles.topBar}>
          <View style={{ flex: 1 }}>
            <Text style={styles.kicker}>STEP {step} OF 4 · AI INTAKE FOR {displayName.toUpperCase()}</Text>
            <View style={styles.progressTrack}>
              <View style={[styles.progressFill, { width: `${step * 25}%` }]} />
            </View>
          </View>
          <TouchableOpacity onPress={handleSwitchAccount} style={styles.switchBtn}>
            <Text style={styles.switchBtnText}>Switch Account</Text>
          </TouchableOpacity>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {step === 1 && (
            <View>
              <Text style={styles.heading}>Tell AI about your body & goal</Text>
              <Text style={styles.sub}>
                Every workout across Home, Discover & Reminders will be filtered strictly for {displayName}.
              </Text>

              <Text style={styles.label}>GENDER</Text>
              <View style={styles.row3}>
                {(['male', 'female', 'other'] as const).map((g) => (
                  <TouchableOpacity
                    key={g}
                    style={[styles.chipBtn, gender === g && styles.chipBtnOn]}
                    onPress={() => setGender(g)}
                  >
                    <Text style={[styles.chipText, gender === g && styles.chipTextOn]}>
                      {g === 'male' ? 'Male' : g === 'female' ? 'Female' : 'Other'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>MAIN GOAL</Text>
              {GOAL_OPTIONS.map((g) => {
                const active = goal === g.value;
                return (
                  <TouchableOpacity
                    key={g.value}
                    style={[styles.goalCard, active && styles.goalCardOn]}
                    onPress={() => {
                      setGoal(g.value as any);
                      if (g.value === 'build_muscle') setFocusAreas(['Chest', 'Arm', 'Abs']);
                      else if (g.value === 'lose_weight') setFocusAreas(['Full Body', 'Abs']);
                      else setFocusAreas(['Full Body', 'Leg']);
                    }}
                  >
                    <View style={[styles.goalIcon, active && styles.goalIconOn]}>
                      <Icon name={g.icon} size={20} color={active ? '#FFFFFF' : colors.primary} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.goalTitle}>{g.title}</Text>
                      <Text style={styles.goalSub}>{g.sub}</Text>
                    </View>
                    {active && <Icon name="check" size={18} color={colors.primary} />}
                  </TouchableOpacity>
                );
              })}

              <Text style={styles.label}>FOCUS MUSCLE AREAS</Text>
              <View style={styles.wrapChips}>
                {FOCUS_OPTIONS.map((f) => {
                  const active = focusAreas.includes(f);
                  return (
                    <TouchableOpacity
                      key={f}
                      style={[styles.pillChip, active && styles.pillChipOn]}
                      onPress={() => toggleMulti(focusAreas, setFocusAreas, f)}
                    >
                      <Text style={[styles.pillChipText, active && styles.pillChipTextOn]}>{f}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>CURRENT TRAINING LEVEL</Text>
              <View style={styles.row3}>
                {LEVEL_OPTIONS.map((lv) => (
                  <TouchableOpacity
                    key={lv.value}
                    style={[styles.levelCard, pushupLevel === lv.value && styles.chipBtnOn]}
                    onPress={() => setPushupLevel(lv.value as any)}
                  >
                    <Text style={[styles.chipText, pushupLevel === lv.value && styles.chipTextOn]}>{lv.label}</Text>
                    <Text style={styles.tinySub}>{lv.sub}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>BODY STATS {bmiValue ? `· BMI ${bmiValue}` : ''}</Text>
              <View style={styles.metricsRow}>
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>Weight (kg)</Text>
                  <TextInput
                    style={styles.metricInput}
                    value={weightKg}
                    onChangeText={setWeightKg}
                    keyboardType="numeric"
                    placeholder="68"
                    placeholderTextColor={colors.textMuted}
                  />
                </View>
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>Height (cm)</Text>
                  <TextInput
                    style={styles.metricInput}
                    value={heightCm}
                    onChangeText={setHeightCm}
                    keyboardType="numeric"
                    placeholder="173"
                    placeholderTextColor={colors.textMuted}
                  />
                </View>
                <View style={styles.metricBox}>
                  <Text style={styles.metricLabel}>Age</Text>
                  <TextInput
                    style={styles.metricInput}
                    value={age}
                    onChangeText={setAge}
                    keyboardType="numeric"
                    placeholder="24"
                    placeholderTextColor={colors.textMuted}
                  />
                </View>
              </View>
            </View>
          )}

          {step === 2 && (
            <View>
              <Text style={styles.heading}>Health conditions & joint safety</Text>
              <Text style={styles.sub}>
                We automatically block unsafe movements and keep only safe exercises matched to your body.
              </Text>

              <Text style={styles.label}>ANY JOINT PAIN OR INJURY?</Text>
              <View style={styles.wrapChips}>
                {PAIN_OPTIONS.map((p) => {
                  const active = concerns.includes(p);
                  return (
                    <TouchableOpacity
                      key={p}
                      style={[styles.pillChip, active && styles.pillChipOn]}
                      onPress={() => toggleMulti(concerns, setConcerns, p, 'No Pain')}
                    >
                      <Text style={[styles.pillChipText, active && styles.pillChipTextOn]}>{p}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <Text style={styles.label}>HEALTH CONDITIONS OR ENERGY NOTES</Text>
              <View style={styles.wrapChips}>
                {HEALTH_OPTIONS.map((hc) => {
                  const active = healthConditions.includes(hc);
                  return (
                    <TouchableOpacity
                      key={hc}
                      style={[styles.pillChip, active && styles.pillChipOn]}
                      onPress={() => toggleMulti(healthConditions, setHealthConditions, hc, 'Healthy / No conditions')}
                    >
                      <Text style={[styles.pillChipText, active && styles.pillChipTextOn]}>{hc}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <View style={styles.infoBox}>
                <Icon name="heartPulse" size={18} color={colors.primary} />
                <Text style={styles.infoBoxText}>
                  {concerns.includes('No Pain') && healthConditions.includes('Healthy / No conditions')
                    ? `Full ${goal.replace('_', ' ')} intensity is cleared for ${displayName}.`
                    : `Safety lock enabled: risky high-impact or joint-stress exercises will be hidden for ${displayName}.`}
                </Text>
              </View>
            </View>
          )}

          {step === 3 && (
            <View>
              <Text style={styles.heading}>Eating times, food & sleep routine</Text>
              <Text style={styles.sub}>
                Groq AI uses your meal schedule & bedtime to generate smart follow-up questions and schedule safe workouts.
              </Text>

              <Text style={styles.label}>FOOD / DIET PREFERENCE</Text>
              <View style={styles.wrapChips}>
                {DIET_OPTIONS.map((d) => (
                  <TouchableOpacity
                    key={d.value}
                    style={[styles.pillChip, dietType === d.value && styles.pillChipOn]}
                    onPress={() => setDietType(d.value)}
                  >
                    <Text style={[styles.pillChipText, dietType === d.value && styles.pillChipTextOn]}>{d.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>BREAKFAST TIME</Text>
              <View style={styles.wrapChips}>
                {BREAKFAST_TIMES.map((t) => (
                  <TouchableOpacity key={t} style={[styles.timeChip, breakfastTime === t && styles.pillChipOn]} onPress={() => setBreakfastTime(t)}>
                    <Text style={[styles.pillChipText, breakfastTime === t && styles.pillChipTextOn]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>LUNCH TIME</Text>
              <View style={styles.wrapChips}>
                {LUNCH_TIMES.map((t) => (
                  <TouchableOpacity key={t} style={[styles.timeChip, lunchTime === t && styles.pillChipOn]} onPress={() => setLunchTime(t)}>
                    <Text style={[styles.pillChipText, lunchTime === t && styles.pillChipTextOn]}>{t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>DINNER TIME & MEALS / DAY</Text>
              <View style={styles.wrapChips}>
                {DINNER_TIMES.map((t) => (
                  <TouchableOpacity key={t} style={[styles.timeChip, dinnerTime === t && styles.pillChipOn]} onPress={() => setDinnerTime(t)}>
                    <Text style={[styles.pillChipText, dinnerTime === t && styles.pillChipTextOn]}>{t}</Text>
                  </TouchableOpacity>
                ))}
                {['3', '4+'].map((m) => (
                  <TouchableOpacity key={m} style={[styles.timeChip, mealsPerDay === m && styles.pillChipOn]} onPress={() => setMealsPerDay(m)}>
                    <Text style={[styles.pillChipText, mealsPerDay === m && styles.pillChipTextOn]}>{m} meals</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>WAKE UP & BEDTIME</Text>
              <View style={styles.wrapChips}>
                {WAKE_TIMES.map((t) => (
                  <TouchableOpacity key={`w-${t}`} style={[styles.timeChip, wakeTime === t && styles.pillChipOn]} onPress={() => setWakeTime(t)}>
                    <Text style={[styles.pillChipText, wakeTime === t && styles.pillChipTextOn]}>Wake {t}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={[styles.wrapChips, { marginTop: 8 }]}>
                {BED_TIMES.map((t) => (
                  <TouchableOpacity key={`b-${t}`} style={[styles.timeChip, bedtimeTime === t && styles.pillChipOn]} onPress={() => setBedtimeTime(t)}>
                    <Text style={[styles.pillChipText, bedtimeTime === t && styles.pillChipTextOn]}>Bed {t}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>BEST TIME TO WORK OUT</Text>
              <View style={styles.row3}>
                {TRAIN_SLOTS.map((s) => (
                  <TouchableOpacity
                    key={s.value}
                    style={[styles.chipBtn, preferredWorkoutSlot === s.value && styles.chipBtnOn]}
                    onPress={() => setPreferredWorkoutSlot(s.value)}
                  >
                    <Text style={[styles.chipText, preferredWorkoutSlot === s.value && styles.chipTextOn]}>{s.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          )}

          {step === 4 && (
            <View>
              <View style={styles.groqBanner}>
                <Icon name="flame" size={16} color="#FFFFFF" />
                <Text style={styles.groqBannerText}>
                  {qLoading
                    ? 'CONNECTING TO GROQ AI...'
                    : groqMeta?.source === 'groq'
                      ? 'LIVE GROQ AI QUESTIONS'
                      : 'SMART COACH QUESTIONS'}
                </Text>
              </View>
              <Text style={styles.heading}>AI Coach Follow-Up</Text>
              <Text style={styles.sub}>
                {groqMeta?.greeting || `Generated specifically for ${displayName}'s ${goal.replace('_', ' ')} profile, meal times & bedtime.`}
              </Text>

              {qLoading ? (
                <View style={styles.loadingCard}>
                  <ActivityIndicator size="large" color={colors.primary} />
                  <Text style={styles.loadingTitle}>Checking internet & asking Groq AI...</Text>
                  <Text style={styles.loadingSub}>
                    Crafting questions for {displayName}'s {focusAreas.join(' + ')}, {dinnerTime} dinner & {bedtimeTime} sleep.
                  </Text>
                </View>
              ) : qError ? (
                <View style={styles.errorCard}>
                  <Icon name="info" size={26} color={colors.primary} />
                  <Text style={styles.errorTitle}>Could not reach Groq AI</Text>
                  <Text style={styles.errorSub}>{qError}</Text>
                  <TouchableOpacity style={styles.retryBtn} onPress={loadGroqQuestions}>
                    <Text style={styles.retryBtnText}>RETRY GROQ AI</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <View style={{ gap: 14 }}>
                  {questions.map((q, qi) => {
                    const selected = qaAnswers[q.id]?.value;
                    return (
                      <View key={q.id} style={styles.qCard}>
                        <View style={styles.qHead}>
                          <Text style={styles.qNum}>Q{qi + 1}</Text>
                          <View style={styles.qCatPill}>
                            <Text style={styles.qCatText}>{q.category}</Text>
                          </View>
                        </View>
                        <Text style={styles.qText}>{q.question}</Text>
                        {!!q.whyAsked && <Text style={styles.qWhy}>{q.whyAsked}</Text>}
                        <View style={{ gap: 8, marginTop: 10 }}>
                          {q.options.map((opt) => {
                            const active = selected === opt.value;
                            return (
                              <TouchableOpacity
                                key={opt.value}
                                style={[styles.optRow, active && styles.optRowOn]}
                                onPress={() => setQaAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: { value: opt.value, label: opt.label },
                                }))}
                              >
                                <View style={[styles.radio, active && styles.radioOn]}>
                                  {active && <View style={styles.radioDot} />}
                                </View>
                                <Text style={[styles.optText, active && styles.optTextOn]}>{opt.label}</Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          )}
        </ScrollView>

        {/* Bottom CTA Footer */}
        <View style={styles.footer}>
          {step > 1 && (
            <TouchableOpacity
              style={styles.backBtn}
              disabled={qLoading || savingAll}
              onPress={() => setStep((step - 1) as any)}
            >
              <Icon name="back" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          )}
          {step < 3 ? (
            <TouchableOpacity style={styles.nextBtn} onPress={() => setStep((step + 1) as any)}>
              <Text style={styles.nextBtnText}>CONTINUE</Text>
              <Icon name="chevron" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          ) : step === 3 ? (
            <TouchableOpacity style={styles.nextBtn} onPress={loadGroqQuestions}>
              <Text style={styles.nextBtnText}>ASK GROQ AI QUESTIONS</Text>
              <Icon name="flame" size={18} color="#FFFFFF" />
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.nextBtn, (!allAnswered || savingAll || qLoading) && { opacity: 0.55 }]}
              disabled={!allAnswered || savingAll || qLoading}
              onPress={handleFinishIntake}
            >
              {savingAll
                ? <ActivityIndicator color="#FFFFFF" />
                : <Text style={styles.nextBtnText}>SAVE &amp; SHOW MY WORKOUTS</Text>}
            </TouchableOpacity>
          )}
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.canvas },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  kicker: { color: colors.primaryLight, fontSize: 10, fontWeight: '900', letterSpacing: 1.1, marginBottom: 6 },
  progressTrack: { height: 5, borderRadius: 3, backgroundColor: '#1E1E26', overflow: 'hidden' },
  progressFill: { height: 5, borderRadius: 3, backgroundColor: colors.primary },
  switchBtn: {
    backgroundColor: '#1B1B22',
    borderWidth: 1,
    borderColor: '#32323D',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  switchBtnText: { color: '#D4D4D8', fontSize: 11, fontWeight: '700' },
  scroll: { padding: spacing.lg, paddingBottom: 32 },
  heading: { color: colors.primaryLight, fontSize: 25, fontWeight: '900', letterSpacing: -0.4 },
  sub: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginTop: 6, marginBottom: 18 },
  label: { color: '#A1A1AA', fontSize: 11, fontWeight: '800', letterSpacing: 1, marginTop: 14, marginBottom: 8 },
  row3: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chipBtn: {
    flex: 1,
    minWidth: 82,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  levelCard: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingVertical: 10,
    paddingHorizontal: 8,
    alignItems: 'center',
  },
  chipBtnOn: { backgroundColor: '#2B090D', borderColor: colors.primary },
  chipText: { color: '#E4E4E7', fontSize: 13, fontWeight: '800' },
  chipTextOn: { color: '#FFFFFF' },
  tinySub: { color: '#9CA3AF', fontSize: 10, marginTop: 2, textAlign: 'center' },
  goalCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 14,
    marginBottom: 10,
  },
  goalCardOn: { backgroundColor: '#24090C', borderColor: colors.primary },
  goalIcon: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#1E1E26',
    alignItems: 'center',
    justifyContent: 'center',
  },
  goalIconOn: { backgroundColor: colors.primary },
  goalTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  goalSub: { color: '#A1A1AA', fontSize: 12, marginTop: 2 },
  wrapChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  pillChip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  timeChip: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  pillChipOn: { backgroundColor: '#E50914', borderColor: '#FF4D5A' },
  pillChipText: { color: '#D4D4D8', fontSize: 13, fontWeight: '700' },
  pillChipTextOn: { color: '#FFFFFF', fontWeight: '800' },
  metricsRow: { flexDirection: 'row', gap: 10 },
  metricBox: {
    flex: 1,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: 10,
  },
  metricLabel: { color: '#A1A1AA', fontSize: 11, fontWeight: '700', marginBottom: 4 },
  metricInput: { color: '#FFFFFF', fontSize: 18, fontWeight: '900', paddingVertical: 2 },
  infoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1E090C',
    borderWidth: 1,
    borderColor: '#52141A',
    borderRadius: radius.lg,
    padding: 14,
    marginTop: 18,
  },
  infoBoxText: { flex: 1, color: '#FCA5A5', fontSize: 12, lineHeight: 18, fontWeight: '600' },
  groqBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    backgroundColor: '#B91C1C',
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 10,
  },
  groqBannerText: { color: '#FFFFFF', fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  loadingCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 28,
    alignItems: 'center',
    gap: 10,
  },
  loadingTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800', marginTop: 6 },
  loadingSub: { color: '#A1A1AA', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  errorCard: {
    backgroundColor: '#1A090B',
    borderWidth: 1,
    borderColor: '#52141A',
    borderRadius: radius.xl,
    padding: 22,
    alignItems: 'center',
    gap: 8,
  },
  errorTitle: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  errorSub: { color: '#FCA5A5', fontSize: 12, textAlign: 'center', lineHeight: 18 },
  retryBtn: {
    marginTop: 8,
    backgroundColor: colors.primary,
    borderRadius: 999,
    paddingHorizontal: 22,
    paddingVertical: 11,
  },
  retryBtnText: { color: '#FFFFFF', fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  qCard: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.xl,
    padding: 15,
  },
  qHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  qNum: { color: colors.primaryLight, fontSize: 12, fontWeight: '900', letterSpacing: 1 },
  qCatPill: { backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
  qCatText: { color: '#FCA5A5', fontSize: 10, fontWeight: '800' },
  qText: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', lineHeight: 21 },
  qWhy: { color: '#9CA3AF', fontSize: 11, marginTop: 4, lineHeight: 16 },
  optRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#16161D',
    borderWidth: 1,
    borderColor: '#282834',
    borderRadius: radius.lg,
    padding: 12,
  },
  optRowOn: { backgroundColor: '#2B090D', borderColor: colors.primary },
  radio: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#52525B', alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: colors.primary },
  radioDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.primary },
  optText: { flex: 1, color: '#D4D4D8', fontSize: 13, fontWeight: '700' },
  optTextOn: { color: '#FFFFFF', fontWeight: '800' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.canvas,
  },
  backBtn: {
    width: 48,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nextBtn: {
    flex: 1,
    height: 50,
    borderRadius: 999,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  nextBtnText: { color: '#FFFFFF', fontSize: 14, fontWeight: '900', letterSpacing: 0.8 },
});
