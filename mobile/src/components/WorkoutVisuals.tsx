import React from 'react';
import { View, StyleSheet, type ImageSourcePropType } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect, Path } from 'react-native-svg';
import { Icon } from './Icon';

export const WORKOUT_COVERS = {
  abs: require('../../assets/onboarding/cover_abs_1.webp'),
  absFemale: require('../../assets/onboarding/cover_female_abs_1.webp'),
  arm: require('../../assets/onboarding/cover_arm_1.webp'),
  chest: require('../../assets/onboarding/cover_chest_1.webp'),
  leg: require('../../assets/onboarding/cover_leg_1.webp'),
  shoulder: require('../../assets/onboarding/cover_shoulder_1.webp'),
  muscle: require('../../assets/onboarding/goal_build_muscle.webp'),
  keepFit: require('../../assets/onboarding/goal_keep_fit.webp'),
  loseWeight: require('../../assets/onboarding/goal_lose_weight.webp'),
  discover1: require('../../assets/onboarding/real/img_dis_plan_1.webp'),
  discover2: require('../../assets/onboarding/real/img_dis_plan_2.webp'),
  discover3: require('../../assets/onboarding/real/img_dis_plan_3.webp'),
  discover4: require('../../assets/onboarding/real/img_dis_plan_4.webp'),
  comment1: require('../../assets/onboarding/real/img_guide_user_comment1.webp'),
  comment3: require('../../assets/onboarding/real/img_guide_user_comment3.webp'),
  comment4: require('../../assets/onboarding/real/img_guide_user_comment4.webp'),
  commentWomen1: require('../../assets/onboarding/real/img_guide_user_comment1_women.webp'),
  commentWomen2: require('../../assets/onboarding/real/img_guide_user_comment2_women.webp'),
  commentWomen3: require('../../assets/onboarding/real/img_guide_user_comment3_women.webp'),
  commentWomen4: require('../../assets/onboarding/real/img_guide_user_comment4_women.webp'),
  fullbodyM: require('../../assets/onboarding/real/img_bf_fullbody_m.webp'),
  fullbodyF: require('../../assets/onboarding/real/img_bf_fullbody_f.webp'),
  planCardBlue: require('../../assets/onboarding/real/img_plancard_m_up.webp'),
  planCardFemale: require('../../assets/onboarding/real/img_plancard_f_up.webp'),
  planManCutout: require('../../assets/onboarding/real/img_our_plan_man.webp'),
  goalMuscleCutout: require('../../assets/onboarding/real/img_guide_goalm_muscle.webp'),
  heroBodyM: require('../../assets/onboarding/body_male.webp'),
  heroBodyF: require('../../assets/onboarding/body_female.webp'),
};

const UNIQUE_ROTATION: ImageSourcePropType[] = [
  WORKOUT_COVERS.abs,
  WORKOUT_COVERS.comment3,
  WORKOUT_COVERS.chest,
  WORKOUT_COVERS.commentWomen3,
  WORKOUT_COVERS.comment1,
  WORKOUT_COVERS.shoulder,
  WORKOUT_COVERS.muscle,
  WORKOUT_COVERS.keepFit,
  WORKOUT_COVERS.arm,
  WORKOUT_COVERS.absFemale,
  WORKOUT_COVERS.leg,
  WORKOUT_COVERS.commentWomen2,
  WORKOUT_COVERS.discover3,
  WORKOUT_COVERS.comment4,
  WORKOUT_COVERS.loseWeight,
  WORKOUT_COVERS.commentWomen1,
  WORKOUT_COVERS.commentWomen4,
  WORKOUT_COVERS.fullbodyM,
  WORKOUT_COVERS.fullbodyF,
  WORKOUT_COVERS.discover4,
  WORKOUT_COVERS.discover1,
  WORKOUT_COVERS.discover2,
];

