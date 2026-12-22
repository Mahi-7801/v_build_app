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
import { useNavigation, useRoute } from '@react-navigation/native';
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
const PAIN_SEVERITIES: Array<{ value: 'mild' | 'moderate' | 'strict'; label: string }> = [
  { value: 'mild', label: 'Mild / Soreness' },
  { value: 'moderate', label: 'Moderate Caution' },
  { value: 'strict', label: 'Strict Joint Protect' },
];
const HEALTH_OPTIONS = [
  'Healthy / No conditions',
  'High BP',
  'Low BP',
  'Diabetes',
  'Asthma / Breathing',
  'Heart Sensitivity',
  'Fatigue / Low Stamina',
  'Thyroid',
  'PCOS / Hormonal',
  'Back Disc / Sciatica',
  'Recent Surgery / Recovery',
];
const TRIGGER_OPTIONS = [
  'No Discomfort',
  'Dizziness on Standing',
  'Breathless on Jumps',
  'Knee Clicking on Squats',
  'Wrist Strain in Planks',
  'Lower Back Stiffness',
];
const LIFESTYLE_OPTIONS = [
  { value: 'desk', label: 'Desk / Sitting' },
  { value: 'standing', label: 'Standing / Active' },
  { value: 'student', label: 'Student' },
  { value: 'shift', label: 'Shift / Irregular' },
  { value: 'field', label: 'Heavy / Field Work' },
];
const EQUIPMENT_OPTIONS = [
  { value: 'bodyweight_only', label: 'No Equipment (Home)' },
  { value: 'dumbbells', label: 'Dumbbells / Bands' },
  { value: 'full_gym', label: 'Home + Gym Access' },
];
const STRESS_OPTIONS: Array<{ value: 'low' | 'moderate' | 'high'; label: string }> = [
  { value: 'low', label: 'Low · Relaxed' },
  { value: 'moderate', label: 'Moderate Work Stress' },
  { value: 'high', label: 'High · Poor Recovery' },
];
const DIET_OPTIONS = [
  { value: 'high_protein', label: 'High Protein' },
  { value: 'balanced', label: 'Balanced Home Diet' },
  { value: 'veg_protein', label: 'Veg Protein' },
  { value: 'south_indian', label: 'South Indian / Home Rice' },
  { value: 'low_carb', label: 'Low Carb / Keto' },
  { value: 'calorie_deficit', label: 'Light / Fat Loss' },
];
const WATER_OPTIONS = ['< 1.5 L (Low)', '2 - 2.5 L', '3+ L (Optimal)'];
const SNACK_TIMES = ['16:30', '17:30', '18:30', 'No Snack'];
const WORKOUT_MEAL_TIMINGS = ['Train Fasted AM', 'Light Pre-Meal 45m', 'Post-Meal Protein', 'Acid Reflux Safe'];
const EATING_HABITS = ['Clean Home Meals', 'Night Cravings', 'Tea / Coffee Depend', 'Oily / Outside Food'];
const SLEEP_DURATIONS = ['under_6', '6_7', '7_8', '8_plus'] as const;
const SLEEP_LABELS: Record<string, string> = {
  under_6: '< 6 hrs (Low)',
  '6_7': '6 - 7 hrs',
  '7_8': '7 - 8 hrs',
  '8_plus': '8+ hrs',
};
const WALK_KM_OPTIONS = ['1.0', '2.0', '3.0', '5.0'];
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

function parseJsonSafe<T>(raw: any, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  try { return JSON.parse(String(raw)) as T; } catch { return fallback; }
}

