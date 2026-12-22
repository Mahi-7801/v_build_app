import * as Notifications from 'expo-notifications';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import {
  buildDailyReminderNotification, computeBmiProfile, loadDailyAiSchedule,
  loadDailyBriefBundle, localDateString, speakCoachText, type DailyAiScheduleConfig,
} from './utils/bmiPlan';

const CHANNEL_BEEP = 'workout-reminders';
const CHANNEL_VOICE = 'workout-reminders-voice';
const CHANNEL_SILENT = 'workout-reminders-silent';
const CHANNEL_TE_COACH_AM = 'ai-te-coach-morning-v1';
const CHANNEL_TE_COACH_PM = 'ai-te-coach-evening-v1';
const CHANNEL_TE_MISSED_AM = 'ai-te-missed-morning-v1';
const CHANNEL_TE_MISSED_PM = 'ai-te-missed-evening-v1';
const SETTINGS_KEY = '@homeworkout/settings';
let lastScheduleError = '';
let cachedRemindersList: any[] = [];
let speechListenerRegistered = false;
let openAiSlotHandler: ((slot: 'morning' | 'evening', voiceScript?: string) => void) | null = null;

export function getScheduleError(): string { return lastScheduleError; }
export function getCachedReminders(): any[] { return cachedRemindersList; }

export async function canScheduleExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    if (typeof Notifications.getExactAlarmPermissionsAsync === 'function') {
      const res = await Notifications.getExactAlarmPermissionsAsync();
      return !!res?.granted;
    }
  } catch { /* older Android / unavailable */ }
  return true;
}

export async function requestExactAlarms(): Promise<boolean> {
  if (Platform.OS !== 'android') return true;
  try {
    if (typeof Notifications.requestExactAlarmPermissionsAsync === 'function') {
      const res = await Notifications.requestExactAlarmPermissionsAsync();
      return !!res?.granted;
    }
  } catch (e: any) {
    lastScheduleError = String(e?.message || e);
  }
  return await canScheduleExactAlarms();
}

/** "Sound options" in Workout settings: beep (default), voice, or silent. */
export async function getReminderSound(): Promise<'beep' | 'voice' | 'silent'> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    const value = String(raw ? (JSON.parse(raw).countdown_sound || 'beep') : 'beep');
    return value === 'voice' || value === 'silent' ? value : 'beep';
  } catch {
    return 'beep';
  }
}

function channelFor(sound: 'beep' | 'voice' | 'silent') {
  if (sound === 'silent') return CHANNEL_SILENT;
  if (sound === 'voice') return CHANNEL_VOICE;
  return CHANNEL_BEEP;
}

try {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
} catch (e) {
  console.warn('[notifications] setNotificationHandler error', e);
}