/** Exact unique photo assignment per workout/card title so sibling cards don't duplicate artwork. */
const EXACT_TITLE_COVERS: Record<string, ImageSourcePropType> = {
  'abs beginner': WORKOUT_COVERS.abs,
  'abs intermediate': WORKOUT_COVERS.absFemale,
  'abs advanced': WORKOUT_COVERS.fullbodyM,
  'arm beginner': WORKOUT_COVERS.comment3,
  'arm intermediate': WORKOUT_COVERS.arm,
  'arm advanced': WORKOUT_COVERS.muscle,
  'forearm beginner': WORKOUT_COVERS.comment4,
  'forearm intermediate': WORKOUT_COVERS.chest,
  'forearm advanced': WORKOUT_COVERS.arm,
  'chest beginner': WORKOUT_COVERS.chest,
  'chest intermediate': WORKOUT_COVERS.discover3,
  'chest advanced': WORKOUT_COVERS.muscle,
  'leg beginner': WORKOUT_COVERS.commentWomen3,
  'leg intermediate': WORKOUT_COVERS.leg,
  'leg advanced': WORKOUT_COVERS.fullbodyF,
  'butt beginner': WORKOUT_COVERS.commentWomen1,
  'butt intermediate': WORKOUT_COVERS.commentWomen4,
  'butt advanced': WORKOUT_COVERS.leg,
  'shoulder & back beginner': WORKOUT_COVERS.comment4,
  'shoulder & back intermediate': WORKOUT_COVERS.shoulder,
  'shoulder & back advanced': WORKOUT_COVERS.discover4,

  'lower back pain relief': WORKOUT_COVERS.keepFit,
  'shoulder tension relief': WORKOUT_COVERS.shoulder,
  'morning warm-up': WORKOUT_COVERS.loseWeight,
  'morning warm up': WORKOUT_COVERS.loseWeight,
  'full body stretching': WORKOUT_COVERS.commentWomen2,
  'sleepy time stretching': WORKOUT_COVERS.commentWomen1,
  'neck & tension relief': WORKOUT_COVERS.comment4,
  'knee pain relief': WORKOUT_COVERS.commentWomen3,
  'upper body stretching': WORKOUT_COVERS.comment3,

  'beginner arm routine': WORKOUT_COVERS.comment3,
  'belly fat burner hiit beginner': WORKOUT_COVERS.absFemale,
  '10 min shredded arms': WORKOUT_COVERS.arm,
  'bigger chest & arms': WORKOUT_COVERS.discover3,
  'dumbbells abs shaper': WORKOUT_COVERS.fullbodyM,
  'killer chest workout': WORKOUT_COVERS.muscle,
  'killer chest advanced': WORKOUT_COVERS.shoulder,
  'plank challenge': WORKOUT_COVERS.commentWomen4,

  'get rid of man boobs hiit': WORKOUT_COVERS.chest,
  'lose fat (no jumping!)': WORKOUT_COVERS.comment1,
  'intense leg transformation': WORKOUT_COVERS.leg,
  'bigger arm challenge': WORKOUT_COVERS.arm,
  'only 4 moves for abs': WORKOUT_COVERS.absFemale,
  'leg workout (no jumping!)': WORKOUT_COVERS.commentWomen3,
  'arm workout without push-ups': WORKOUT_COVERS.comment3,
  '6 min tabata': WORKOUT_COVERS.fullbodyF,
  '3 exercises lose belly fat': WORKOUT_COVERS.abs,
  '7 min classic': WORKOUT_COVERS.discover4,
  'quick hiit burn': WORKOUT_COVERS.comment1,
  'height increase': WORKOUT_COVERS.discover1,
  'stay active, stay in shape': WORKOUT_COVERS.discover2,
};

/** Resolve a unique, non-duplicated photo for any workout title and list position. */
export function coverForTitle(title?: string, index = 0): ImageSourcePropType {
  const key = String(title || '').trim().toLowerCase();
  if (key && EXACT_TITLE_COVERS[key]) return EXACT_TITLE_COVERS[key];

  let hash = Math.abs(index) * 7;
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
  }
  return UNIQUE_ROTATION[(hash + Math.abs(index)) % UNIQUE_ROTATION.length];
}

let scrimIdSeq = 0;