export default function OnboardingScreen() {
  const nav = useNavigation<any>();
  const route = useRoute<any>();
  const fromSettings = !!route?.params?.fromSettings;
  const { user, profile, settings, lang, completeAiIntake, signOut } = useAppStore();
  const displayName = (user?.display_name || 'Member').trim().split(/\s+/)[0];
  const savedEating = useMemo(() => parseJsonSafe<any>(settings?.eating_schedule_json, {}), [settings?.eating_schedule_json]);
  const savedFocus = useMemo(() => {
    if (profile.focusAreas?.length) return profile.focusAreas;
    return parseJsonSafe<string[]>(settings?.focus_areas_json, ['Chest', 'Arm']);
  }, [profile.focusAreas, settings?.focus_areas_json]);
  const savedConcerns = useMemo(() => {
    const raw = profile.concerns?.length ? profile.concerns : parseJsonSafe<string[]>(settings?.concerns_json, []);
    return raw.length ? raw : ['No Pain'];
  }, [profile.concerns, settings?.concerns_json]);
  const savedHealth = useMemo(() => {
    const raw = profile.healthConditions?.length
      ? profile.healthConditions
      : parseJsonSafe<string[]>(settings?.health_conditions_json, []);
    return raw.length ? raw : ['Healthy / No conditions'];
  }, [profile.healthConditions, settings?.health_conditions_json]);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [gender, setGender] = useState<'male' | 'female' | 'other'>(
    (profile.gender || settings?.gender || 'male') as any,
  );
  const [age, setAge] = useState(String(profile.age || settings?.age || '24'));
  const initGoalRaw = String(profile.mainGoal || profile.goal || settings?.main_goal || settings?.goal_type || 'build_muscle').toLowerCase();
  const [goal, setGoal] = useState<'build_muscle' | 'lose_weight' | 'keep_fit'>(
    initGoalRaw.includes('muscle') ? 'build_muscle' : (initGoalRaw.includes('lose') || initGoalRaw.includes('fat')) ? 'lose_weight' : 'keep_fit',
  );
  const [focusAreas, setFocusAreas] = useState<string[]>(savedFocus.length ? savedFocus : ['Chest', 'Arm']);
  const [pushupLevel, setPushupLevel] = useState<'beginner' | 'intermediate' | 'advanced'>(
    (profile.pushupLevel || settings?.pushup_level || 'intermediate') as any,
  );
  const [weightKg, setWeightKg] = useState(String(profile.weightKg || settings?.weight_kg || '68'));
  const [heightCm, setHeightCm] = useState(String(profile.heightCm || settings?.height_cm || '173'));
  const [lifestyleType, setLifestyleType] = useState<string>(String(savedEating?.lifestyleType || profile.activityLevel || settings?.activity_level || 'desk'));
  const [trainingEquipment, setTrainingEquipment] = useState<string>(String(savedEating?.trainingEquipment || 'bodyweight_only'));
  const [weeklyDays, setWeeklyDays] = useState<number>(Number(profile.weeklyDays || settings?.weekly_days || 5));

  const [concerns, setConcerns] = useState<string[]>(savedConcerns);
  const [painSeverity, setPainSeverity] = useState<'mild' | 'moderate' | 'strict'>(savedEating?.painSeverity || 'mild');
  const [healthConditions, setHealthConditions] = useState<string[]>(savedHealth);
  const [exerciseTriggers, setExerciseTriggers] = useState<string[]>(
    Array.isArray(savedEating?.exerciseTriggers) && savedEating.exerciseTriggers.length
      ? savedEating.exerciseTriggers
      : ['No Discomfort'],
  );
  const [stressLevel, setStressLevel] = useState<'low' | 'moderate' | 'high'>(savedEating?.stressLevel || 'moderate');
  const [healthNote, setHealthNote] = useState<string>(String(savedEating?.healthNote || ''));

  const [dietType, setDietType] = useState(String(settings?.diet_type || 'high_protein'));
  const [waterIntake, setWaterIntake] = useState(String(savedEating?.waterIntake || '2 - 2.5 L'));
  const [breakfastTime, setBreakfastTime] = useState(String(savedEating?.breakfastTime || '08:00'));
  const [lunchTime, setLunchTime] = useState(String(savedEating?.lunchTime || '13:30'));
  const [snackTime, setSnackTime] = useState(String(savedEating?.snackTime || '17:30'));
  const [dinnerTime, setDinnerTime] = useState(String(savedEating?.dinnerTime || '20:30'));
  const [mealsPerDay, setMealsPerDay] = useState(String(savedEating?.mealsPerDay || '4'));
  const [workoutMealTiming, setWorkoutMealTiming] = useState(String(savedEating?.workoutMealTiming || 'Post-Meal Protein'));
  const [eatingHabit, setEatingHabit] = useState(String(savedEating?.eatingHabit || 'Clean Home Meals'));
  const [sleepHours, setSleepHours] = useState<string>(String(savedEating?.sleepHours || '7_8'));
  const [wakeTime, setWakeTime] = useState(String(settings?.wake_time || '06:30'));
  const [bedtimeTime, setBedtimeTime] = useState(String(settings?.bedtime_time || '23:00'));
  const [preferredWorkoutSlot, setPreferredWorkoutSlot] = useState(String(savedEating?.preferredWorkoutSlot || 'morning'));
  const [walkTargetKm, setWalkTargetKm] = useState(String(savedEating?.walkTargetKm || '2.0'));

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
    const cleanTriggers = exerciseTriggers.filter((t) => t !== 'No Discomfort');
    return {
      gender,
      age: Number(age) || 24,
      goal,
      focusAreas: focusAreas.length ? focusAreas : ['Full Body'],
      pushupLevel,
      activityLevel: lifestyleType,
      lifestyleType,
      trainingEquipment,
      weeklyDays,
      painSeverity,
      exerciseTriggers: cleanTriggers,
      stressLevel,
      healthNote: healthNote.trim(),
      weightKg: Number(weightKg) || 68,
      heightCm: Number(heightCm) || 170,
      concerns: cleanConcerns,
      healthConditions: cleanHealth,
      dietType,
      eatingSchedule: {
        breakfastTime: breakfastTime.trim() || '08:00',
        lunchTime: lunchTime.trim() || '13:30',
        snackTime,
        dinnerTime: dinnerTime.trim() || '20:30',
        mealsPerDay,
        waterIntake,
        workoutMealTiming,
        eatingHabit,
        sleepHours,
        preferredWorkoutSlot,
        walkTargetKm,
        lifestyleType,
        trainingEquipment,
        painSeverity,
        exerciseTriggers: cleanTriggers,
        stressLevel,
        healthNote: healthNote.trim(),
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
          <TouchableOpacity
            onPress={fromSettings ? () => nav.goBack() : handleSwitchAccount}
            style={styles.switchBtn}
          >
            <Text style={styles.switchBtnText}>{fromSettings ? 'Back to Settings' : 'Switch Account'}</Text>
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

              <Text style={styles.label}>EQUIPMENT &amp; TRAINING PLACE</Text>
              <View style={styles.wrapChips}>
                {EQUIPMENT_OPTIONS.map((eq) => (
                  <TouchableOpacity
                    key={eq.value}
                    style={[styles.pillChip, trainingEquipment === eq.value && styles.pillChipOn]}
                    onPress={() => setTrainingEquipment(eq.value)}
                  >
                    <Text style={[styles.pillChipText, trainingEquipment === eq.value && styles.pillChipTextOn]}>{eq.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>DAILY WORK / LIFESTYLE</Text>
              <View style={styles.wrapChips}>
                {LIFESTYLE_OPTIONS.map((lf) => (
                  <TouchableOpacity
                    key={lf.value}
                    style={[styles.pillChip, lifestyleType === lf.value && styles.pillChipOn]}
                    onPress={() => setLifestyleType(lf.value)}
                  >
                    <Text style={[styles.pillChipText, lifestyleType === lf.value && styles.pillChipTextOn]}>{lf.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>WORKOUT DAYS PER WEEK</Text>
              <View style={styles.wrapChips}>
                {[3, 4, 5, 6, 7].map((d) => (
                  <TouchableOpacity
                    key={d}
                    style={[styles.timeChip, weeklyDays === d && styles.pillChipOn]}
                    onPress={() => setWeeklyDays(d)}
                  >
                    <Text style={[styles.pillChipText, weeklyDays === d && styles.pillChipTextOn]}>{d} days/wk</Text>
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

              <Text style={styles.label}>PAIN SEVERITY</Text>
              <View style={styles.row3}>
                {PAIN_SEVERITIES.map((sv) => (
                  <TouchableOpacity
                    key={sv.value}
                    style={[styles.chipBtn, painSeverity === sv.value && styles.chipBtnOn]}
                    onPress={() => setPainSeverity(sv.value)}
                  >
                    <Text style={[styles.chipText, painSeverity === sv.value && styles.chipTextOn]}>{sv.label}</Text>
                  </TouchableOpacity>
                ))}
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

              <Text style={styles.label}>EXERCISE TRIGGERS &amp; RECOVERY STRESS</Text>
              <View style={styles.wrapChips}>
                {TRIGGER_OPTIONS.map((tr) => {
                  const active = exerciseTriggers.includes(tr);
                  return (
                    <TouchableOpacity
                      key={tr}
                      style={[styles.pillChip, active && styles.pillChipOn]}
                      onPress={() => toggleMulti(exerciseTriggers, setExerciseTriggers, tr, 'No Discomfort')}
                    >
                      <Text style={[styles.pillChipText, active && styles.pillChipTextOn]}>{tr}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
              <View style={[styles.row3, { marginTop: 10 }]}>
                {STRESS_OPTIONS.map((st) => (
                  <TouchableOpacity
                    key={st.value}
                    style={[styles.chipBtn, stressLevel === st.value && styles.chipBtnOn]}
                    onPress={() => setStressLevel(st.value)}
                  >
                    <Text style={[styles.chipText, stressLevel === st.value && styles.chipTextOn]}>{st.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>ANY DOCTOR / INJURY NOTE FOR WORKOUT FILTER</Text>
              <TextInput
                style={styles.noteInput}
                value={healthNote}
                onChangeText={setHealthNote}
                placeholder="e.g. avoid heavy jumps, neck tight from desk work"
                placeholderTextColor={colors.textMuted}
              />

              <View style={styles.infoBox}>
                <Icon name="heartPulse" size={18} color={colors.primary} />
                <Text style={styles.infoBoxText}>
                  {concerns.includes('No Pain') && healthConditions.includes('Healthy / No conditions') && exerciseTriggers.includes('No Discomfort')
                    ? `Full ${goal.replace('_', ' ')} intensity is cleared for ${displayName}.`
                    : `Safety lock enabled: incompatible jumps/exercises will be hidden for ${displayName} across Home, Discover & Reminders.`}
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

              <Text style={styles.label}>DINNER TIME &amp; EVENING SNACK</Text>
              <View style={styles.wrapChips}>
                {DINNER_TIMES.map((t) => (
                  <TouchableOpacity key={t} style={[styles.timeChip, dinnerTime === t && styles.pillChipOn]} onPress={() => setDinnerTime(t)}>
                    <Text style={[styles.pillChipText, dinnerTime === t && styles.pillChipTextOn]}>Dinner {t}</Text>
                  </TouchableOpacity>
                ))}
                {SNACK_TIMES.map((t) => (
                  <TouchableOpacity key={`sn-${t}`} style={[styles.timeChip, snackTime === t && styles.pillChipOn]} onPress={() => setSnackTime(t)}>
                    <Text style={[styles.pillChipText, snackTime === t && styles.pillChipTextOn]}>{t === 'No Snack' ? t : `Snack ${t}`}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>MEALS / DAY &amp; DAILY WATER INTAKE</Text>
              <View style={styles.wrapChips}>
                {['3', '4+', '5+ Muscle'].map((m) => (
                  <TouchableOpacity key={m} style={[styles.timeChip, mealsPerDay === m && styles.pillChipOn]} onPress={() => setMealsPerDay(m)}>
                    <Text style={[styles.pillChipText, mealsPerDay === m && styles.pillChipTextOn]}>{m} meals</Text>
                  </TouchableOpacity>
                ))}
                {WATER_OPTIONS.map((w) => (
                  <TouchableOpacity key={w} style={[styles.timeChip, waterIntake === w && styles.pillChipOn]} onPress={() => setWaterIntake(w)}>
                    <Text style={[styles.pillChipText, waterIntake === w && styles.pillChipTextOn]}>{w}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>WORKOUT NUTRITION &amp; DIGESTION HABIT</Text>
              <View style={styles.wrapChips}>
                {WORKOUT_MEAL_TIMINGS.map((wm) => (
                  <TouchableOpacity key={wm} style={[styles.pillChip, workoutMealTiming === wm && styles.pillChipOn]} onPress={() => setWorkoutMealTiming(wm)}>
                    <Text style={[styles.pillChipText, workoutMealTiming === wm && styles.pillChipTextOn]}>{wm}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <View style={[styles.wrapChips, { marginTop: 8 }]}>
                {EATING_HABITS.map((eh) => (
                  <TouchableOpacity key={eh} style={[styles.pillChip, eatingHabit === eh && styles.pillChipOn]} onPress={() => setEatingHabit(eh)}>
                    <Text style={[styles.pillChipText, eatingHabit === eh && styles.pillChipTextOn]}>{eh}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>WAKE UP, BEDTIME &amp; SLEEP HOURS</Text>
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
              <View style={[styles.wrapChips, { marginTop: 8 }]}>
                {SLEEP_DURATIONS.map((sd) => (
                  <TouchableOpacity key={sd} style={[styles.timeChip, sleepHours === sd && styles.pillChipOn]} onPress={() => setSleepHours(sd)}>
                    <Text style={[styles.pillChipText, sleepHours === sd && styles.pillChipTextOn]}>{SLEEP_LABELS[sd]}</Text>
                  </TouchableOpacity>
                ))}
              </View>

              <Text style={styles.label}>BEST WORKOUT WINDOW &amp; DAILY WALK GOAL</Text>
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
              <View style={[styles.wrapChips, { marginTop: 8 }]}>
                {WALK_KM_OPTIONS.map((km) => (
                  <TouchableOpacity key={km} style={[styles.timeChip, walkTargetKm === km && styles.pillChipOn]} onPress={() => setWalkTargetKm(km)}>
                    <Text style={[styles.pillChipText, walkTargetKm === km && styles.pillChipTextOn]}>Walk {km} km</Text>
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
  metricInput: {
    color: '#FFFFFF', fontSize: 18, fontWeight: '900', minHeight: 36,
    paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center',
  },
  noteInput: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 10,
    minHeight: 48,
    color: '#FFFFFF',
    fontSize: 14,
    includeFontPadding: false,
    textAlignVertical: 'center',
  },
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