async function createChannel(id: string, sound: 'beep' | 'voice' | 'silent') {
  if (Platform.OS !== 'android') return;
  const silent = sound === 'silent';
  await Notifications.setNotificationChannelAsync(id, {
    name: silent ? 'Workout reminders (silent)' : `Workout reminders (${sound})`,
    description: silent ? 'Quiet workout reminders' : 'Alarm-style workout reminders',
    importance: silent ? Notifications.AndroidImportance.LOW : Notifications.AndroidImportance.MAX,
    sound: silent ? undefined : 'default',
    enableVibrate: !silent,
    vibrationPattern: silent ? undefined : [0, 250, 250, 250],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

async function createCustomSoundChannel(id: string, name: string, description: string, soundFile: string) {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(id, {
    name,
    description,
    importance: Notifications.AndroidImportance.MAX,
    sound: soundFile,
    enableVibrate: true,
    vibrationPattern: [0, 300, 200, 300],
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

async function createChannels() {
  await createChannel(CHANNEL_BEEP, 'beep');
  await createChannel(CHANNEL_VOICE, 'voice');
  await createChannel(CHANNEL_SILENT, 'silent');
  await createCustomSoundChannel(
    CHANNEL_TE_COACH_AM,
    'Morning Telugu AI Coach',
    'Telugu spoken morning workout reminder',
    'telugu_morning_coach.mp3',
  ).catch(() => {});
  await createCustomSoundChannel(
    CHANNEL_TE_COACH_PM,
    'Evening Telugu AI Coach',
    'Telugu spoken evening workout reminder',
    'telugu_evening_coach.mp3',
  ).catch(() => {});
  await createCustomSoundChannel(
    CHANNEL_TE_MISSED_AM,
    'Missed Morning Workout (Telugu)',
    'Friendly Telugu voice alert when morning workout is missed',
    'telugu_missed_morning.mp3',
  ).catch(() => {});
  await createCustomSoundChannel(
    CHANNEL_TE_MISSED_PM,
    'Missed Evening Workout (Telugu)',
    'Friendly Telugu voice alert when evening workout is missed',
    'telugu_missed_evening.mp3',
  ).catch(() => {});
}

export type NotificationCheck = { ok: boolean; status: string; reason?: string };

/** Detailed permission check — used for diagnostics in the reminder screen. */
export async function checkNotifications(): Promise<NotificationCheck> {
  // A channel problem must NOT be reported as a permission problem.
  try {
    await createChannels();
  } catch (e: any) {
    console.warn('[reminders] channel setup failed', e);
  }

  let status = 'unknown';
  try {
    let current = await Notifications.getPermissionsAsync();
    status = String(current.status);
    const isGranted = (s: any) => !!s?.granted || s?.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL;
    if (!isGranted(current)) {
      const asked = await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
      current = asked;
      status = String(asked.status);
    }
    return { ok: isGranted(current), status };
  } catch (e: any) {
    const reason = String(e?.message || e);
    console.warn('[reminders] permission check failed', e);
    return { ok: false, status, reason };
  }
}

/** Make sure permission is granted and the loud channel exists before scheduling. */
export async function ensureNotifications(): Promise<boolean> {
  return (await checkNotifications()).ok;
}

async function getVoiceSpeechPrefs(): Promise<{ lang: string; rate: number }> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return {
      lang: String(parsed?.language || 'en'),
      rate: Number(parsed?.voice_rate || 100),
    };
  } catch {
    return { lang: 'en', rate: 100 };
  }
}

export async function setupNotifications(
  onOpenAiSlot?: (slot: 'morning' | 'evening', voiceScript?: string) => void,
) {
  if (onOpenAiSlot) openAiSlotHandler = onOpenAiSlot;
  await ensureNotifications();
  if (!speechListenerRegistered) {
    speechListenerRegistered = true;
    Notifications.addNotificationReceivedListener(async (notification) => {
      try {
        const data: any = notification?.request?.content?.data || {};
        const sched = await loadDailyAiSchedule();
        const prefs = await getVoiceSpeechPrefs();

        if (data?.kind === 'ai_coach' || data?.kind === 'ai_missed') {
          if (!sched.autoSpeak) return;
          const slot = data?.slot === 'evening' ? 'evening' : 'morning';
          const bundle = await loadDailyBriefBundle();
          const liveScript = data?.voiceScript || bundle?.[slot]?.voiceSummary;
          if (liveScript) {
            speakCoachText(liveScript, data.lang || prefs.lang || 'en', data.voiceRate || prefs.rate);
          }
          return;
        }

        if (await getReminderSound() === 'voice') {
          const bundle = await loadDailyBriefBundle();
          const hr = new Date().getHours();
          const slot = data?.slot === 'morning' || data?.slot === 'evening'
            ? data.slot
            : (hr < 13 ? 'morning' : 'evening');
          const script = bundle?.[slot]?.voiceSummary || 'It is time to train. Your workout is ready!';
          speakCoachText(script, prefs.lang, prefs.rate);
        }
      } catch { /* voice is best-effort */ }
    });

    Notifications.addNotificationResponseReceivedListener((response) => {
      try {
        const data: any = response?.notification?.request?.content?.data || {};
        if (data?.slot === 'morning' || data?.slot === 'evening') {
          openAiSlotHandler?.(data.slot, data.voiceScript);
        }
      } catch { /* ignore */ }
    });
  }
}

/** Accepts HH:MM, HH:MM:SS, or a Date/string variant from the API. */
export function parseTimeOfDay(raw: any): { hour: number; minute: number } | null {
  const parts = String(raw || '').trim().split(':');
  if (parts.length < 2) return null;
  const hour = Number(parts[0]);
  const minute = Number(parts[1]);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return null;
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function parseDays(raw: any): number[] {
  if (Array.isArray(raw)) return raw.map(Number);
  if (typeof raw === 'string') {
    try { return JSON.parse(raw).map(Number); } catch { return []; }
  }
  return [];
}

function reminderContent(title?: string, sound: 'beep' | 'voice' | 'silent' = 'beep'): Notifications.NotificationContentInput {
  return {
    title: title || 'Workout reminder',
    body: sound === 'silent' ? 'Quiet reminder — it’s time to train!' : 'It’s time to train — your workout is ready!',
    sound: sound === 'silent' ? false : ('default' as const),
    priority: sound === 'silent'
      ? Notifications.AndroidNotificationPriority.LOW
      : Notifications.AndroidNotificationPriority.HIGH,
    sticky: false,
  };
}

/**
 * Schedule via `bestEffort` delivery: when SCHEDULE_EXACT_ALARM is permitted on
 * Android, expo-notifications uses AlarmManagerCompat.setExactAndAllowWhileIdle()
 * so reminders fire on time WITHOUT adding a permanent Clock/Alarm icon to the status bar.
 */
async function scheduleWithDelivery(request: {
  identifier: string;
  content: Notifications.NotificationContentInput;
  trigger:
    | Omit<Notifications.DailyTriggerInput, 'delivery'>
    | Omit<Notifications.WeeklyTriggerInput, 'delivery'>;
}) {
  await Notifications.scheduleNotificationAsync({
    identifier: request.identifier,
    content: request.content,
    trigger: { ...request.trigger, delivery: 'bestEffort' },
  });
}

/**
 * Convert stored days (0..6 with 0=Sun from ReminderModal OR 1..7 ISO with 7=Sun)
 * to unique Expo/Java Calendar weekdays (1=Sunday .. 7=Saturday).
 */
function toExpoWeekdays(rawDays: number[]): number[] {
  const src = rawDays.length ? rawDays : [0, 1, 2, 3, 4, 5, 6];
  const out = new Set<number>();
  for (const d of src) {
    if (!Number.isFinite(d)) continue;
    const mod = ((Math.trunc(d) % 7) + 7) % 7;
    out.add(mod + 1);
  }
  return Array.from(out).sort((a, b) => a - b);
}

/** Schedule one repeating alarm per selected weekday (or one daily alarm). */
export async function scheduleReminder(r: any) {
  const parsed = parseTimeOfDay(r.time_of_day);
  if (!parsed) return;
  const { hour, minute } = parsed;

  const days = parseDays(r.days_of_week);
  const expoWeekdays = toExpoWeekdays(days);
  const sound = await getReminderSound();
  const channelId = channelFor(sound);

  if (expoWeekdays.length === 7) {
    await scheduleWithDelivery({
      identifier: `reminder-${r.id}-daily-${sound}`,
      content: reminderContent(r.title, sound),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.DAILY,
        channelId,
        hour,
        minute,
      },
    });
    return;
  }

  for (const weekday of expoWeekdays) {
    await scheduleWithDelivery({
      // Expo WeeklyTriggerInput works on both Android & iOS (1=Sunday .. 7=Saturday).
      identifier: `reminder-${r.id}-w${weekday}-${sound}`,
      content: reminderContent(r.title, sound),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
        channelId,
        hour,
        minute,
        weekday,
      },
    });
  }
}

/** Rebuild all device alarms from the server list. Returns true on success. */
export async function syncReminders(list: any[]): Promise<boolean> {
  cachedRemindersList = Array.isArray(list) ? list : [];
  // Even if the permission probe is wrong, still try to schedule — the OS is
  // the final authority and scheduledReminderCount() reports what really stuck.
  const allowed = await ensureNotifications();
  lastScheduleError = '';
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
  } catch (e: any) {
    lastScheduleError = String(e?.message || e);
    console.warn('[reminders] could not clear old alarms', e);
  }
  for (const r of cachedRemindersList) {
    if (r.enabled === false || Number(r.enabled) === 0) continue;
    try {
      await scheduleReminder(r);
    } catch (e: any) {
      lastScheduleError = String(e?.message || e);
      console.warn('[reminders] failed to schedule one reminder', e);
    }
  }
  await restoreAiRoutineRemindersFromCache().catch(() => {});
  return allowed;
}

export async function cancelMissedSlotAlarm(slot: 'morning' | 'evening'): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(`ai-missed-${slot}`);
  } catch { /* ignore */ }
}