/** Crisp magazine-style gradient overlay so top photo stays bright while bottom text is sharply legible. */
export function PhotoScrim({
  direction = 'bottom',
  color = '#0A0A0D',
  maxOpacity = 0.78,
}: {
  direction?: 'bottom' | 'left';
  color?: string;
  maxOpacity?: number;
}) {
  const id = React.useRef(`scrim_${++scrimIdSeq}`).current;
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={styles.scrimFill}
      pointerEvents="none"
    >
      <Defs>
        <LinearGradient
          id={id}
          x1="0"
          y1="0"
          x2={direction === 'left' ? '1' : '0'}
          y2={direction === 'left' ? '0' : '1'}
        >
          <Stop offset={direction === 'left' ? '0' : '0.32'} stopColor={color} stopOpacity={direction === 'left' ? maxOpacity : 0} />
          <Stop offset={direction === 'left' ? '0.68' : '1'} stopColor={color} stopOpacity={direction === 'left' ? 0 : maxOpacity} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100" height="100" fill={`url(#${id})`} />
    </Svg>
  );
}

/** Three small blue/gray lightning bolts indicating workout intensity. */
export function IntensityBolts({ level = 1, size = 12 }: { level?: number; size?: number }) {
  const activeCount = Math.max(1, Math.min(3, Math.round(Number(level) || 1)));
  return (
    <View style={styles.boltsRow}>
      {[1, 2, 3].map((n) => (
        <Icon
          key={n}
          name="lightning"
          size={size}
          color={n <= activeCount ? '#EF4444' : '#2E2E38'}
        />
      ))}
    </View>
  );
}

/** Crisp white anatomical silhouette graphics inside the dark navy Body Focus 2x2 tiles on Discover. */
export function BodyFocusGraphic({ area }: { area: 'chest' | 'arm' | 'leg' | 'abs' }) {
  if (area === 'chest') {
    return (
      <Svg width={68} height={64} viewBox="0 0 68 64">
        <Path
          d="M14 14 C18 8, 28 8, 34 10 C40 8, 50 8, 54 14 L60 28 C58 34, 52 38, 48 40 L48 54 L20 54 L20 40 C16 38, 10 34, 8 28 Z"
          fill="#FFFFFF"
        />
        <Path d="M17 20 C22 18, 29 19, 32 23 L32 34 C26 35, 19 33, 16 28 Z" fill="#EF4444" opacity={0.45} />
        <Path d="M51 20 C46 18, 39 19, 36 23 L36 34 C42 35, 49 33, 52 28 Z" fill="#EF4444" opacity={0.45} />
      </Svg>
    );
  }
  if (area === 'arm') {
    return (
      <Svg width={68} height={64} viewBox="0 0 68 64">
        <Path
          d="M44 10 C47 10, 50 13, 49 17 L44 33 L54 44 C56 47, 54 54, 46 54 L22 52 C14 50, 12 42, 16 34 C20 28, 31 28, 36 35 L40 20 C38 14, 40 10, 44 10 Z"
          fill="#FFFFFF"
        />
      </Svg>
    );
  }
  if (area === 'leg') {
    return (
      <Svg width={68} height={64} viewBox="0 0 68 64">
        <Path
          d="M24 8 L42 8 C46 18, 46 30, 42 40 L39 58 L33 58 L34 40 L30 34 L27 58 L21 58 L21 38 C18 28, 19 18, 24 8 Z"
          fill="#FFFFFF"
        />
      </Svg>
    );
  }
  return (
    <Svg width={68} height={64} viewBox="0 0 68 64">
      <Path d="M16 14 L22 14 L24 52 L18 52 Z" fill="#FFFFFF" opacity={0.85} />
      <Path d="M52 14 L46 14 L44 52 L50 52 Z" fill="#FFFFFF" opacity={0.85} />
      <Rect x={26} y={14} width={7} height={10} rx={3} fill="#FFFFFF" />
      <Rect x={35} y={14} width={7} height={10} rx={3} fill="#FFFFFF" />
      <Rect x={26} y={26} width={7} height={10} rx={3} fill="#FFFFFF" />
      <Rect x={35} y={26} width={7} height={10} rx={3} fill="#FFFFFF" />
      <Rect x={26} y={38} width={7} height={11} rx={3} fill="#FFFFFF" />
      <Rect x={35} y={38} width={7} height={11} rx={3} fill="#FFFFFF" />
    </Svg>
  );
}

const styles = StyleSheet.create({
  boltsRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 4 },
  scrimFill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
