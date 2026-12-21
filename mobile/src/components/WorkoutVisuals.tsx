import React from 'react';
import { View, StyleSheet, type ImageSourcePropType } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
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
  planCardBlue: require('../../assets/onboarding/real/img_plancard_m_up.webp'),
  planCardFemale: require('../../assets/onboarding/real/img_plancard_f_up.webp'),
  planManCutout: require('../../assets/onboarding/real/img_our_plan_man.webp'),
};

const ROTATING = [
  WORKOUT_COVERS.abs,
  WORKOUT_COVERS.chest,
  WORKOUT_COVERS.arm,
  WORKOUT_COVERS.leg,
  WORKOUT_COVERS.shoulder,
  WORKOUT_COVERS.keepFit,
  WORKOUT_COVERS.loseWeight,
  WORKOUT_COVERS.muscle,
];

/** Match any workout / category title cleanly to one of our bundled real workout photos. */
export function coverForTitle(title?: string, index = 0): ImageSourcePropType {
  const t = String(title || '').toLowerCase();
  if (/sleep|bed|night|calm/.test(t)) return WORKOUT_COVERS.keepFit;
  if (/back|neck|posture|shoulder|tension|relief/.test(t)) return WORKOUT_COVERS.shoulder;
  if (/warm|stretch|morning/.test(t)) return WORKOUT_COVERS.loseWeight;
  if (/female|woman|belly|abs/.test(t) && /female|woman|belly/.test(t)) return WORKOUT_COVERS.absFemale;
  if (/abs|core|six|belly|plank/.test(t)) return WORKOUT_COVERS.abs;
  if (/arm|bicep|tricep|forearm|dumbbell|equipment/.test(t)) return WORKOUT_COVERS.arm;
  if (/chest|push|boob|upper/.test(t)) return WORKOUT_COVERS.chest;
  if (/leg|butt|quad|calf|squat|jump|tabata|hiit/.test(t)) return WORKOUT_COVERS.leg;
  if (/height/.test(t)) return WORKOUT_COVERS.discover1;
  if (/active|shape|stay/.test(t)) return WORKOUT_COVERS.discover2;
  return ROTATING[Math.abs(index) % ROTATING.length];
}

/** Three small blue/gray lightning bolts indicating workout intensity (Beginner 1, Intermediate 2, Advanced 3). */
export function IntensityBolts({ level = 1, size = 12 }: { level?: number; size?: number }) {
  const activeCount = Math.max(1, Math.min(3, Math.round(Number(level) || 1)));
  return (
    <View style={styles.boltsRow}>
      {[1, 2, 3].map((n) => (
        <Icon
          key={n}
          name="lightning"
          size={size}
          color={n <= activeCount ? '#0057FF' : '#D9E0EC'}
        />
      ))}
    </View>
  );
}

/** Clean white anatomical silhouette graphics inside the dark navy Body Focus 2x2 tiles on Discover. */
export function BodyFocusGraphic({ area }: { area: 'chest' | 'arm' | 'leg' | 'abs' }) {
  if (area === 'chest') {
    return (
      <Svg width={68} height={64} viewBox="0 0 68 64">
        <Path
          d="M14 14 C18 8, 28 8, 34 10 C40 8, 50 8, 54 14 L60 28 C58 34, 52 38, 48 40 L48 54 L20 54 L20 40 C16 38, 10 34, 8 28 Z"
          fill="#FFFFFF"
        />
        <Path
          d="M17 20 C22 18, 29 19, 32 23 L32 34 C26 35, 19 33, 16 28 Z"
          fill="#D4DCE8"
        />
        <Path
          d="M51 20 C46 18, 39 19, 36 23 L36 34 C42 35, 49 33, 52 28 Z"
          fill="#D4DCE8"
        />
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
});