export async function triggerReliefVoiceNotification(opts: {
  title: string;
  body: string;
  voiceScript: string;
  slot?: 'morning' | 'evening';
  lang?: string;
}): Promise<boolean> {
  try {
    await checkNotifications();
    const activeLang = opts.lang === 'te' ? 'te' : (opts.lang || 'en');
    const isTe = activeLang === 'te';
    const channelId = isTe
      ? (opts.slot === 'morning' ? CHANNEL_TE_MISSED_AM : CHANNEL_TE_MISSED_PM)
      : CHANNEL_VOICE;
    const soundFile = isTe
      ? (opts.slot === 'morning' ? 'telugu_missed_morning.mp3' : 'telugu_missed_evening.mp3')
      : 'default';
    await Notifications.scheduleNotificationAsync({
      content: {
        title: opts.title,
        body: opts.body,
        sound: soundFile as any,
        priority: Notifications.AndroidNotificationPriority.MAX,
        data: {
          kind: 'ai_missed',
          slot: opts.slot || 'evening',
          voiceScript: opts.voiceScript,
          lang: activeLang,
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        channelId,
        seconds: 1,
        repeats: false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function syncAiRoutineReminders(opts: {
  schedule: DailyAiScheduleConfig;
  morning?: any;
  evening?: any;
  weightKg?: number;
  heightCm?: number;
  painAreas?: string[];
  completedToday?: number;
  lang?: string;
  voiceRate?: number;
  userName?: string;
  morningDone?: boolean;
  eveningDone?: boolean;
}): Promise<boolean> {
  try {
    await ensureNotifications();
    await Notifications.cancelScheduledNotificationAsync('ai-coach-morning').catch(() => {});
    await Notifications.cancelScheduledNotificationAsync('ai-coach-afternoon').catch(() => {});
    await Notifications.cancelScheduledNotificationAsync('ai-coach-evening').catch(() => {});
    await Notifications.cancelScheduledNotificationAsync('ai-missed-morning').catch(() => {});
    await Notifications.cancelScheduledNotificationAsync('ai-missed-evening').catch(() => {});

    const activeLang = opts.lang === 'te' ? 'te' : (opts.lang || 'en');
    const isTe = activeLang === 'te';
    const bmiProfile = computeBmiProfile(opts.weightKg, opts.heightCm);
    const friendName = String(opts.userName || '').trim() || (isTe ? 'మిత్రమా' : 'friend');

    const scheduleOne = async (slot: 'morning' | 'evening', enabled: boolean, rawTime: string, plan: any) => {
      if (!enabled) return;
      const parsed = parseTimeOfDay(rawTime);
      if (!parsed) return;
      const coachChannel = isTe
        ? (slot === 'morning' ? CHANNEL_TE_COACH_AM : CHANNEL_TE_COACH_PM)
        : CHANNEL_VOICE;
      const soundFile = isTe
        ? (slot === 'morning' ? 'telugu_morning_coach.mp3' : 'telugu_evening_coach.mp3')
        : 'default';
      const { title, body } = buildDailyReminderNotification({
        slot,
        plan,
        bmiProfile,
        painAreas: opts.painAreas,
        weightKg: opts.weightKg,
        completedToday: opts.completedToday,
      });
      await scheduleWithDelivery({
        identifier: `ai-coach-${slot}`,
        content: {
          title,
          body,
          sound: soundFile as any,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          sticky: false,
          data: {
            kind: 'ai_coach',
            slot,
            voiceScript: plan?.voiceSummary || body,
            lang: activeLang,
            voiceRate: Number(opts.voiceRate || 100),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          channelId: coachChannel,
          hour: parsed.hour,
          minute: parsed.minute,
        },
      });
    };

    const scheduleMissedAlarm = async (slot: 'morning' | 'evening', enabled: boolean, rawTime: string) => {
      if (!enabled) return;
      const parsed = parseTimeOfDay(rawTime);
      if (!parsed) return;
      const offsetMins = slot === 'morning' ? 120 : 90;
      const rawTotalMins = parsed.hour * 60 + parsed.minute + offsetMins;
      const cappedMins = slot === 'morning' ? Math.min(12 * 60 + 30, rawTotalMins) : Math.min(22 * 60, rawTotalMins);
      const missHour = Math.floor(cappedMins / 60) % 24;
      const missMinute = cappedMins % 60;
      const missChannel = isTe
        ? (slot === 'morning' ? CHANNEL_TE_MISSED_AM : CHANNEL_TE_MISSED_PM)
        : CHANNEL_VOICE;
      const missSound = isTe
        ? (slot === 'morning' ? 'telugu_missed_morning.mp3' : 'telugu_missed_evening.mp3')
        : 'default';
      const missTitle = isTe
        ? (slot === 'morning' ? `హలో ${friendName}! ఈరోజు ఉదయం వర్కౌట్ మిస్ అయ్యారు` : `నమస్తే ${friendName}! సాయంత్రం వర్కౌట్ మిస్ అవుతున్నారు`)
        : (slot === 'morning' ? `Hey ${friendName}! You missed today's morning workout` : `Hey ${friendName}! You missed today's evening workout`);
      const missBody = isTe
        ? (slot === 'morning'
          ? 'రోజుకు 10 నిమిషాలైనా సరే — క్రమశిక్షణతో మొదలుపెడితే ఫలితం తప్పకుండా వస్తుంది! ఇప్పుడే ప్రారంభించండి.'
          : 'ఈరోజు మిస్ అవ్వకండి — నిద్రకు ముందే 10 నిమిషాలు వర్కౌట్ చేసి రోజును గెలవండి!')
        : (slot === 'morning'
          ? 'You do not have to be extreme, just consistent. Start a quick 10-minute session now!'
          : 'One evening workout beats zero regrets tomorrow. Finish strong before rest!');

      await scheduleWithDelivery({
        identifier: `ai-missed-${slot}`,
        content: {
          title: missTitle,
          body: missBody,
          sound: missSound as any,
          priority: Notifications.AndroidNotificationPriority.MAX,
          sticky: false,
          data: {
            kind: 'ai_missed',
            slot,
            voiceScript: `${missTitle}. ${missBody}`,
            lang: activeLang,
            voiceRate: Number(opts.voiceRate || 100),
          },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          channelId: missChannel,
          hour: missHour,
          minute: missMinute,
        },
      });
    };

    await scheduleOne('morning', opts.schedule.morningEnabled, opts.schedule.morningTime, opts.morning);
    if (opts.schedule.afternoonEnabled && opts.schedule.afternoonTime) {
      const parsedAft = parseTimeOfDay(opts.schedule.afternoonTime);
      if (parsedAft) {
        const aftTitle = isTe ? `మధ్యాహ్న రిమైండర్ · ${friendName}` : `Midday Reminder · ${friendName}`;
        const aftBody = isTe
          ? 'మీ మధ్యాహ్నం అలవాటు ప్రకారం 7 నిమిషాల లైట్ స్ట్రెచింగ్ చేయండి.'
          : 'Take 7 minutes for a quick midday stretch matched to your habit pattern.';
        const aftVoice = isTe
          ? `హలో ${friendName} గారు! ఇది మీ మధ్యాహ్న చెక్-ఇన్ సమయం. చిన్న స్ట్రెచింగ్ చేయండి.`
          : `Hi ${friendName}, this is your midday check-in. Take 7 minutes for light stretching.`;
        await scheduleWithDelivery({
          identifier: 'ai-coach-afternoon',
          content: {
            title: aftTitle,
            body: aftBody,
            sound: (isTe ? 'telugu_evening_coach.mp3' : 'default') as any,
            priority: Notifications.AndroidNotificationPriority.HIGH,
            sticky: false,
            data: {
              kind: 'ai_coach',
              slot: 'evening',
              voiceScript: aftVoice,
              lang: activeLang,
              voiceRate: Number(opts.voiceRate || 100),
            },
          },
          trigger: {
            type: Notifications.SchedulableTriggerInputTypes.DAILY,
            channelId: isTe ? CHANNEL_TE_COACH_PM : CHANNEL_VOICE,
            hour: parsedAft.hour,
            minute: parsedAft.minute,
          },
        }).catch(() => {});
      }
    }
    await scheduleOne('evening', opts.schedule.eveningEnabled, opts.schedule.eveningTime, opts.evening);
    if (!opts.morningDone) {
      await scheduleMissedAlarm('morning', opts.schedule.morningEnabled, opts.schedule.morningTime);
    }
    if (!opts.eveningDone) {
      await scheduleMissedAlarm('evening', opts.schedule.eveningEnabled, opts.schedule.eveningTime);
    }
    return true;
  } catch (e: any) {
    lastScheduleError = String(e?.message || e);
    return false;
  }
}

async function restoreAiRoutineRemindersFromCache() {
  const [schedule, bundle, prefs] = await Promise.all([
    loadDailyAiSchedule(),
    loadDailyBriefBundle(),
    getVoiceSpeechPrefs(),
  ]);
  if (!bundle?.morning && !bundle?.evening) return;
  await syncAiRoutineReminders({
    schedule,
    morning: bundle.morning,
    evening: bundle.evening,
    weightKg: bundle.snapshot?.weightKg,
    heightCm: bundle.snapshot?.heightCm,
    painAreas: bundle.snapshot?.painAreas,
    completedToday: bundle.snapshot?.completedToday,
    lang: prefs.lang,
    voiceRate: prefs.rate,
  });
}

export async function testAiSlotReminder(opts: {
  slot: 'morning' | 'evening';
  title: string;
  body: string;
  voiceScript: string;
  lang?: string;
  voiceRate?: number;
}): Promise<boolean> {
  try {
    await checkNotifications();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: opts.title,
        body: opts.body,
        sound: 'default' as const,
        priority: Notifications.AndroidNotificationPriority.HIGH,
        data: {
          kind: 'ai_coach',
          slot: opts.slot,
          voiceScript: opts.voiceScript,
          lang: opts.lang || 'en',
          voiceRate: Number(opts.voiceRate || 100),
        },
      },
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        channelId: CHANNEL_VOICE,
        seconds: 2,
        repeats: false,
      },
    });
    return true;
  } catch {
    return false;
  }
}

export async function checkDueAiDailyReminders(): Promise<{
  slot: 'morning' | 'evening';
  title: string;
  body: string;
  voiceScript: string;
} | null> {
  try {
    const schedule = await loadDailyAiSchedule();
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = localDateString(now);
    const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

    const candidates: Array<{ slot: 'morning' | 'evening'; enabled: boolean; time: string }> = [
      { slot: 'morning', enabled: schedule.morningEnabled, time: schedule.morningTime },
      { slot: 'evening', enabled: schedule.eveningEnabled, time: schedule.eveningTime },
    ];
    for (const c of candidates) {
      if (!c.enabled || c.time !== hhmm) continue;
      const firedKey = `@homeworkout/ai-fired-${today}-${c.slot}`;
      if (await AsyncStorage.getItem(firedKey)) continue;
      await AsyncStorage.setItem(firedKey, '1');

      const bundle = await loadDailyBriefBundle();
      const plan = bundle?.[c.slot];
      const bmiProfile = computeBmiProfile(bundle?.snapshot?.weightKg, bundle?.snapshot?.heightCm);
      const { title, body } = buildDailyReminderNotification({
        slot: c.slot,
        plan,
        bmiProfile,
        painAreas: bundle?.snapshot?.painAreas,
        weightKg: bundle?.snapshot?.weightKg,
        completedToday: bundle?.snapshot?.completedToday,
      });
      const voiceScript = plan?.voiceSummary || body;
      const prefs = await getVoiceSpeechPrefs();

      await Notifications.scheduleNotificationAsync({
        content: {
          title,
          body,
          sound: 'default' as const,
          priority: Notifications.AndroidNotificationPriority.HIGH,
          data: { kind: 'ai_coach', slot: c.slot, voiceScript, lang: prefs.lang, voiceRate: prefs.rate },
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
          channelId: CHANNEL_VOICE,
          seconds: 1,
          repeats: false,
        },
      }).catch(() => {});

      if (schedule.autoSpeak) {
        speakCoachText(voiceScript, prefs.lang, prefs.rate);
      }
      return { slot: c.slot, title, body, voiceScript };
    }
  } catch { /* non-fatal */ }
  return null;
}

export async function scheduledReminderCount(): Promise<number> {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    return all.length;
  } catch {
    return 0;
  }
}

/** Fire a notification in 2 seconds so the user can confirm sound/vibration. */
export async function testNotification(): Promise<boolean> {
  try {
    await checkNotifications();
    const sound = await getReminderSound();
    await Notifications.scheduleNotificationAsync({
      content: reminderContent('Reminder sound test', sound),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        channelId: channelFor(sound),
        seconds: 2,
        repeats: false,
      },
    });
    return true;
  } catch (e) {
    console.warn('[reminders] test notification failed', e);
    return false;
  }
}

/** Show a notification immediately (used by the due-time fallback and test). */
export async function notifyNow(title?: string): Promise<boolean> {
  try {
    await checkNotifications();
    const sound = await getReminderSound();
    await Notifications.scheduleNotificationAsync({
      content: reminderContent(title, sound),
      trigger: {
        type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
        channelId: channelFor(sound),
        seconds: 1,
        repeats: false,
      },
    });
    return true;
  } catch (e) {
    console.warn('[reminders] immediate notification failed', e);
    return false;
  }
}

/**
 * Fallback for devices where an exact-minute OS alarm is missed: when the app
 * is open or resumes on the reminder minute, fire it once per date (returns fired IDs).
 */
export async function checkDueReminders(list: any[]): Promise<number[]> {
  const firedIds: number[] = [];
  try {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const hhmm = `${pad(now.getHours())}:${pad(now.getMinutes())}`;
    const expoToday = now.getDay() + 1; // 1=Sunday .. 7=Saturday

    for (const r of list) {
      if (!r || r.enabled === false || Number(r.enabled) === 0) continue;
      const t = parseTimeOfDay(r.time_of_day);
      if (!t || `${pad(t.hour)}:${pad(t.minute)}` !== hhmm) continue;
      const days = toExpoWeekdays(parseDays(r.days_of_week));
      if (!days.includes(expoToday)) continue;

      const key = `@homeworkout/reminder-fired-${today}-${hhmm}-${r.id}`;
      if (await AsyncStorage.getItem(key)) continue;
      await AsyncStorage.setItem(key, '1');
      if (await notifyNow(r.title)) {
        if (r.id) firedIds.push(Number(r.id));
      }
    }
  } catch { /* non-fatal */ }
  return firedIds;
}

export async function cancelReminderIds(ids: number[]) {
  try {
    for (const id of ids) {
      for (const sound of ['beep', 'voice', 'silent']) {
        await Notifications.cancelScheduledNotificationAsync(`reminder-${id}-daily-${sound}`).catch(() => {});
        for (let d = 0; d <= 7; d++) {
          await Notifications.cancelScheduledNotificationAsync(`reminder-${id}-${d}-${sound}`).catch(() => {});
          await Notifications.cancelScheduledNotificationAsync(`reminder-${id}-w${d}-${sound}`).catch(() => {});
        }
      }
    }
  } catch { /* ignore */ }
}
