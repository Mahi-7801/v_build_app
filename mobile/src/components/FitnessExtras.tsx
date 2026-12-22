import React, { useEffect, useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, TextInput, Linking, Alert, Share, Platform,
} from 'react-native';
import { Text } from './LocalizedText';
import { Icon, IconName } from './Icon';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { useNavigation } from '@react-navigation/native';
import { useAppStore } from '../store/useAppStore';
import { CalendarModal } from './CalendarModal';
import { exploreApi, plansApi } from '../api/client';
import {
  BODY_FOCUS_AREAS, BODY_FOCUS_WORKOUTS, CHALLENGE_FILTERS, CHALLENGES,
  CHALLENGE_TABS, DISCOVER_SECTIONS, JUST_FOR_YOU, POPULAR_GOALS, QUICK_ACTIONS,
  RECOMMENDED, STRETCH_WORKOUTS, type SampleWorkout,
} from '../data/fitnessCatalog';
import { normalizeCategory } from '../data/workoutFilters';
import { computeBmiProfile } from '../utils/bmiPlan';
import { filterWorkoutsForHealth } from '../utils/healthFilter';

let catalogMatchCache: { workouts: any[]; plans: any[]; at: number; ver: number } | null = null;
async function ensureCatalogLookup(ver: number, lang: string) {
  if (catalogMatchCache && catalogMatchCache.ver === ver && Date.now() - catalogMatchCache.at < 120_000) {
    return catalogMatchCache;
  }
  const [expRes, planRes] = await Promise.allSettled([
    exploreApi.all(lang),
    plansApi.list({ limit: 250 }),
  ]);
  const workouts = expRes.status === 'fulfilled' ? (expRes.value.data?.workouts || []) : [];
  const plans = planRes.status === 'fulfilled' ? (planRes.value.data?.items || []) : [];
  catalogMatchCache = { workouts, plans, at: Date.now(), ver };
  return catalogMatchCache;
}

const normTitle = (s: string) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const TITLE_PLAN_CODE_ALIASES: Record<string, string> = {
  'morning warm up': 'morning_warm_up',
  'desk break stretch': 'neck_shoulder_relief',
  'evening wind down': 'sleepy_time_stretching',
  'daily step booster': 'stay_in_shape_home',
  'beginner full body': 'full_body_fat_burn_daily',
  'first workout ever': 'full_body_low_impact',
  'beginner abs': 'd_ab_1',
  'beginner chest': 'chest_beginner_home',
  'quick hiit burn': 'hiit_7_min_fat_burn',
  'express full body': '7__4_beginner',
  '7 min classic': '7__4_beginner',
  '10 min abs': 'abs_7_min_classic',
  '7x4 challenge': '7__4_beginner',
  'lose weight for men': 'fat_burn_low_impact_16',
  'six pack challenge': 'abs_7_min_classic',
  'forearm beginner': 'arm_bicep_tricep_burn',
  'forearm intermediate': 'd_ar_2',
  'forearm advanced': 'd_ar_3',
  'butt beginner': 'seven_min_butt',
  'butt intermediate': 'butt_blaster_challenge',
  'butt advanced': 'd_le_3',
  'full body reset': 'intermediate_low_impact_flow',
  'grow taller foundation': 'full_body_stretching',
  'flat belly challenge': 'belly_fat_hiit_beg',
  'bigger chest arms': 'd_ch_2',
  'dumbbell mass builder': 'dumbbell_workout_home',
  'powerful legs': 'd_le_2',
  'bodyweight mastery': '7__4_intermediate',
  'core pelvic strength': 'stamina_core_pelvic',
  '7 day full body reset': 'full_body_fat_burn_daily',
  'dumbbell workout at home': 'dumbbell_workout_home',
  'chair leg workout': 'leg_no_jumping',
};

