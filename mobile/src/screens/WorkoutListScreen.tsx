import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, TextInput, Image, Dimensions,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { CompositeNavigationProp } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { MainTabParamList, RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Icon } from '../components/Icon';
import { BodyFocusGraphic, PhotoScrim, WORKOUT_COVERS, coverForTitle } from '../components/WorkoutVisuals';
import { openWorkoutOrCatalog } from '../components/FitnessExtras';
import { ScreenEnter } from '../components/ScreenEnter';
import { aiApi, exploreApi, plansApi } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { formatPlanMinutes, isInternalVariantWorkout, matchesCategoryFilter, type LevelKey } from '../data/workoutFilters';
import type { WorkoutPlan } from '../types';
import { computeBmiProfile, normalizePainList } from '../utils/bmiPlan';
import { isExerciseSafeForHealth } from '../utils/healthFilter';

type Nav = CompositeNavigationProp<
  BottomTabNavigationProp<MainTabParamList, 'Workouts'>,
  NativeStackNavigationProp<RootStackParamList>
>;

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const PEEK_COL_W = Math.round(SCREEN_WIDTH * 0.78);

const CATEGORIES = [
  { key: '', label: 'All' },
  { key: 'keep_fit', label: 'Keep Fit' },
  { key: 'fat_burn', label: 'Burn Fat' },
  { key: 'stretch', label: 'Stretch' },
  { key: 'abs', label: 'Abs' },
  { key: 'chest', label: 'Chest' },
  { key: 'arms', label: 'Arms' },
  { key: 'legs', label: 'Legs' },
  { key: 'shoulder', label: 'Shoulders' },
  { key: 'equipment', label: 'With Equipment' },
  { key: 'challenge', label: 'Challenge' },
  { key: 'hiit', label: 'HIIT' },
  { key: 'full_body', label: 'Full body' },
];

const LEVELS: Array<{ key: LevelKey; label: string }> = [
  { key: 'all', label: 'All' },
  { key: '1', label: 'Beginner' },
  { key: '2', label: 'Intermediate' },
  { key: '3', label: 'Advanced' },
  { key: 'pro', label: 'PRO' },
];
const LEVEL_NAMES: Record<number, string> = { 1: 'Beginner', 2: 'Intermediate', 3: 'Advanced' };

const SYMPTOM_SEARCH_TAGS: Array<{ trigger: RegExp; match: RegExp; safeJoint?: string }> = [
  { trigger: /\bknee\b/i, match: /stretch|arm|abs|chest|upper|core|mobility|beginner/i, safeJoint: 'Knee' },
  { trigger: /\bback\b/i, match: /stretch|relief|mobility|posture|gentle|beginner|bridge/i, safeJoint: 'Lower back' },
  { trigger: /\bshoulder\b/i, match: /leg|abs|core|lower|hiit|stretch|mobility/i, safeJoint: 'Shoulder' },
  { trigger: /\bhip\b/i, match: /upper|arm|chest|shoulder|abs|stretch/i, safeJoint: 'Hip' },
  { trigger: /\bdesk|neck|office|posture\b/i, match: /stretch|neck|shoulder|posture|relief|morning/i },
  { trigger: /\bfat|burn|weight\b/i, match: /hiit|burn|cardio|full body|tabata|challenge/i },
  { trigger: /\bcalm|sleep|relax|bedtime\b/i, match: /stretch|cool|evening|relief|light|yoga/i },
];

const PICKS_DEFAULT = [
  { title: 'Belly Fat Burner HIIT Beginner', meta: '20 min · Beginner', category: 'hiit' },
  { title: 'Lose Fat (No Jumping!)', meta: '20 min · Intermediate', category: 'full_body' },
  { title: 'Intense Leg Transformation', meta: '24 min · Advanced', category: 'legs' },
  { title: 'Bigger Arm Challenge', meta: '21 min · Intermediate', category: 'arms' },
];

const BEGINNERS_CARDS = [
  { title: 'Only 4 Moves for Abs', category: 'abs', image: WORKOUT_COVERS.fullbodyM, proOnly: false },
  { title: 'Leg Workout (No Jumping!)', category: 'legs', image: WORKOUT_COVERS.commentWomen3, proOnly: false },
  { title: 'Arm Workout Without Push-Ups', category: 'arms', image: WORKOUT_COVERS.comment3, proOnly: false },
];

const FAST_DEFAULT = [
  { title: '6 Min Tabata', meta: '6 min · Intermediate', category: 'hiit' },
  { title: '3 Exercises Lose Belly Fat', meta: '9 min · Beginner', category: 'abs' },
  { title: '7 Min Classic', meta: '7 min · Beginner', category: 'full_body' },
  { title: 'Quick HIIT Burn', meta: '9 min · Intermediate', category: 'hiit' },
];

const CHALLENGE_CARDS = [
  { title: 'Plank Challenge', category: 'challenge', image: WORKOUT_COVERS.commentWomen4, proOnly: false },
  { title: 'Killer Chest Workout', category: 'chest', image: WORKOUT_COVERS.muscle, proOnly: false },
  { title: 'Killer Chest Advanced', category: 'chest', image: WORKOUT_COVERS.shoulder, proOnly: true },
];

const STRETCH_ITEMS = [
  { title: 'Full Body Stretching', category: 'stretch', image: WORKOUT_COVERS.keepFit },
  { title: 'Shoulder Tension Relief', category: 'stretch', image: WORKOUT_COVERS.shoulder },
  { title: 'Morning Warm-Up', category: 'stretch', image: WORKOUT_COVERS.loseWeight },
  { title: 'Sleepy Time Stretching', category: 'stretch', image: WORKOUT_COVERS.commentWomen2 },
  { title: 'Neck & Tension Relief', category: 'stretch', image: WORKOUT_COVERS.comment4 },
  { title: 'Knee Pain Relief', category: 'stretch', image: WORKOUT_COVERS.discover3 },
];

