export type LevelKey = 'all' | '1' | '2' | '3' | 'pro';

/** Onboarding/body-focus labels → real plan categories in the database. */
const CATEGORY_ALIASES: Record<string, string> = {
  'full body': 'full_body',
  fullbody: 'full_body',
  'keep fit': 'keep_fit',
  keep_fit: 'keep_fit',
  shoulders: 'shoulder',
  shoulder: 'shoulder',
  arm: 'arms',
  arms: 'arms',
  'arm & shoulder': 'arms',
  forearm: 'arms',
  'with equipment': 'equipment',
  equipment: 'equipment',
  dumbbell: 'equipment',
  'build muscle': 'arms',
  build_muscle: 'arms',
  abs: 'abs',
  core: 'abs',
  'six pack': 'abs',
  chest: 'chest',
  legs: 'legs',
  leg: 'legs',
  butt: 'legs',
  'butt & leg': 'legs',
  'lower body': 'legs',
  hiit: 'hiit',
  'burn fat': 'fat_burn',
  fat_burn: 'fat_burn',
  stretch: 'stretch',
  stretches: 'stretch',
  stretching: 'stretch',
  'warm-up': 'stretch',
  warmup: 'stretch',
  challenge: 'challenge',
  plank: 'challenge',
  'plank challenge': 'challenge',
};

export function formatPlanMinutes(durationSec?: number | null, fallbackMin = 10): number {
  const sec = Number(durationSec || 0);
  if (!sec || sec <= 0) return fallbackMin;
  const mins = Math.round(sec / 60);
  return mins > 55 ? Math.min(25, Math.max(7, Math.round(mins / 14))) : Math.max(3, mins);
}

export function normalizeCategory(value: string): string {
  const v = String(value || '').trim().toLowerCase();
  return CATEGORY_ALIASES[v] || v;
}

export function canonicalBodyFocusTab(label: string): string {
  const v = String(label || '').trim().toLowerCase();
  if (!v || v.includes('full')) return 'Full Body';
  if (v.includes('stretch') || v.includes('warm') || v.includes('relief') || v.includes('mobility')) return 'Stretch';
  if (v.includes('arm') || v.includes('bicep') || v.includes('tricep') || v.includes('forearm')) return 'Arm';
  if (v.includes('chest') || v.includes('pec')) return 'Chest';
  if (v.includes('abs') || v.includes('core') || v.includes('six')) return 'Abs';
  if (v.includes('leg') || v.includes('butt') || v.includes('lower') || v.includes('thigh')) return 'Leg';
  if (v.includes('shoulder') || v.includes('back')) return 'Chest';
  return 'Full Body';
}

export function isStretchWorkout(name: string, category?: string): boolean {
  const cat = normalizeCategory(category || '');
  const t = String(name || '').toLowerCase();
  return cat === 'stretch' || /\bstretch|\bstretching\b|warm[- ]?up|warmup|mobility|\brelief\b|posture|cool[- ]?down|sleepy/.test(t);
}

export function isInternalVariantWorkout(name: string, code?: string): boolean {
  const n = String(name || '').trim().toLowerCase();
  const c = String(code || '').trim().toLowerCase();
  return /^difficulty variant|^d_ch_1_|^l\d+\/d_ch_|^exercise \d+/.test(n) || /^diff\//.test(c);
}

/**
 * Strict per-category matcher used across Home Body Focus & Discover filters:
 * - Never leaks stretches (like "Upper body stretching") into Arm / Chest / Abs / Leg / Full Body
 * - Never leaks single-muscle plans into Full Body
 * - Rejects internal variant codes
 */
export function matchesCategoryFilter(
  plan: { name?: string; code?: string; category?: string },
  selectedCategory: string,
): boolean {
  if (isInternalVariantWorkout(plan.name || '', plan.code)) return false;
  if (!selectedCategory) return true;

  const target = normalizeCategory(selectedCategory);
  const cat = normalizeCategory(plan.category || '');
  const title = `${plan.name || ''} ${plan.code || ''}`.toLowerCase();
  const stretch = isStretchWorkout(title, cat);

  if (target === 'stretch') return stretch;
  if (stretch) return false;

  if (target === 'arms') {
    return cat === 'arms' || /\barm\b|\barms\b|bicep|tricep|forearm/.test(title);
  }
  if (target === 'chest') {
    return cat === 'chest' || /\bchest\b|\bpec\b|man boobs/.test(title);
  }
  if (target === 'abs') {
    return cat === 'abs' || /\babs\b|\bcore\b|belly|plank|six[- ]?pack|abdominal/.test(title);
  }
  if (target === 'legs') {
    return cat === 'legs' || /\bleg\b|\blegs\b|lower body|thigh|glute|calf|\bbutt\b/.test(title);
  }
  if (target === 'shoulder') {
    return cat === 'shoulder' || /shoulder/.test(title);
  }
  if (target === 'full_body') {
    if (cat === 'arms' || cat === 'chest' || cat === 'abs' || cat === 'legs' || cat === 'shoulder') return false;
    if (/stamina_core_pelvic|last longer/.test(title)) return false;
    if (/full[\s_-]?body|total[\s_-]?body|7[\s_-]?min|7 minute 4 moves/.test(title)) return true;
    if (cat === 'full_body' && !/\bupper body\b/.test(title)) return true;
    if (cat === 'hiit' && /burn|fat|calorie|7[\s_-]?min|stay in shape/.test(title)) return true;
    return false;
  }
  if (target === 'equipment') {
    return cat === 'arms' || /dumbbell|resistance|equipment|band|bicep|tricep|forearm|\barm\b/.test(title);
  }
  if (target === 'fat_burn') {
    return cat === 'hiit' || /fat burn|burn|lose fat|calorie|hiit|tabata|full body low impact/.test(title);
  }
  if (target === 'keep_fit') {
    if (/last longer|stamina_core_pelvic/.test(title)) return false;
    return cat === 'full_body' || cat === 'abs' || cat === 'arms' || cat === 'legs' || /keep fit|low impact|toning|core|mobility/.test(title);
  }
  if (target === 'hiit') {
    return cat === 'hiit' || /hiit|tabata|fat burn/.test(title);
  }
  if (target === 'challenge') {
    return cat === 'challenge' || /challenge|28 days/.test(title);
  }
  return cat === target;
}