export async function openWorkoutOrCatalog(nav: any, title: string, fallbackCategory?: string) {
  try {
    const { lang, catalogVersion } = useAppStore.getState();
    const { workouts, plans } = await ensureCatalogLookup(catalogVersion, lang);
    const needle = normTitle(title);

    // 1. Check explicit heading-to-plan alias so curated card titles always open distinct plans
    const aliasCode = TITLE_PLAN_CODE_ALIASES[needle];
    if (aliasCode) {
      const aliasPlan = plans.find((p: any) => String(p.code || '').toLowerCase() === aliasCode);
      if (aliasPlan) {
        nav.navigate('WorkoutDetail', { planId: aliasPlan.id, planCode: aliasPlan.code });
        return;
      }
      const aliasWork = workouts.find((w: any) => String(w.planCode || '').toLowerCase() === aliasCode);
      if (aliasWork) {
        nav.navigate('WorkoutDetail', { workoutId: aliasWork.id, planCode: aliasWork.planCode });
        return;
      }
    }

    // 2. Prefer exact normalized title match across BOTH workouts and plans before partial matching
    const exactW = workouts.find((w: any) => normTitle(w.name) === needle);
    if (exactW) {
      nav.navigate('WorkoutDetail', { workoutId: exactW.id, planCode: exactW.planCode || undefined });
      return;
    }
    const exactP = plans.find((p: any) => normTitle(p.name) === needle);
    if (exactP) {
      nav.navigate('WorkoutDetail', { planId: exactP.id, planCode: exactP.code });
      return;
    }

    // 3. Word-level similarity scoring across plans & workouts
    const titleWords = new Set(needle.split(/\s+/).filter((w) => w.length >= 2));
    const tokenScore = (candName: string) => {
      const cWords = normTitle(candName).split(/\s+/).filter((w) => w.length >= 2);
      if (!cWords.length || !titleWords.size) return 0;
      let hits = 0;
      for (const cw of cWords) if (titleWords.has(cw)) hits++;
      return (hits * 2) / (cWords.length + titleWords.size);
    };
    let bestW: any = null;
    let bestWScore = 0;
    for (const w of workouts) {
      const s = tokenScore(w.name);
      if (s > bestWScore) { bestWScore = s; bestW = w; }
    }
    let bestP: any = null;
    let bestPScore = 0;
    for (const p of plans) {
      const s = tokenScore(p.name);
      if (s > bestPScore) { bestPScore = s; bestP = p; }
    }
    if (bestP && bestPScore >= 0.45 && bestPScore >= bestWScore) {
      nav.navigate('WorkoutDetail', { planId: bestP.id, planCode: bestP.code });
      return;
    }
    if (bestW && bestWScore >= 0.45) {
      nav.navigate('WorkoutDetail', { workoutId: bestW.id, planCode: bestW.planCode || undefined });
      return;
    }

    const matchW = workouts.find((w: any) => normTitle(w.name).includes(needle) || needle.includes(normTitle(w.name)));
    if (matchW) {
      nav.navigate('WorkoutDetail', { workoutId: matchW.id, planCode: matchW.planCode || undefined });
      return;
    }
    const matchP = plans.find((p: any) => normTitle(p.name).includes(needle) || needle.includes(normTitle(p.name)));
    if (matchP) {
      nav.navigate('WorkoutDetail', { planId: matchP.id, planCode: matchP.code });
      return;
    }

    // 4. Last-resort category fallback distributed deterministically by title hash so distinct headings don't all hit plans[0]
    if (fallbackCategory) {
      const targetCat = normalizeCategory(fallbackCategory);
      const catPool = plans.filter((p: any) => normalizeCategory(p.category || '') === targetCat);
      if (catPool.length) {
        let h = 0;
        for (let i = 0; i < needle.length; i++) h = (h * 31 + needle.charCodeAt(i)) >>> 0;
        const picked = catPool[h % catPool.length];
        nav.navigate('WorkoutDetail', { planId: picked.id, planCode: picked.code });
        return;
      }
    }
  } catch { /* fallback to workouts tab */ }
  openWorkouts(nav, fallbackCategory);
}

const openWorkouts = (nav: any, category?: string) => {
  if (category !== undefined) {
    useAppStore.getState().setWorkoutFilter({ category: normalizeCategory(category), level: 'all' });
  }
  nav.navigate('Workouts');
};

/* ------------------------------------------------------------------------ */
/* Shared bits                                                               */
/* ------------------------------------------------------------------------ */

function Card({ children, style }: { children: React.ReactNode; style?: any }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

function SectionTitle({ title, subtitle, action, onAction }: {
  title: string; subtitle?: string; action?: string; onAction?: () => void;
}) {
  return (
    <View style={styles.sectionHead}>
      <View>
        <Text style={styles.sectionTitle}>{title}</Text>
        {!!subtitle && <Text style={styles.sectionSub}>{subtitle}</Text>}
      </View>
      {!!action && <TouchableOpacity onPress={onAction}><Text style={styles.sectionAction}>{action}</Text></TouchableOpacity>}
    </View>
  );
}

function Pills({ items, selected, onSelect }: {
  items: readonly string[]; selected: string; onSelect: (v: string) => void;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.pills}>
      {items.map((item) => (
        <TouchableOpacity key={item} onPress={() => onSelect(item)}
          style={[styles.pill, selected === item && styles.pillActive]}>
          <Text style={[styles.pillText, selected === item && styles.pillTextActive]}>{item}</Text>
        </TouchableOpacity>
      ))}
    </ScrollView>
  );
}