const BODY_FOCUS_GRID: Array<{ label: string; area: 'chest' | 'arm' | 'leg' | 'abs'; category: string }> = [
  { label: 'Chest', area: 'chest', category: 'chest' },
  { label: 'Arms', area: 'arm', category: 'arms' },
  { label: 'Butt & Leg', area: 'leg', category: 'legs' },
  { label: 'Six pack', area: 'abs', category: 'abs' },
];

const WORKOUT_CACHE_TTL = 5 * 60 * 1000;
let wlCache: {
  at: number; lang: string; catalogVer: number; userId: string | number | null; isPro: boolean; concernsKey: string;
  allPlans: WorkoutPlan[]; explore: any; personalizedData: any;
} | null = null;

export default function WorkoutListScreen() {
  const nav = useNavigation<Nav>();
  const lang = useAppStore((s) => s.lang);
  const catalogVersion = useAppStore((s) => s.catalogVersion);
  const user = useAppStore((s) => s.user);
  const profile = useAppStore((s) => s.profile);
  const isPro = useAppStore((s) => !!s.user?.is_pro);
  const settings = useAppStore((s) => s.settings);
  const workoutFilter = useAppStore((s) => s.workoutFilter);
  const setWorkoutFilter = useAppStore((s) => s.setWorkoutFilter);
  const category = workoutFilter.category;
  const level = workoutFilter.level;
  const minMinutes = Number(workoutFilter.minMinutes || 0);
  const setCategory = (v: string) => setWorkoutFilter({ category: v });
  const setLevel = (v: LevelKey) => setWorkoutFilter({ level: v });
  const setMinMinutes = (m: number) => setWorkoutFilter({ minMinutes: m });

  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [healthSafeOnly, setHealthSafeOnly] = useState(true);
  const activeHealthList = useMemo(() => {
    const raw = Array.isArray(profile.healthConditions) && profile.healthConditions.length
      ? profile.healthConditions
      : (() => {
        try { return JSON.parse(String(settings?.health_conditions_json || '[]')); } catch { return []; }
      })();
    return Array.isArray(raw) ? raw.filter((c: any) => !!c && !/^(healthy|none)/i.test(String(c))) : [];
  }, [profile.healthConditions, settings?.health_conditions_json]);
  const concernsKey = useMemo(
    () => `${normalizePainList(profile.concerns).join('|')}__${activeHealthList.join('|')}`,
    [profile.concerns, activeHealthList],
  );
  const cacheHit = wlCache && wlCache.lang === lang && wlCache.catalogVer === catalogVersion && wlCache.userId === (user?.id ?? null) && wlCache.isPro === isPro && wlCache.concernsKey === concernsKey;
  const [allPlans, setAllPlans] = useState<WorkoutPlan[]>(() => (cacheHit ? wlCache!.allPlans : []));
  const [explore, setExplore] = useState<any>(() => (cacheHit ? wlCache!.explore : null));
  const [personalizedData, setPersonalizedData] = useState<any>(() => (cacheHit ? wlCache!.personalizedData : null));
  const [showAllPlans, setShowAllPlans] = useState(false);
  const scrollRef = useRef<any>(null);

  const load = useCallback(async (force = false) => {
    const uid = user?.id ?? null;
    if (!force && wlCache && wlCache.lang === lang && wlCache.catalogVer === catalogVersion
      && wlCache.userId === uid && wlCache.isPro === isPro && wlCache.concernsKey === concernsKey && Date.now() - wlCache.at < WORKOUT_CACHE_TTL) {
      setAllPlans(wlCache.allPlans);
      setExplore(wlCache.explore);
      setPersonalizedData(wlCache.personalizedData);
      return;
    }
    try {
      const [{ data }, persRes, exp] = await Promise.all([
        plansApi.list({ limit: 200 }).catch(() => ({ data: { items: [] } })),
        aiApi.personalizedCatalog().catch(() => ({ data: null })),
        exploreApi.all(lang).catch(() => ({ data: null })),
      ]);
      const nextPers = persRes?.data || null;
      const persPlans: WorkoutPlan[] = Array.isArray(nextPers?.filteredPlans)
        ? nextPers.filteredPlans.map((p: any) => ({
          id: Number(p.id),
          code: p.code,
          name: p.name,
          description: p.description || '',
          category: p.category || 'workout',
          level: Number(p.levelNum || 1),
          duration_sec: Number(p.durationSec || 600),
          total_exercises: Number(p.totalExercises || 8),
          rounds: 1,
          cover_image: p.coverImage || null,
          is_pro: p.isPro ? 1 : 0,
        }))
        : (uid ? [] : (data?.items || []).filter((p: any) => isPro || !p.is_pro));
      const nextExp = exp?.data || null;
      setAllPlans(persPlans);
      setPersonalizedData(nextPers);
      if (nextExp) setExplore(nextExp);
      wlCache = {
        at: Date.now(), lang, catalogVer: catalogVersion, userId: uid, isPro, concernsKey,
        allPlans: persPlans,
        explore: nextExp || wlCache?.explore || null,
        personalizedData: nextPers,
      };
    } catch { /* ignore */ }
  }, [lang, catalogVersion, user?.id, isPro, concernsKey]);

  useFocusEffect(useCallback(() => { load(false); }, [load]));
  useEffect(() => { load(true); }, [catalogVersion, isPro, user?.id, concernsKey, load]);
  useEffect(() => {
    if (category || level !== 'all' || minMinutes > 0) {
      setShowAllPlans(false);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }
  }, [category, level, minMinutes]);

  const activePains = useMemo(() => {
    const pConcerns = normalizePainList(profile.concerns);
    if (pConcerns.length) return pConcerns;
    try {
      return normalizePainList(JSON.parse(String(settings?.concerns_json || '[]')));
    } catch { return []; }
  }, [profile.concerns, settings?.concerns_json]);
  const bmiProfile = useMemo(
    () => computeBmiProfile(profile.weightKg || settings.weight_kg, profile.heightCm || settings.height_cm),
    [profile.weightKg, settings.weight_kg, profile.heightCm, settings.height_cm],
  );
  const displayNameUpper = String(user?.display_name || profile.name || 'YOU').trim().split(/\s+/)[0].toUpperCase();
  const hasSavedProfile = !!(
    personalizedData?.hasHealthIntake
    || personalizedData?.intakeComplete
    || activePains.length
    || activeHealthList.length
    || (profile.focusAreas && profile.focusAreas.length)
  );
  const isStrictUser = !!user?.id;

  const matches = useCallback((p: WorkoutPlan, lvl: typeof level) => {
    if (isInternalVariantWorkout(p.name, p.code)) return false;
    if (minMinutes > 0 && formatPlanMinutes(p.duration_sec, 10) < minMinutes) return false;
    const q = search.trim().toLowerCase();
    const hay = [p.name, p.code, p.category, LEVEL_NAMES[Number(p.level)]]
      .filter(Boolean).join(' ').toLowerCase();
    const tagHit = !q ? true : (
      hay.includes(q)
      || SYMPTOM_SEARCH_TAGS.some((t) =>
        t.trigger.test(q) && t.match.test(hay) && (!t.safeJoint || isExerciseSafeForHealth(hay, [t.safeJoint], bmiProfile.category, activeHealthList))
      )
    );
    const excludeKws: string[] = Array.isArray(personalizedData?.filterProfile?.excludeKeywords)
      ? personalizedData.filterProfile.excludeKeywords
      : [];
    const keywordOk = !excludeKws.some((k) => k && !/^(hiit|jump)$/.test(k) && hay.includes(String(k).toLowerCase()));
    const enforceSafe = healthSafeOnly || isStrictUser;
    const healthOk = !enforceSafe || (
      isExerciseSafeForHealth(hay, activePains, bmiProfile.category, activeHealthList)
      && keywordOk
      && !(bmiProfile.category === 'Obese' && Number(p.level) >= 3)
    );
    return matchesCategoryFilter(p, category)
      && tagHit
      && healthOk
      && (lvl === 'all' || (lvl === 'pro' ? !!p.is_pro : Number(p.level) === Number(lvl)));
  }, [search, healthSafeOnly, isStrictUser, activePains, activeHealthList, bmiProfile.category, category, minMinutes, personalizedData?.filterProfile?.excludeKeywords]);

  const filteredPlans = useMemo(() => {
    if (isStrictUser && !hasSavedProfile) return [];
    const list = allPlans.filter((p) => matches(p, level));
    // Put standalone workouts & Day 1 plans before multi-day Day 2..28 cards
    return [...list].sort((a, b) => {
      const aDay = String(a.name || '').match(/\bday\s*(\d+)$/i);
      const bDay = String(b.name || '').match(/\bday\s*(\d+)$/i);
      const aRank = aDay ? (Number(aDay[1]) === 1 ? 1 : 2) : 0;
      const bRank = bDay ? (Number(bDay[1]) === 1 ? 1 : 2) : 0;
      return aRank - bRank;
    });
  }, [allPlans, matches, level, isStrictUser, hasSavedProfile]);
  const isFiltering = !!category || level !== 'all' || minMinutes > 0 || !!search.trim();

  const workouts: any[] = useMemo(
    () => (explore?.workouts || []).filter((w: any) => !!w.name && isExerciseSafeForHealth(w.name, activePains, bmiProfile.category, activeHealthList)),
    [explore?.workouts, activePains, bmiProfile.category, activeHealthList],
  );

  const featuredTop = useMemo(() => {
    const hero = personalizedData?.sections?.heroChallenge;
    if (hero) {
      return {
        title: hero.name,
        desc: hero.description || personalizedData?.filterProfile?.coachingSummary || 'Tailored directly from your health, eating & sleep answers.',
        planId: hero.id,
        planCode: hero.code,
        workoutId: undefined,
      };
    }
    if (isStrictUser) {
      const safeFirst = filteredPlans[0];
      return {
        title: safeFirst?.name || `${displayNameUpper}'s Health-Safe Plan`,
        desc: personalizedData?.filterProfile?.coachingSummary || 'Filtered strictly for your saved health condition & joint profile.',
        planId: safeFirst?.id,
        planCode: safeFirst?.code,
        workoutId: undefined,
      };
    }
    const goalKey = String(personalizedData?.filterProfile?.goal || profile.goal || 'keep_fit').toLowerCase();
    const match = workouts.find((w) => {
      const n = String(w.name).toLowerCase();
      if (goalKey.includes('muscle')) return /arm|chest|strength|upper|abs/.test(n) && !/man boobs|fat/.test(n);
      if (goalKey.includes('lose')) return /burn|fat|belly|cardio|full/.test(n);
      return true;
    }) || workouts[0];
    return {
      title: match?.name || 'Personalized Strength & Conditioning',
      desc: match?.description || 'Tailored to your body goals and health answers.',
      workoutId: match?.id,
      planCode: match?.planCode,
    };
  }, [personalizedData, profile.goal, workouts, isStrictUser, filteredPlans, displayNameUpper]);

  const pickColumns = useMemo(() => {
    const dbPicks: any[] = Array.isArray(personalizedData?.sections?.picksForYou)
      ? personalizedData.sections.picksForYou
      : [];
    const list = dbPicks.length > 0
      ? dbPicks.slice(0, 4).map((p: any) => ({
        title: p.name,
        meta: `${p.minutes || 12} min · ${p.level || 'Matched'}`,
        locked: !!p.isPro && !isPro,
        onPress: () => (!!p.isPro && !isPro) ? nav.navigate('Pro') : nav.navigate('WorkoutDetail', { planId: p.id, planCode: p.code }),
      }))
      : !isStrictUser && workouts.length > 0
        ? workouts.slice(0, 4).map((w) => ({
          title: w.name,
          meta: `${w.minutes || Math.round((w.durationSec || 900) / 60)} min · ${w.levelLabel || 'Beginner'}`,
          locked: w.lock === '1_1' && !isPro,
          onPress: () => nav.navigate('WorkoutDetail', { workoutId: w.id, planCode: w.planCode || undefined }),
        }))
        : !isStrictUser
          ? PICKS_DEFAULT.map((it) => ({
            title: it.title,
            meta: it.meta,
            locked: false,
            onPress: () => openWorkoutOrCatalog(nav, it.title, it.category),
          }))
          : [];
    const cols: Array<typeof list> = [];
    for (let i = 0; i < list.length; i += 2) cols.push(list.slice(i, i + 2));
    return cols;
  }, [personalizedData?.sections?.picksForYou, workouts, isPro, nav, isStrictUser]);

  const fastColumns = useMemo(() => {
    const dbFast: any[] = Array.isArray(personalizedData?.sections?.fastWorkouts)
      ? personalizedData.sections.fastWorkouts
      : [];
    const fast = workouts.filter((w) => Number(w.minutes || 99) <= 14);
    const list = dbFast.length > 0
      ? dbFast.slice(0, 4).map((p: any) => ({
        title: p.name,
        meta: `${p.minutes || 10} min · ${p.level || 'Matched'}`,
        locked: !!p.isPro && !isPro,
        onPress: () => (!!p.isPro && !isPro) ? nav.navigate('Pro') : nav.navigate('WorkoutDetail', { planId: p.id, planCode: p.code }),
      }))
      : !isStrictUser && fast.length > 0
        ? fast.slice(0, 4).map((w) => ({
          title: w.name,
          meta: `${w.minutes || 7} min · ${w.levelLabel || 'Intermediate'}`,
          locked: w.lock === '1_1' && !isPro,
          onPress: () => nav.navigate('WorkoutDetail', { workoutId: w.id, planCode: w.planCode || undefined }),
        }))
        : !isStrictUser
          ? FAST_DEFAULT.map((it) => ({
            title: it.title,
            meta: it.meta,
            locked: false,
            onPress: () => openWorkoutOrCatalog(nav, it.title, it.category),
          }))
          : [];
    const cols: Array<typeof list> = [];
    for (let i = 0; i < list.length; i += 2) cols.push(list.slice(i, i + 2));
    return cols;
  }, [personalizedData?.sections?.fastWorkouts, workouts, isPro, nav, isStrictUser]);

  const starterCards = useMemo(() => {
    const dbBeg: any[] = Array.isArray(personalizedData?.sections?.forBeginners)
      ? personalizedData.sections.forBeginners.filter((p: any) => isPro || !p.isPro)
      : [];
    if (dbBeg.length) {
      return dbBeg.slice(0, 4).map((p: any, idx: number) => ({
        title: p.name,
        category: p.category || '',
        planId: p.id,
        planCode: p.code,
        image: coverForTitle(p.name, idx),
      }));
    }
    if (isStrictUser) return [];
    return BEGINNERS_CARDS.filter((c) => isExerciseSafeForHealth(c.title, activePains, bmiProfile.category, activeHealthList));
  }, [personalizedData?.sections?.forBeginners, isPro, activePains, activeHealthList, bmiProfile.category, isStrictUser]);

  const challengeCards = useMemo(() => {
    const dbCh: any[] = Array.isArray(personalizedData?.sections?.challenges)
      ? personalizedData.sections.challenges.filter((p: any) => isPro || !p.isPro)
      : [];
    if (dbCh.length) {
      return dbCh.slice(0, 4).map((p: any, idx: number) => ({
        title: p.name,
        category: p.category || 'challenge',
        planId: p.id,
        planCode: p.code,
        proOnly: !!p.isPro,
        image: coverForTitle(p.name, idx),
      }));
    }
    if (isStrictUser) return [];
    return CHALLENGE_CARDS.filter((c) => (isPro || !c.proOnly) && isExerciseSafeForHealth(c.title, activePains, bmiProfile.category, activeHealthList));
  }, [personalizedData?.sections?.challenges, isPro, activePains, activeHealthList, bmiProfile.category, isStrictUser]);

  const stretchColumns = useMemo(() => {
    const dbStretch: any[] = Array.isArray(personalizedData?.sections?.stretchPlans)
      ? personalizedData.sections.stretchPlans
      : [];
    const source = dbStretch.length
      ? dbStretch.map((p: any, idx: number) => ({
        title: p.name,
        category: 'stretch',
        planId: p.id,
        planCode: p.code,
        image: coverForTitle(p.name, idx),
      }))
      : isStrictUser
        ? []
        : STRETCH_ITEMS.filter((it) => isExerciseSafeForHealth(it.title, activePains, bmiProfile.category, activeHealthList));
    const cols: Array<any[]> = [];
    for (let i = 0; i < source.length; i += 2) cols.push(source.slice(i, i + 2));
    return cols;
  }, [personalizedData?.sections?.stretchPlans, activePains, activeHealthList, bmiProfile.category, isStrictUser]);

  const visibleFocusTiles = useMemo(() => {
    const userFocus: string[] = Array.isArray(personalizedData?.filterProfile?.focusAreas) && personalizedData.filterProfile.focusAreas.length
      ? personalizedData.filterProfile.focusAreas
      : (profile.focusAreas || []);
    if (!userFocus.length) return BODY_FOCUS_GRID;
    const normList = userFocus.map((f) => String(f).toLowerCase());
    const scored = [...BODY_FOCUS_GRID].sort((a, b) => {
      const aHit = normList.some((f) => f.includes(a.area) || a.label.toLowerCase().includes(f)) ? 1 : 0;
      const bHit = normList.some((f) => f.includes(b.area) || b.label.toLowerCase().includes(f)) ? 1 : 0;
      return bHit - aHit;
    });
    return scored;
  }, [personalizedData?.filterProfile?.focusAreas, profile.focusAreas]);

  const clearFilters = () => {
    setCategory('');
    setLevel('all');
    setMinMinutes(0);
    setSearch('');
    setSearchOpen(false);
  };

  const applyBodyTile = (cat: string) => {
    setCategory(cat);
    setLevel('all');
    setMinMinutes(0);
    scrollRef.current?.scrollTo({ y: 0, animated: true });
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
      >
        <ScreenEnter>
          {/* Header: DISCOVER + Search & History icons */}
          <View style={styles.topBar}>
            <Text style={styles.headerTitle}>DISCOVER</Text>
            <View style={styles.topIcons}>
              <TouchableOpacity
                onPress={() => setSearchOpen((v) => !v)}
                style={styles.topIconBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="search" size={22} color={searchOpen || isFiltering ? '#EF4444' : '#FFFFFF'} />
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => nav.navigate('Progress')}
                style={styles.topIconBtn}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Icon name="clock" size={22} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          </View>

          {/* Toggleable Search & Filter Tray */}
          {(searchOpen || isFiltering) && (
            <View style={styles.filterTray}>
              <View style={styles.searchPill}>
                <Icon name="search" size={17} color="#71717A" />
                <TextInput
                  style={styles.searchInput}
                  placeholder="Search workouts or pain needs (knee, back, fat)"
                  placeholderTextColor="#71717A"
                  value={search}
                  onChangeText={setSearch}
                  returnKeyType="search"
                />
                {!!search && (
                  <TouchableOpacity onPress={() => setSearch('')}>
                    <Icon name="close" size={16} color="#71717A" />
                  </TouchableOpacity>
                )}
              </View>

              <View style={styles.healthRow}>
                <TouchableOpacity
                  onPress={() => {
                    if (!isStrictUser) setHealthSafeOnly((v) => !v);
                  }}
                  style={[styles.healthPill, (healthSafeOnly || isStrictUser) && styles.healthPillOn]}
                >
                  <Icon name="heartPulse" size={13} color={(healthSafeOnly || isStrictUser) ? '#FFFFFF' : '#EF4444'} />
                  <Text style={[styles.healthPillText, (healthSafeOnly || isStrictUser) && { color: '#FFFFFF' }]}>
                    {isStrictUser
                      ? `Locked to ${displayNameUpper}'s Health Profile`
                      : (healthSafeOnly ? 'Health-Safe Only' : 'Filter by Health Profile')}
                  </Text>
                </TouchableOpacity>
                {isFiltering && (
                  <TouchableOpacity onPress={clearFilters} style={styles.clearBtn}>
                    <Text style={styles.clearBtnText}>Clear all</Text>
                  </TouchableOpacity>
                )}
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsScroll}>
                {CATEGORIES.map((c) => (
                  <TouchableOpacity
                    key={c.key}
                    onPress={() => setCategory(c.key)}
                    style={[styles.chip, category === c.key && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, category === c.key && styles.chipTextOn]}>{c.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsScroll}>
                {(isPro ? LEVELS : LEVELS.filter((l) => l.key !== 'pro')).map((l) => (
                  <TouchableOpacity
                    key={l.key}
                    onPress={() => setLevel(l.key)}
                    style={[styles.chip, level === l.key && styles.chipOn]}
                  >
                    <Text style={[styles.chipText, level === l.key && styles.chipTextOn]}>{l.label}</Text>
                  </TouchableOpacity>
                ))}
                <TouchableOpacity
                  onPress={() => setMinMinutes(minMinutes >= 15 ? 0 : 15)}
                  style={[styles.chip, minMinutes >= 15 && styles.chipOn]}
                >
                  <Text style={[styles.chipText, minMinutes >= 15 && styles.chipTextOn]}>&gt;15 mins</Text>
                </TouchableOpacity>
              </ScrollView>
            </View>
          )}

          {/* Setup Prompt when signed-in user hasn't saved health conditions / AI intake yet */}
          {isStrictUser && personalizedData && !hasSavedProfile ? (
            <View style={styles.emptyWrap}>
              <Icon name="heartPulse" size={34} color="#EF4444" />
              <Text style={styles.resultsHeading}>HEALTH PROFILE REQUIRED</Text>
              <Text style={[styles.emptyText, { textAlign: 'center', paddingHorizontal: 24 }]}>
                Add your health conditions and goals so Discover shows only workouts matched and safe for {displayNameUpper}.
              </Text>
              <TouchableOpacity style={styles.showMoreBtn} onPress={() => nav.navigate('Home')}>
                <Text style={styles.showMoreText}>Set Health Profile on Home</Text>
              </TouchableOpacity>
            </View>
          ) : isFiltering ? (
            <View style={styles.resultsWrap}>
              <Text style={styles.resultsHeading}>
                {filteredPlans.length} Workout{filteredPlans.length === 1 ? '' : 's'}
                {(activePains.length || activeHealthList.length) && (healthSafeOnly || isStrictUser)
                  ? ` · Filtered for ${[...activeHealthList, ...activePains].join(', ')}`
                  : ''}
              </Text>
              {(showAllPlans ? filteredPlans : filteredPlans.slice(0, 24)).map((p, idx) => {
                const lockedPlan = !!p.is_pro && !isPro;
                return (
                  <TouchableOpacity
                    key={p.id}
                    style={styles.filteredRowCard}
                    onPress={() => lockedPlan ? nav.navigate('Pro') : nav.navigate('WorkoutDetail', { planId: p.id, planCode: p.code })}
                  >
                    <Image source={coverForTitle(p.name, idx)} style={styles.listThumb} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.listTitle} numberOfLines={1}>{p.name}</Text>
                      <Text style={styles.listMeta}>
                        {formatPlanMinutes(p.duration_sec, 10)} min · {LEVEL_NAMES[Number(p.level)] || 'Beginner'}
                      </Text>
                    </View>
                    {lockedPlan ? (
                      <View style={styles.proLockPill}>
                        <Icon name="lock" size={11} color="#F59E0B" />
                        <Text style={styles.proLockText}>PRO</Text>
                      </View>
                    ) : (
                      <View style={styles.circleArrow}><Icon name="arrowRight" size={13} color="#FFFFFF" /></View>
                    )}
                  </TouchableOpacity>
                );
              })}
              {!showAllPlans && filteredPlans.length > 24 && (
                <TouchableOpacity style={styles.showMoreBtn} onPress={() => setShowAllPlans(true)}>
                  <Text style={styles.showMoreText}>Show all {filteredPlans.length} workouts</Text>
                </TouchableOpacity>
              )}
              {!filteredPlans.length && (
                <View style={styles.emptyWrap}>
                  <Icon name="search" size={32} color="#9CA3AF" />
                  <Text style={styles.emptyText}>No workouts matched those filters.</Text>
                  <TouchableOpacity style={styles.showMoreBtn} onPress={clearFilters}>
                    <Text style={styles.showMoreText}>Reset filters</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : (
            <>
              {/* 1. User-Personalized AI Filter Hero Banner & Discover Summary */}
              {!!personalizedData?.filterProfile && (
                <View style={styles.aiFilterBanner}>
                  <View style={styles.aiFilterTop}>
                    <Icon name="flame" size={14} color="#EF4444" />
                    <Text style={styles.aiFilterKicker}>
                      FILTERED FOR {displayNameUpper}{isPro ? ' · V_BUILD_PRO UNLOCKED' : ' · FREE PLAN'}
                    </Text>
                  </View>
                  <Text style={styles.aiFilterHeadline}>{personalizedData.filterProfile.headline}</Text>
                  <Text style={styles.aiFilterSub} numberOfLines={2}>
                    {personalizedData.filterProfile.coachingSummary}
                    {!isPro && Number(personalizedData?.proLockedCount || 0) > 0
                      ? ` (${personalizedData.proLockedCount} extra health-safe PRO workouts unlock after payment)`
                      : ''}
                  </Text>
                </View>
              )}

              <TouchableOpacity
                activeOpacity={0.92}
                style={styles.heroCard}
                onPress={() => {
                  if (featuredTop.workoutId) {
                    nav.navigate('WorkoutDetail', { workoutId: featuredTop.workoutId, planCode: featuredTop.planCode || undefined });
                  } else if ((featuredTop as any).planId) {
                    nav.navigate('WorkoutDetail', { planId: (featuredTop as any).planId, planCode: featuredTop.planCode || undefined });
                  } else {
                    openWorkoutOrCatalog(nav, featuredTop.title, 'hiit');
                  }
                }}
              >
                <Image source={WORKOUT_COVERS.chest} resizeMode="cover" style={styles.fullImg} />
                <PhotoScrim direction="bottom" maxOpacity={0.82} />
                <View style={styles.heroOverlayBody}>
                  <Text style={styles.heroBannerTitle} numberOfLines={2}>{featuredTop.title}</Text>
                  <Text style={styles.heroBannerDesc} numberOfLines={2}>{featuredTop.desc}</Text>
                </View>
              </TouchableOpacity>

              {/* 2. Picks for you */}
              {!!pickColumns.length && (
                <>
                  <Text style={styles.sectionTitle}>Picks for you</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peekColsWrap}>
                    {pickColumns.map((col, ci) => (
                      <View key={ci} style={styles.peekCol}>
                        {col.map((it, ri) => (
                          <TouchableOpacity key={`${it.title}-${ri}`} style={styles.listRow} onPress={it.onPress}>
                            <Image source={coverForTitle(it.title, ci * 2 + ri)} style={styles.listThumb} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.listTitle} numberOfLines={2}>{it.title}</Text>
                              <Text style={styles.listMeta}>{it.meta}</Text>
                            </View>
                            {it.locked && (
                              <View style={styles.proLockPill}>
                                <Icon name="lock" size={10} color="#F59E0B" />
                                <Text style={styles.proLockText}>PRO</Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        ))}
                      </View>
                    ))}
                  </ScrollView>
                </>
              )}

              {/* 3. Wide Lifestyle Banner ("Stay active, stay in shape") */}
              <TouchableOpacity
                activeOpacity={0.92}
                style={styles.lifestyleBanner}
                onPress={() => { setCategory('keep_fit'); setLevel('all'); setMinMinutes(0); }}
              >
                <Image source={WORKOUT_COVERS.discover2} resizeMode="cover" style={styles.fullImg} />
                <PhotoScrim direction="left" color="#8B0710" maxOpacity={0.9} />
                <View style={styles.lifestyleCopy}>
                  <Text style={styles.lifestyleTitle}>Stay active,{'\n'}stay in shape</Text>
                  <Text style={styles.lifestyleSub}>Health-matched routines</Text>
                </View>
              </TouchableOpacity>

              {/* 4. Matched Starter Plans (Per-User Filtered) */}
              {!!starterCards.length && (
                <>
                  <Text style={styles.sectionTitle}>For beginners</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.squareCarousel}>
                    {starterCards.map((card: any) => (
                      <TouchableOpacity
                        key={card.title}
                        activeOpacity={0.92}
                        style={styles.squareCard}
                        onPress={() => card.planId
                          ? nav.navigate('WorkoutDetail', { planId: card.planId, planCode: card.planCode })
                          : openWorkoutOrCatalog(nav, card.title, card.category)}
                      >
                        <Image source={card.image} resizeMode="cover" style={styles.fullImg} />
                        <PhotoScrim direction="bottom" maxOpacity={0.8} />
                        <Text style={styles.squareCardTitle} numberOfLines={2}>{card.title}</Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </>
              )}

              {/* 5. Fast workout */}
              {!!fastColumns.length && (
                <>
                  <Text style={styles.sectionTitle}>Fast workout</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.peekColsWrap}>
                    {fastColumns.map((col, ci) => (
                      <View key={ci} style={styles.peekCol}>
                        {col.map((it, ri) => (
                          <TouchableOpacity key={`${it.title}-${ri}`} style={styles.listRow} onPress={it.onPress}>
                            <Image source={coverForTitle(it.title, ci * 2 + ri + 3)} style={styles.listThumb} />
                            <View style={{ flex: 1 }}>
                              <Text style={styles.listTitle} numberOfLines={2}>{it.title}</Text>
                              <Text style={styles.listMeta}>{it.meta}</Text>
                            </View>
                            {it.locked && (
                              <View style={styles.proLockPill}>
                                <Icon name="lock" size={10} color="#F59E0B" />
                                <Text style={styles.proLockText}>PRO</Text>
                              </View>
                            )}
                          </TouchableOpacity>
                        ))}
                      </View>
                    ))}
                  </ScrollView>
                </>
              )}

              {/* 6. Challenge (Filtered for User's Goal) */}
              {!!challengeCards.length && (
                <>
                  <Text style={styles.sectionTitle}>Challenge</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.squareCarousel}>
                    {challengeCards.map((card: any) => {
                      const lockedCard = !!card.proOnly && !isPro;
                      return (
                        <TouchableOpacity
                          key={card.title}
                          activeOpacity={0.92}
                          style={styles.squareCard}
                          onPress={() => lockedCard
                            ? nav.navigate('Pro')
                            : card.planId
                              ? nav.navigate('WorkoutDetail', { planId: card.planId, planCode: card.planCode })
                              : openWorkoutOrCatalog(nav, card.title, card.category)}
                        >
                          <Image source={card.image} resizeMode="cover" style={styles.fullImg} />
                          <PhotoScrim direction="bottom" maxOpacity={0.8} />
                          {lockedCard && (
                            <View style={styles.squareLockPill}>
                              <Icon name="lock" size={11} color="#F59E0B" />
                              <Text style={styles.proLockText}>V_BUILD_PRO</Text>
                            </View>
                          )}
                          <Text style={styles.squareCardTitle} numberOfLines={2}>{card.title}</Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {/* 7. With Equipment */}
              <Text style={styles.sectionTitle}>With Equipment</Text>
              <TouchableOpacity
                activeOpacity={0.92}
                style={styles.equipBanner}
                onPress={() => isPro ? (setCategory('equipment'), setLevel('all'), setMinMinutes(0)) : nav.navigate('Pro')}
              >
                <Image source={WORKOUT_COVERS.arm} resizeMode="cover" style={styles.fullImg} />
                <PhotoScrim direction="bottom" maxOpacity={0.82} />
                {!isPro && (
                  <View style={styles.squareLockPill}>
                    <Icon name="lock" size={11} color="#4B2E00" />
                    <Text style={styles.proLockText}>V_BUILD_PRO</Text>
                  </View>
                )}
                <View style={styles.equipBottom}>
                  <Text style={styles.equipDesc}>
                    Boost your results with added resistance for faster, better gains.
                  </Text>
                  <View style={styles.equipBtn}>
                    <Text style={styles.equipBtnText}>{isPro ? "Let's Go!" : 'Unlock PRO'}</Text>
                    <Icon name={isPro ? 'arrowRight' : 'lock'} size={14} color="#FFFFFF" />
                  </View>
                </View>
              </TouchableOpacity>

              {/* 8. Stretch */}
              {!!stretchColumns.length && (
                <>
                  <Text style={styles.sectionTitle}>Stretch</Text>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.stretchCols}>
                    {stretchColumns.map((col, ci) => (
                      <View key={ci} style={styles.stretchCol}>
                        {col.map((it: any) => (
                          <TouchableOpacity
                            key={it.title}
                            activeOpacity={0.9}
                            style={styles.stretchItem}
                            onPress={() => it.planId
                              ? nav.navigate('WorkoutDetail', { planId: it.planId, planCode: it.planCode })
                              : openWorkoutOrCatalog(nav, it.title, it.category)}
                          >
                            <Image source={it.image} resizeMode="cover" style={styles.stretchImg} />
                            <Text style={styles.stretchCaption} numberOfLines={1}>{it.title}</Text>
                          </TouchableOpacity>
                        ))}
                      </View>
                    ))}
                  </ScrollView>
                </>
              )}

              {/* 9. Body focus Grid (Prioritized for User's Focus) */}
              <Text style={styles.sectionTitle}>Body focus</Text>
              <View style={styles.bodyFocusGrid}>
                {visibleFocusTiles.map((tile) => (
                  <TouchableOpacity
                    key={tile.label}
                    activeOpacity={0.9}
                    style={styles.bodyFocusTile}
                    onPress={() => applyBodyTile(tile.category)}
                  >
                    <View style={styles.bodyFocusGraphicWrap}>
                      <BodyFocusGraphic area={tile.area} />
                    </View>
                    <Text style={styles.bodyFocusLabel}>{tile.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            </>
          )}

          <View style={{ height: 32 }} />
        </ScreenEnter>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  scroll: { paddingBottom: 30 },

  topBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14,
  },
  headerTitle: { fontSize: 22, fontWeight: '900', color: '#EF4444', letterSpacing: -0.3 },
  topIcons: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  topIconBtn: { padding: 4 },

  filterTray: { paddingBottom: 8 },
  searchPill: {
    flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 18,
    backgroundColor: '#121216', borderRadius: 999, paddingHorizontal: 16, height: 44,
    borderWidth: 1, borderColor: '#23232C',
  },
  searchInput: {
    flex: 1, fontSize: 13, color: '#FFFFFF',
    height: '100%', paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center',
  },
  healthRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 18, marginTop: 10,
  },
  healthPill: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6,
  },
  healthPillOn: { backgroundColor: '#E50914', borderColor: '#EF4444' },
  healthPillText: { fontSize: 11, fontWeight: '800', color: '#EF4444' },
  clearBtn: { paddingHorizontal: 10, paddingVertical: 5 },
  clearBtnText: { fontSize: 12, fontWeight: '700', color: '#EF4444' },
  chipsScroll: { paddingHorizontal: 18, gap: 8, paddingTop: 10 },
  chip: {
    paddingHorizontal: 15, height: 34, borderRadius: 999, backgroundColor: '#121216',
    alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: '#23232C',
  },
  chipOn: { backgroundColor: '#260B0E', borderWidth: 1.5, borderColor: '#EF4444' },
  chipText: { fontSize: 12, fontWeight: '700', color: '#A1A1AA' },
  chipTextOn: { color: '#EF4444', fontWeight: '800' },

  resultsWrap: { paddingHorizontal: 18, paddingTop: 12, gap: 12 },
  resultsHeading: { fontSize: 13, fontWeight: '800', color: '#EF4444' },
  filteredRowCard: {
    flexDirection: 'row', alignItems: 'center', gap: 12,
    backgroundColor: '#121216', borderRadius: 16, padding: 10, borderWidth: 1, borderColor: '#23232C',
  },
  circleArrow: {
    width: 26, height: 26, borderRadius: 13, backgroundColor: '#E50914', alignItems: 'center', justifyContent: 'center',
  },
  showMoreBtn: {
    alignItems: 'center', paddingVertical: 12, backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', borderRadius: 999, marginTop: 6,
  },
  showMoreText: { fontSize: 13, fontWeight: '800', color: '#EF4444' },
  emptyWrap: { alignItems: 'center', paddingVertical: 48, gap: 10 },
  emptyText: { fontSize: 14, color: '#A1A1AA', fontWeight: '600' },

  fullImg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%' },
  heroCard: {
    marginHorizontal: 18, height: 188, borderRadius: 18, overflow: 'hidden',
    backgroundColor: '#141418', borderWidth: 1, borderColor: '#3A1115', justifyContent: 'flex-end',
  },
  heroOverlayBody: { padding: 18, zIndex: 2 },
  heroBannerTitle: { fontSize: 22, fontWeight: '900', color: '#FFFFFF', lineHeight: 27, maxWidth: '82%' },
  heroBannerDesc: { fontSize: 12, color: 'rgba(255,255,255,0.9)', marginTop: 8, lineHeight: 17 },

  sectionTitle: {
    fontSize: 19, fontWeight: '800', color: '#EF4444', letterSpacing: -0.3,
    paddingHorizontal: 18, marginTop: 24, marginBottom: 12,
  },

  peekColsWrap: { paddingLeft: 18, paddingRight: 10, gap: 18 },
  peekCol: { width: PEEK_COL_W, gap: 14 },
  listRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  listThumb: {
    width: 74, height: 74, borderRadius: 14, backgroundColor: '#1A1A22',
    borderWidth: 1, borderColor: '#262630',
  },
  listTitle: { fontSize: 15, fontWeight: '700', color: '#FFFFFF', lineHeight: 20 },
  listMeta: { fontSize: 12, color: '#A1A1AA', fontWeight: '500', marginTop: 4 },

  lifestyleBanner: {
    marginHorizontal: 18, marginTop: 22, height: 148, borderRadius: 18,
    overflow: 'hidden', backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A', justifyContent: 'center',
  },
  lifestyleCopy: { paddingHorizontal: 20, zIndex: 2 },
  lifestyleTitle: { fontSize: 22, fontWeight: '900', color: '#FFFFFF', lineHeight: 27 },
  lifestyleSub: { fontSize: 13, color: 'rgba(255,255,255,0.92)', fontWeight: '600', marginTop: 8 },

  squareCarousel: { paddingLeft: 18, paddingRight: 10, gap: 12 },
  squareCard: {
    width: 158, height: 158, borderRadius: 16, overflow: 'hidden',
    backgroundColor: '#141418', borderWidth: 1, borderColor: '#3A1115', justifyContent: 'flex-end',
  },
  squareCardTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', padding: 12, lineHeight: 19, zIndex: 2 },
  squareLockPill: {
    position: 'absolute', top: 10, right: 10, flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#0A0A0D', borderWidth: 1, borderColor: '#F59E0B', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 4, zIndex: 3,
  },
  proLockPill: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#0A0A0D', borderWidth: 1, borderColor: '#F59E0B', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4,
  },
  proLockText: { fontSize: 10, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.3 },

  equipBanner: {
    marginHorizontal: 18, height: 182, borderRadius: 18, overflow: 'hidden',
    backgroundColor: '#141418', borderWidth: 1, borderColor: '#3A1115', justifyContent: 'flex-end',
  },
  equipBottom: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, padding: 16, zIndex: 2 },
  equipDesc: { flex: 1, color: '#FFFFFF', fontSize: 13, fontWeight: '700', lineHeight: 18 },
  equipBtn: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: '#E50914', borderRadius: 999, paddingHorizontal: 16, paddingVertical: 10,
  },
  equipBtnText: { fontSize: 13, fontWeight: '900', color: '#FFFFFF' },

  stretchCols: { paddingLeft: 18, paddingRight: 10, gap: 14 },
  stretchCol: { width: 168, gap: 16 },
  stretchItem: { gap: 7 },
  stretchImg: { width: 168, height: 104, borderRadius: 14, backgroundColor: '#1A1A22', borderWidth: 1, borderColor: '#262630' },
  stretchCaption: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },

  bodyFocusGrid: {
    flexDirection: 'row', flexWrap: 'wrap', gap: 12, paddingHorizontal: 18,
  },
  bodyFocusTile: {
    width: '48%', height: 126, borderRadius: 16, backgroundColor: '#141418', borderWidth: 1, borderColor: '#3A1115',
    padding: 14, justifyContent: 'flex-end', position: 'relative', overflow: 'hidden',
  },
  bodyFocusGraphicWrap: { position: 'absolute', top: 14, right: 12 },
  bodyFocusLabel: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
  aiFilterBanner: {
    marginHorizontal: 18,
    marginBottom: 14,
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#190A0C',
    borderWidth: 1,
    borderColor: '#52141A',
  },
  aiFilterTop: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  aiFilterKicker: { color: '#EF4444', fontSize: 10, fontWeight: '900', letterSpacing: 1 },
  aiFilterHeadline: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
  aiFilterSub: { color: '#FCA5A5', fontSize: 12, marginTop: 4, lineHeight: 17 },
});
