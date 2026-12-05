import AsyncStorage from '@react-native-async-storage/async-storage';

export type MusicTrackId = 'auto' | 'power' | 'flow' | 'calm' | 'off';

export interface MusicPrefs {
  track: MusicTrackId;
  volume: number; // 0.1 .. 1.0
}

const MUSIC_PREFS_KEY = '@homeworkout/music_prefs_v1';

export const MUSIC_TRACKS: Array<{
  id: Exclude<MusicTrackId, 'auto' | 'off'>;
  label: string;
  subtitle: string;
  bpm: number;
  asset: number;
}> = [
  {
    id: 'power',
    label: 'Power Beat',
    subtitle: 'Upbeat cardio & HIIT energy',
    bpm: 120,
    asset: require('../../assets/music/power_beat.wav'),
  },
  {
    id: 'flow',
    label: 'Steady Flow',
    subtitle: 'Rhythmic core & strength pace',
    bpm: 105,
    asset: require('../../assets/music/steady_flow.wav'),
  },
  {
    id: 'calm',
    label: 'Calm Stretch',
    subtitle: 'Ambient recovery & bedtime calm',
    bpm: 72,
    asset: require('../../assets/music/calm_stretch.wav'),
  },
];

export function resolveMusicTrack(
  selected: MusicTrackId,
  workoutContext?: string,
): (typeof MUSIC_TRACKS)[number] | null {
  if (selected === 'off') return null;
  if (selected !== 'auto') {
    return MUSIC_TRACKS.find((t) => t.id === selected) || MUSIC_TRACKS[1];
  }
  const ctx = String(workoutContext || '').toLowerCase();
  if (/stretch|recover|bedtime|calm|back|pain|relief|yoga|cool/.test(ctx)) {
    return MUSIC_TRACKS[2]; // Calm Stretch
  }
  if (/hiit|fat|burn|morning|cardio|full body|leg|7x4/.test(ctx)) {
    return MUSIC_TRACKS[0]; // Power Beat
  }
  return MUSIC_TRACKS[1]; // Steady Flow
}

export async function loadMusicPrefs(): Promise<MusicPrefs> {
  try {
    const raw = await AsyncStorage.getItem(MUSIC_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        track: parsed.track || 'auto',
        volume: Math.max(0.1, Math.min(1, Number(parsed.volume ?? 0.35))),
      };
    }
  } catch { /* ignore */ }
  return { track: 'auto', volume: 0.35 };
}

export async function saveMusicPrefs(patch: Partial<MusicPrefs>): Promise<MusicPrefs> {
  const cur = await loadMusicPrefs();
  const next: MusicPrefs = {
    track: patch.track || cur.track,
    volume: patch.volume !== undefined ? Math.max(0.1, Math.min(1, Number(patch.volume))) : cur.volume,
  };
  try {
    await AsyncStorage.setItem(MUSIC_PREFS_KEY, JSON.stringify(next));
  } catch { /* ignore */ }
  return next;
}