function WorkoutRows({ items, onPress }: { items: SampleWorkout[]; onPress: (item: SampleWorkout) => void }) {
  if (!items.length) {
    return <Text style={styles.emptyInline}>No workouts match your search.</Text>;
  }
  return (
    <View style={styles.rows}>
      {items.map((item, i) => (
        <TouchableOpacity key={`${item.name}-${i}`} onPress={() => onPress(item)} style={styles.row}>
          <View style={[styles.rowArt, { backgroundColor: i % 2 ? '#1A1A22' : '#260B0E', borderWidth: 1, borderColor: colors.redBorder }]}>
            <Icon name="dumbbell" size={19} color={colors.primaryLight} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.rowTitle} numberOfLines={1}>{item.name}</Text>
            <Text style={styles.rowMeta}>{item.meta}</Text>
          </View>
          {!!item.tag && <View style={styles.tag}><Text style={styles.tagText}>{item.tag}</Text></View>}
          <Icon name="chevron" size={15} color={colors.textMuted} />
        </TouchableOpacity>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------------ */
/* 1. Training home additions                                                */
/* ------------------------------------------------------------------------ */

export function TrainingHomeExtras({ streak = 0 }: { streak?: number }) {
  const nav = useNavigation<any>();
  const profile = useAppStore((s) => s.profile);
  const updateProfile = useAppStore((s) => s.updateProfile);
  const [query, setQuery] = useState('');
  const [calOpen, setCalOpen] = useState(false);
  const weeklyDays = profile.weeklyDays || 3;
  const setWeeklyDays = (next: number) => {
    const clamped = Math.min(7, Math.max(1, next));
    updateProfile({ weeklyDays: clamped }).catch(() => { });
  };
  const [challengeTab, setChallengeTab] = useState<string>('All');
  const [challengeFilter, setChallengeFilter] = useState<string>('Plank');
  const [area, setArea] = useState<string>('Arm');
  const { lang, catalogVersion, settings } = useAppStore();
  const bmiProfile = computeBmiProfile(profile.weightKg || settings?.weight_kg, profile.heightCm || settings?.height_cm);

  useEffect(() => {
    ensureCatalogLookup(catalogVersion, lang).catch(() => { });
  }, [catalogVersion, lang]);

  const match = (items: SampleWorkout[]) => {
    const qFiltered = items.filter((it) =>
      !query.trim() || `${it.name} ${it.meta} ${it.tag || ''}`.toLowerCase().includes(query.trim().toLowerCase()));
    return filterWorkoutsForHealth(qFiltered, {
      concerns: profile.concerns,
      bmiCategory: bmiProfile.category,
      focusAreas: profile.focusAreas,
      maxCount: 3,
    });
  };

  const featured = CHALLENGES.find((c) =>
    (challengeTab === 'All' || c.tab === challengeTab) && c.filter === challengeFilter)
    || CHALLENGES.find((c) => (challengeTab === 'All' || c.tab === challengeTab))
    || CHALLENGES[0];

  return (
    <View style={styles.wrap}>
      {/* Top header bar */}
      <View style={styles.headerBar}>
        <View style={styles.brandRow}>
          <View style={styles.brandMark}><Icon name="dumbbell" size={19} color={colors.white} /></View>
          <View>
            <Text style={styles.brandName}>HOME WORKOUT</Text>
            <Text style={styles.brandSub}>NO EQUIPMENT</Text>
          </View>
        </View>
        <View style={styles.headerBadges}>
          <TouchableOpacity style={styles.badge} onPress={() => nav.navigate('Progress')}>
            <Icon name="flame" size={13} color="#FF8A29" />
            <Text style={styles.badgeText}>{streak}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.badge, styles.badgePlan]} onPress={() => openWorkouts(nav)}>
            <Icon name="calendar" size={13} color={colors.primary} />
            <Text style={[styles.badgeText, { color: colors.primary }]}>Plan</Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* 1. Search */}
      <View style={styles.searchBar}>
        <Icon name="search" size={18} color={colors.textMuted} />
        <TextInput value={query} onChangeText={setQuery} placeholder="Search workouts, plans, exercises"
          placeholderTextColor={colors.textMuted} style={styles.searchInput} returnKeyType="search" />
        {!!query && <TouchableOpacity onPress={() => setQuery('')}><Icon name="close" size={16} color={colors.textMuted} /></TouchableOpacity>}
      </View>
      {!!query && <Text style={styles.searchCount}>Results across workouts, plans and exercises</Text>}

      {/* 2. Weekly goal */}
      <TouchableOpacity style={styles.weeklyCard} onPress={() => setCalOpen(true)} activeOpacity={0.9}>
        <View style={styles.weeklyLeft}>
          <View style={styles.weeklyIcon}><Icon name="target" size={21} color={colors.white} /></View>
          <View>
            <Text style={styles.weeklyKicker}>WEEKLY GOAL</Text>
            <Text style={styles.weeklyTitle}>{weeklyDays} days of training</Text>
            <Text style={styles.weeklySub}>Tap to view & edit your schedule</Text>
          </View>
        </View>
        <View style={styles.stepper}>
          <TouchableOpacity onPress={() => setWeeklyDays(weeklyDays - 1)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Icon name="minus" size={15} color={colors.primary} />
          </TouchableOpacity>
          <Text style={styles.stepperValue}>{weeklyDays}</Text>
          <TouchableOpacity onPress={() => setWeeklyDays(weeklyDays + 1)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Icon name="plus" size={15} color={colors.primary} />
          </TouchableOpacity>
        </View>
      </TouchableOpacity>

      {/* 3. Challenge */}
      <View style={styles.block}>
        <SectionTitle title="Challenge" subtitle="Pick a goal and start day 1" />
        <Pills items={CHALLENGE_TABS} selected={challengeTab} onSelect={setChallengeTab} />
        <Pills items={CHALLENGE_FILTERS} selected={challengeFilter} onSelect={setChallengeFilter} />
        <Card style={styles.challengeCard}>
          <View style={styles.challengeTop}>
            <Text style={styles.challengeCategory}>{featured.category}</Text>
            <View style={styles.durationPill}><Icon name="clock" size={11} color={colors.white} /><Text style={styles.durationText}>{featured.duration}</Text></View>
          </View>
          <Text style={styles.challengeTitle}>{featured.title}</Text>
          <Text style={styles.challengeSub}>Build the habit, one day at a time.</Text>
          <TouchableOpacity style={styles.challengeCta} onPress={() => openWorkoutOrCatalog(nav, featured.title, challengeFilter)}>
            <Text style={styles.challengeCtaText}>START DAY 1</Text>
            <Icon name="chevron" size={15} color={colors.white} />
          </TouchableOpacity>
        </Card>
      </View>

      {/* 4. Body focus */}
      <View style={styles.block}>
        <SectionTitle title="Body Focus" subtitle="Choose a muscle group" />
        <Pills items={BODY_FOCUS_AREAS} selected={area} onSelect={setArea} />
        <WorkoutRows items={match(BODY_FOCUS_WORKOUTS[area] || [])} onPress={(it) => openWorkoutOrCatalog(nav, it.name, area)} />
      </View>

      {/* 5. Quick actions */}
      <View style={styles.block}>
        <SectionTitle title="Quick Actions" subtitle="Jump straight into a workout" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.quickRow}>
          {QUICK_ACTIONS.map((label, i) => {
            const cat = label === 'Stretch' || label === 'Warm-up'
              ? 'stretch'
              : label === 'Burn Fat'
                ? 'hiit'
                : label === 'Keep Fit'
                  ? 'full_body'
                  : (label === 'Build Muscle' || label === 'With equipment')
                    ? 'arms'
                    : '';
            return (
              <TouchableOpacity key={label} onPress={() => openWorkouts(nav, cat)} style={styles.quickChip}>
                <Icon name={(['flame', 'lightning', 'heartPulse', 'smile', 'clock', 'star', 'dumbbell', 'trophy', 'dumbbell'] as IconName[])[i] || 'dumbbell'} size={17} color={colors.primary} />
                <Text style={styles.quickChipText}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>

      {/* 6. Custom workout */}
      <View style={styles.block}>
        <SectionTitle title="Custom Workout" subtitle="Build your own routine" />
        <Card style={styles.customCard}>
          <View style={{ flex: 1 }}>
            <Text style={styles.customTitle}>Create your own</Text>
            <Text style={styles.customSub}>Pick exercises, order them and save.</Text>
          </View>
          <TouchableOpacity style={styles.goButton} onPress={() => nav.navigate('CustomWorkoutBuilder')}>
            <Text style={styles.goText}>Go</Text>
          </TouchableOpacity>
        </Card>
      </View>

      {/* 7-8. Health-curated workout collections (not full dump on Home) */}
      <WorkoutCollection title="Safe Picks For You" subtitle="Filtered by BMI & pain profile" items={match([...RECOMMENDED, ...JUST_FOR_YOU])} fallbackCategory="full_body" nav={nav} />
      <WorkoutCollection title="Stretch & Recovery" subtitle="Move better, protect joints" items={match(STRETCH_WORKOUTS)} fallbackCategory="stretch" nav={nav} />

      {/* 10. Popular goals */}
      <View style={styles.block}>
        <SectionTitle title="Popular Goals" subtitle="What are you working towards?" />
        <View style={styles.goalRow}>
          {POPULAR_GOALS.map((g) => (
            <TouchableOpacity key={g.title} onPress={() => openWorkouts(nav)} style={[styles.goalCard, { backgroundColor: g.tint }]}>
              <Icon name={g.icon} size={22} color={colors.primary} />
              <Text style={styles.goalTitle}>{g.title}</Text>
              <Text style={styles.goalSub} numberOfLines={2}>{g.sub}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      {/* 11. Explore more */}
      <TouchableOpacity style={styles.exploreBtn} onPress={() => openWorkouts(nav)}>
        <Icon name="search" size={17} color={colors.primary} />
        <Text style={styles.exploreText}>Explore More Workouts</Text>
        <Icon name="chevron" size={16} color={colors.primary} />
      </TouchableOpacity>

      <CalendarModal visible={calOpen} onClose={() => setCalOpen(false)} weeklyDays={weeklyDays} firstDayOfWeek={profile.firstDayOfWeek} />
    </View>
  );
}

function WorkoutCollection({ title, subtitle, items, fallbackCategory, nav }: {
  title: string; subtitle: string; items: SampleWorkout[]; fallbackCategory: string; nav: any;
}) {
  return (
    <View style={styles.block}>
      <SectionTitle title={title} subtitle={subtitle} action="See all" onAction={() => openWorkouts(nav, fallbackCategory)} />
      <WorkoutRows items={items} onPress={(it) => openWorkoutOrCatalog(nav, it.name, fallbackCategory)} />
    </View>
  );
}

/* ------------------------------------------------------------------------ */
/* 2. Discover additions                                                     */
/* ------------------------------------------------------------------------ */

export function DiscoverExtras() {
  const nav = useNavigation<any>();
  const { lang, catalogVersion } = useAppStore();
  useEffect(() => {
    ensureCatalogLookup(catalogVersion, lang).catch(() => { });
  }, [catalogVersion, lang]);

  const sectionCategory = (title: string) => (
    /stretch/i.test(title) ? 'stretch'
      : /challenge/i.test(title) ? 'challenge'
        : /fast|burn/i.test(title) ? 'hiit'
          : /with equipment|arm/i.test(title) ? 'arms'
            : /stay active/i.test(title) ? 'full_body'
              : ''
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.discoverHead}>
        <Text style={styles.discoverKicker}>EXPLORE</Text>
        <Text style={styles.discoverTitle}>Discover</Text>
        <Text style={styles.discoverSub}>Fresh workouts picked for every goal and day.</Text>
      </View>
      {DISCOVER_SECTIONS.map((section) => (
        <View key={section.title} style={styles.block}>
          <SectionTitle title={section.title} subtitle={section.subtitle} action="See all" onAction={() => openWorkouts(nav, sectionCategory(section.title))} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.discoverCarousel}>
            {section.items.map((item, i) => (
              <TouchableOpacity key={`${section.title}-${i}`} onPress={() => openWorkoutOrCatalog(nav, item.name, sectionCategory(section.title))} style={styles.discoverCard}>
                <View style={[styles.discoverArt, { backgroundColor: i % 2 ? '#1A1A22' : '#260B0E', borderWidth: 1, borderColor: colors.redBorder }]}>
                  <Icon name={i % 3 === 0 ? 'flame' : 'dumbbell'} size={26} color={colors.primaryLight} />
                </View>
                <Text style={styles.discoverCardTitle} numberOfLines={2}>{item.name}</Text>
                <Text style={styles.discoverCardMeta}>{item.meta}</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}

/* ------------------------------------------------------------------------ */
/* 3. Report additions - BMI gauge                                           */
/* ------------------------------------------------------------------------ */

const TICKS = [
  { val: '15', pct: 0 },
  { val: '16', pct: 4 },
  { val: '18.5', pct: 14 },
  { val: '25', pct: 40 },
  { val: '30', pct: 60 },
  { val: '35', pct: 80 },
  { val: '40', pct: 100 },
];
const SEGMENTS = [
  { color: '#52525B', flex: 4 },
  { color: '#FB7185', flex: 10 },
  { color: '#EF4444', flex: 26 },
  { color: '#F59E0B', flex: 20 },
  { color: '#DC2626', flex: 20 },
  { color: '#991B1B', flex: 20 },
];

export function BmiGauge({ value }: { value: number }) {
  const clamped = Number.isFinite(value) && value > 0 ? Math.min(40, Math.max(15, value)) : 0;
  const pct = clamped ? ((clamped - 15) / 25) * 100 : 0;
  return (
    <View style={styles.gaugeWrap}>
      {!!clamped && (
        <View style={styles.gaugePointer} pointerEvents="none">
          <View style={[styles.gaugeTriangleWrap, { left: `${pct}%` }]}>
            <View style={styles.gaugeTriangle} />
          </View>
        </View>
      )}
      <View style={styles.gaugeBar}>
        {SEGMENTS.map((seg, i) => (
          <View key={i} style={[styles.gaugeSeg, { backgroundColor: seg.color, flex: seg.flex }]} />
        ))}
      </View>
      <View style={styles.gaugeTicksRow}>
        {TICKS.map((t, i) => (
          <Text
            key={t.val}
            style={[
              styles.gaugeTick,
              i === 0 ? { left: 0 } : i === TICKS.length - 1 ? { right: 0 } : { left: `${t.pct}%`, marginLeft: -10 },
            ]}
          >
            {t.val}
          </Text>
        ))}
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------------ */
/* 4. Settings additions                                                     */
/* ------------------------------------------------------------------------ */

const SETTINGS_GROUP_1: Array<{ label: string; icon: IconName; route?: string; proOnly?: boolean }> = [
  { label: 'Workout settings', icon: 'dumbbell', route: 'WorkoutSettings' },
  { label: 'General settings', icon: 'settings', route: 'GeneralSettings' },
  { label: 'Voice options (TTS)', icon: 'bell', route: 'VoiceOptions', proOnly: true },
  { label: 'Suggest other features', icon: 'star', route: 'SuggestFeatures' },
  { label: 'Language options (Default)', icon: 'info', route: 'GeneralSettings', proOnly: true },
  { label: 'Sync to Health Connect (Soon)', icon: 'heartPulse', route: 'ComingSoon', proOnly: false },
];
const SETTINGS_GROUP_2: Array<{ label: string; icon: IconName; route?: string; proOnly?: boolean }> = [
  { label: 'Share with friends', icon: 'share' },
  { label: 'Rate us', icon: 'star' },
  { label: 'Feedback', icon: 'info' },
  { label: 'V_BUILD_PRO', icon: 'crown', route: 'Pro' },
];

export function SettingsExtras() {
  const nav = useNavigation<any>();
  const user = useAppStore((s) => s.user);
  const supportEmail = useAppStore((s) => s.supportEmail) || 'support@vbuild.app';
  const isPro = !!user?.is_pro;
  const openMail = async (subject: string, body: string) => {
    const url = `mailto:${supportEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Feedback', `Open your mail app and write to ${supportEmail}`);
    }
  };
  const share = async () => {
    try {
      if (Share && typeof Share.share === 'function') {
        await Share.share({ message: 'Try Home Workout - no equipment needed! https://play.google.com/store/apps/details?id=homeworkout.homeworkouts.noequipment' });
        return;
      }
    } catch { /* fall back to email */ }
    await openMail('Try Home Workout', 'Try Home Workout - no equipment needed!');
  };
  const rate = async () => {
    const url = Platform.OS === 'ios'
      ? 'https://apps.apple.com/app/home-workout/id1170884327'
      : 'https://play.google.com/store/apps/details?id=homeworkout.homeworkouts.noequipment';
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Rate us', 'Open the app store and search for Home Workout.');
    }
  };
  const handle = (item: { label: string; route?: string }) => {
    if (item.route) nav.navigate(item.route);
    else if (item.label === 'Share with friends') share();
    else if (item.label === 'Rate us') rate();
    else if (item.label === 'Feedback') openMail('Home Workout feedback', 'Hello,\n\nI would like to see:\n');
  };
  return (
    <View style={styles.wrap}>
      <View style={styles.settingsGroup}>
        <Text style={styles.settingsGroupTitle}>MORE SETTINGS</Text>
        <View style={styles.settingsCard}>
          {SETTINGS_GROUP_1.map((item) => {
            const locked = !!item.proOnly && !isPro;
            const isSoon = item.route === 'ComingSoon';
            return (
              <TouchableOpacity
                key={item.label}
                style={styles.settingsRow}
                onPress={() => {
                  if (isSoon) {
                    Alert.alert('Coming Soon', 'Sync to Health Connect is coming soon in a future update.');
                  } else if (locked) {
                    nav.navigate('Pro');
                  } else if (item.route) {
                    nav.navigate(item.route);
                  }
                }}
              >
                <View style={styles.settingsIcon}>
                  <Icon name={locked ? 'lock' : item.icon} size={17} color={locked ? colors.textMuted : colors.primary} />
                </View>
                <Text style={[styles.settingsLabel, locked && styles.settingsLabelLocked]}>{item.label}</Text>
                {locked
                  ? <View style={styles.proMini}><Text style={styles.proMiniText}>PRO</Text></View>
                  : isSoon
                    ? <View style={styles.proMini}><Text style={styles.proMiniText}>SOON</Text></View>
                    : <Icon name="chevron" size={15} color={colors.textMuted} />}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      <View style={styles.settingsGroup}>
        <Text style={styles.settingsGroupTitle}>SUPPORT</Text>
        <View style={styles.settingsCard}>
          {SETTINGS_GROUP_2.map((item) => {
            const locked = !!item.proOnly && !isPro;
            return (
              <TouchableOpacity
                key={item.label}
                style={styles.settingsRow}
                onPress={() => locked ? nav.navigate('Pro') : handle(item)}
              >
                <View style={styles.settingsIcon}>
                  <Icon name={locked ? 'lock' : item.icon} size={17} color={locked ? colors.textMuted : colors.primary} />
                </View>
                <Text style={[styles.settingsLabel, locked && styles.settingsLabelLocked]}>{item.label}</Text>
                {locked
                  ? <View style={styles.proMini}><Text style={styles.proMiniText}>PRO</Text></View>
                  : <Icon name="chevron" size={15} color={colors.textMuted} />}
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------------ */

const styles = StyleSheet.create({
  wrap: { marginTop: spacing.lg },

  headerBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, marginTop: spacing.sm,
  },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  brandMark: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  brandName: { ...typography.bodyBold, color: colors.text, letterSpacing: 0.6 },
  brandSub: { ...typography.tiny, color: colors.textMuted, letterSpacing: 1.1, marginTop: 1 },
  headerBadges: { flexDirection: 'row', gap: 8 },
  badge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#260B0E', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6,
  },
  badgePlan: { backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A' },
  badgeText: { ...typography.tiny, color: '#F59E0B', fontWeight: '900' },

  searchBar: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    marginHorizontal: spacing.lg, marginTop: spacing.md,
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: spacing.md, height: 46, ...shadows.card,
  },
  searchInput: {
    flex: 1, ...typography.caption, color: colors.text,
    height: '100%', paddingVertical: 0, includeFontPadding: false, textAlignVertical: 'center',
  },
  searchCount: { ...typography.tiny, color: colors.primaryLight, marginHorizontal: spacing.lg, marginTop: 8, fontWeight: '800' },

  weeklyCard: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginHorizontal: spacing.lg, marginTop: spacing.md, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    borderRadius: radius.xl, padding: spacing.md, ...shadows.card,
  },
  weeklyLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  weeklyIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  weeklyKicker: { ...typography.tiny, color: colors.primary, fontWeight: '900', letterSpacing: 1 },
  weeklyTitle: { ...typography.bodyBold, color: colors.text, marginTop: 2 },
  weeklySub: { ...typography.tiny, color: colors.textMuted, marginTop: 2 },
  stepper: {
    flexDirection: 'row', alignItems: 'center', gap: 9,
    backgroundColor: colors.canvas, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6,
  },
  stepperValue: { ...typography.bodyBold, color: colors.text, minWidth: 12, textAlign: 'center' },

  block: { marginTop: spacing.xl },
  sectionHead: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, marginBottom: spacing.md,
  },
  sectionTitle: { ...typography.h3, color: colors.primaryLight },
  sectionSub: { ...typography.tiny, color: colors.textMuted, marginTop: 2 },
  sectionAction: { ...typography.caption, color: colors.primaryLight, fontWeight: '800' },
  card: { backgroundColor: colors.surface, borderRadius: radius.xl, padding: spacing.lg, marginHorizontal: spacing.lg, borderWidth: 1, borderColor: colors.border, ...shadows.card },

  pills: { paddingHorizontal: spacing.lg, gap: spacing.sm, paddingBottom: spacing.sm },
  pill: {
    paddingHorizontal: spacing.md, height: 34, borderRadius: radius.pill,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border,
    alignItems: 'center', justifyContent: 'center',
  },
  pillActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  pillText: { ...typography.caption, color: colors.textSecondary, fontWeight: '700' },
  pillTextActive: { color: colors.white },

  challengeCard: { marginTop: spacing.sm, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.redBorder },
  challengeTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  challengeCategory: { ...typography.tiny, color: colors.primaryLight, fontWeight: '900', letterSpacing: 1.2 },
  durationPill: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.16)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  durationText: { ...typography.tiny, color: colors.white, fontWeight: '800' },
  challengeTitle: { color: colors.white, fontSize: 24, fontWeight: '900', marginTop: 12, letterSpacing: 0.4 },
  challengeSub: { color: 'rgba(255,255,255,0.68)', ...typography.caption, marginTop: 6 },
  challengeCta: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: 6, backgroundColor: colors.primary, borderRadius: radius.md, paddingHorizontal: 16, paddingVertical: 10, marginTop: 18 },
  challengeCtaText: { ...typography.caption, color: colors.white, fontWeight: '900', letterSpacing: 0.7 },

  rows: { marginHorizontal: spacing.lg },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border,
    padding: spacing.sm, marginBottom: spacing.sm, ...shadows.card,
  },
  rowArt: { width: 48, height: 48, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { ...typography.caption, color: colors.text, fontWeight: '800' },
  rowMeta: { ...typography.tiny, color: colors.textSecondary, marginTop: 3 },
  tag: { backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 3 },
  tagText: { ...typography.tiny, color: colors.primaryLight, fontWeight: '800' },
  emptyInline: { ...typography.caption, color: colors.textMuted, marginHorizontal: spacing.lg },

  quickRow: { paddingHorizontal: spacing.lg, gap: spacing.sm, paddingBottom: 4 },
  quickChip: {
    flexDirection: 'row', alignItems: 'center', gap: 6,
    backgroundColor: colors.surface, borderRadius: radius.pill,
    borderWidth: 1, borderColor: colors.border,
    paddingHorizontal: 12, height: 38,
  },
  quickChipText: { ...typography.caption, color: colors.text, fontWeight: '700' },

  customCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  customTitle: { ...typography.h3, color: colors.primaryLight },
  customSub: { ...typography.caption, color: colors.textSecondary, marginTop: 4 },
  goButton: {
    width: 66, height: 66, borderRadius: 33,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
    shadowColor: colors.primary, shadowOpacity: 0.35, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 5,
  },
  goText: { color: colors.white, fontSize: 17, fontWeight: '900' },

  goalRow: { flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg },
  goalCard: { flex: 1, borderRadius: radius.xl, padding: spacing.md, minHeight: 110, gap: 6, ...shadows.card },
  goalTitle: { ...typography.caption, color: colors.text, fontWeight: '900', marginTop: 4 },
  goalSub: { ...typography.tiny, color: colors.textSecondary },

  exploreBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    marginHorizontal: spacing.lg, marginTop: spacing.xl, height: 50,
    backgroundColor: colors.surface, borderRadius: radius.lg,
    borderWidth: 1.5, borderColor: colors.primaryLight,
  },
  exploreText: { ...typography.bodyBold, color: colors.primaryLight },

  discoverHead: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
  discoverKicker: { ...typography.tiny, color: colors.primaryLight, fontWeight: '900', letterSpacing: 1.4 },
  discoverTitle: { ...typography.h1, color: colors.primaryLight, marginTop: 4 },
  discoverSub: { ...typography.caption, color: colors.textSecondary, marginTop: 4 },
  discoverCarousel: { paddingHorizontal: spacing.lg, gap: spacing.md, paddingBottom: 4 },
  discoverCard: { width: 152, backgroundColor: colors.surface, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, padding: spacing.sm, ...shadows.card },
  discoverArt: { height: 104, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', marginBottom: spacing.sm },
  discoverCardTitle: { ...typography.caption, color: colors.text, fontWeight: '800', minHeight: 34 },
  discoverCardMeta: { ...typography.tiny, color: colors.textMuted, marginTop: 3 },

  gaugeWrap: { position: 'relative', paddingTop: 14, marginTop: 8 },
  gaugePointer: { position: 'absolute', top: 0, left: 0, right: 0, height: 14 },
  gaugeTriangleWrap: { position: 'absolute', top: 2, transform: [{ translateX: -5 }] },
  gaugeTriangle: {
    width: 0, height: 0,
    borderLeftWidth: 5, borderRightWidth: 5, borderTopWidth: 7,
    borderLeftColor: 'transparent', borderRightColor: 'transparent', borderTopColor: '#FFFFFF',
  },
  gaugeBar: { flexDirection: 'row', height: 11, gap: 3, borderRadius: 6, overflow: 'hidden' },
  gaugeSeg: { borderRadius: 3 },
  gaugeTicksRow: { position: 'relative', height: 18, marginTop: 6 },
  gaugeTick: { position: 'absolute', fontSize: 10, color: '#A1A1AA', fontWeight: '600' },

  settingsGroup: { marginTop: spacing.xl, paddingHorizontal: spacing.lg },
  settingsGroupTitle: { ...typography.caption, color: colors.primaryLight, fontWeight: '800', letterSpacing: 1, marginBottom: spacing.sm, marginLeft: 4 },
  settingsCard: { backgroundColor: colors.surface, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.border, overflow: 'hidden', ...shadows.card },
  settingsRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: 14, borderBottomWidth: 1, borderBottomColor: colors.divider },
  settingsIcon: { width: 34, height: 34, borderRadius: 11, backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, alignItems: 'center', justifyContent: 'center' },
  settingsLabel: { flex: 1, ...typography.caption, color: colors.text, fontWeight: '700' },
  settingsLabelLocked: { color: colors.textMuted },
  proMini: { backgroundColor: '#0A0A0D', borderWidth: 1, borderColor: '#F59E0B', borderRadius: radius.sm, paddingHorizontal: 7, paddingVertical: 3 },
  proMiniText: { fontSize: 9, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.5 },
});
