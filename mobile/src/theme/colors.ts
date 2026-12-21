/**
 * V_build Obsidian Black & Crimson Red theme palette.
 * Primary #E50914, heading #EF4444, gradient #E50914 -> #8B0710,
 * canvas #0A0A0D, surface #121216, white text #FFFFFF.
 */
export const colors = {
  primary: '#E50914',
  primaryLight: '#EF4444',
  primaryDark: '#8B0710',
  gradientFrom: '#E50914',
  gradientTo: '#8B0710',

  dark: '#141419',
  darkSoft: '#1D1D24',
  canvas: '#0A0A0D',
  surface: '#121216',
  surfaceAlt: '#1A1A22',
  redTint: '#260B0E',
  redBorder: '#52141A',
  white: '#FFFFFF',

  text: '#FFFFFF',
  textSecondary: '#A1A1AA',
  textMuted: '#71717A',
  textOnPrimary: '#FFFFFF',

  border: '#23232C',
  divider: '#1C1C24',

  success: '#EF4444',
  warning: '#F59E0B',
  danger: '#FF2E3B',
  pro: '#FFB020',

  accentOrange: '#FF6B4A',
  accentYellow: '#F59E0B',
  accentPink: '#FB7185',
  accentPurple: '#DC2626',
  accentTeal: '#EF4444',
} as const;

export type ColorName = keyof typeof colors;
