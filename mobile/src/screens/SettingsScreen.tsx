import React, { useState } from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, Switch, Alert, Image, Linking, Share, Platform,
} from 'react-native';
import { Text } from '../components/LocalizedText';
import { getInstalledAppVersion, isNewerVersion } from '../version';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { Icon, IconName } from '../components/Icon';
import { useAppStore } from '../store/useAppStore';
import { resolveAssetUrl } from '../api/client';
import { label } from '../i18n/labels';
import { resetTo } from '../navigation/navigationRef';
import { ScreenEnter } from '../components/ScreenEnter';
import { EditProfileModal } from '../components/EditProfileModal';
import { SelectModal, type SelectOption } from '../components/SelectModal';

const LANGUAGES = [
  { code: 'en', label: 'Default' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
  { code: 'de', label: 'Deutsch' },
  { code: 'it', label: 'Italiano' },
  { code: 'pt', label: 'Português' },
  { code: 'ru', label: 'Русский' },
  { code: 'ja', label: '日本語' },
  { code: 'zh_CN', label: '简体中文' },
  { code: 'ko', label: '한국어' },
];

export default function SettingsScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    user, settings, lang, changeLanguage, updateSettings, signOut,
    latestAppVersion, appUpdateUrl, supportEmail,
  } = useAppStore();
  const isPro = !!user?.is_pro;
  const { version: appVersion, buildCode } = getInstalledAppVersion();
  const isNewer = isNewerVersion(latestAppVersion, appVersion);

  const [editOpen, setEditOpen] = useState(false);
  const [langModalOpen, setLangModalOpen] = useState(false);
  const [avatarError, setAvatarError] = useState(false);

  React.useEffect(() => { setAvatarError(false); }, [user?.avatar_url]);

  const avatarUri = !avatarError && user?.avatar_url
    ? (resolveAssetUrl(user.avatar_url) || user.avatar_url)
    : null;

  const openEditProfile = () => {
    if (!user) {
      Alert.alert('Sign in required', 'Sign in to edit and save your profile.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign In', onPress: () => resetTo('Auth') },
      ]);
      return;
    }
    setEditOpen(true);
  };

  const openPro = () => nav.navigate('Pro');

  const shareWithFriends = async () => {
    try {
      if (Share && typeof Share.share === 'function') {
        await Share.share({
          message: 'Try Home Workout - no equipment needed! https://play.google.com/store/apps/details?id=homeworkout.homeworkouts.noequipment',
        });
        return;
      }
    } catch { /* fall through */ }
    Alert.alert('Share', 'Invite friends to try Home Workout!');
  };

  const rateUs = async () => {
    const url = Platform.OS === 'ios'
      ? 'https://apps.apple.com/app/home-workout/id1170884327'
      : 'https://play.google.com/store/apps/details?id=homeworkout.homeworkouts.noequipment';
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Rate us', 'Open the app store to leave a rating.');
    }
  };

  const sendFeedback = async () => {
    const email = supportEmail || 'support@vbuild.app';
    const url = `mailto:${email}?subject=${encodeURIComponent('Home Workout feedback')}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Feedback', `Write to us at ${email}`);
    }
  };

  const currentLangLabel = isPro
    ? (LANGUAGES.find((l) => l.code === lang)?.label || 'Default')
    : 'Default';
  const langOptions: SelectOption[] = LANGUAGES.map((l) => ({ label: l.label, value: l.code }));

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        <ScreenEnter>
          {/* Header */}
          <View style={styles.header}>
            <Text style={styles.headerTitle}>SETTINGS</Text>
          </View>

          {/* Primary Settings Card */}
          <View style={styles.groupCard}>
            <SettingsTileRow
              icon="droplet"
              iconBg="#260B0E"
              title="Workout Settings"
              onPress={() => nav.navigate('WorkoutSettings')}
            />
            <SettingsTileRow
              icon="settings"
              iconBg="#260B0E"
              title="General Settings"
              onPress={() => nav.navigate('GeneralSettings')}
            />
            <SettingsTileRow
              icon="mic"
              iconBg="#260B0E"
              title="Voice Options (TTS)"
              locked={!isPro}
              onPress={() => isPro ? nav.navigate('VoiceOptions') : openPro()}
            />
            <SettingsTileRow
              icon="messageSquare"
              iconBg="#260B0E"
              title="Suggest Other Features"
              onPress={() => nav.navigate('SuggestFeatures')}
            />
            <SettingsTileRow
              icon="globe"
              iconBg="#260B0E"
              title="Language Options"
              subtitle={isPro ? currentLangLabel : `${currentLangLabel} · Unlock with V_BUILD_PRO`}
              locked={!isPro}
              onPress={() => isPro ? setLangModalOpen(true) : openPro()}
            />
            <TouchableOpacity
              style={[styles.row, styles.rowLast]}
              activeOpacity={0.75}
              onPress={() => { if (!isPro) openPro(); }}
              disabled={isPro}
            >
              <View style={[styles.iconSquare, { backgroundColor: '#260B0E' }]}>
                <Icon name="heartPulse" size={20} color="#EF4444" />
              </View>
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>Sync to Health Connect</Text>
                {!isPro && <Text style={styles.rowSub}>Locked · Unlock V_BUILD_PRO</Text>}
              </View>
              {isPro ? (
                <Switch
                  value={!!settings?.health_connect_on}
                  onValueChange={(v) => updateSettings({ health_connect_on: v } as any)}
                  trackColor={{ false: '#2A2A35', true: '#E50914' }}
                  thumbColor="#FFFFFF"
                />
              ) : (
                <View style={styles.lockBadge}>
                  <Icon name="lock" size={12} color="#F59E0B" />
                  <Text style={styles.lockBadgeText}>PRO</Text>
                </View>
              )}
            </TouchableOpacity>
          </View>

          {/* Community & V_BUILD_PRO Membership Card */}
          <View style={styles.groupCard}>
            <SettingsTileRow
              icon="share"
              iconBg="#260B0E"
              title="Share with friends"
              onPress={shareWithFriends}
              hideChevron
            />
            <SettingsTileRow
              icon="star"
              iconBg="#260B0E"
              title="Rate us"
              onPress={rateUs}
              hideChevron
            />
            <SettingsTileRow
              icon="pencil"
              iconBg="#260B0E"
              title="Feedback"
              onPress={sendFeedback}
              hideChevron
            />
            <TouchableOpacity
              style={[styles.row, styles.rowLast]}
              activeOpacity={0.8}
              onPress={openPro}
            >
              <View style={[styles.iconSquare, { backgroundColor: '#E50914', borderColor: '#FF5A65' }]}>
                <Icon name="crown" size={19} color="#FDE047" />
              </View>
              <View style={styles.rowBody}>
                <Text style={[styles.rowTitleBold, { color: '#EF4444' }]}>V_BUILD_PRO</Text>
                <Text style={styles.rowSub}>
                  {isPro ? 'All PRO features & workouts unlocked' : 'Unlock all locked PRO functionalities'}
                </Text>
              </View>
              <View style={[styles.proActionPill, isPro && styles.proActionPillOn]}>
                <Text style={[styles.proActionText, isPro && styles.proActionTextOn]}>
                  {isPro ? 'ACTIVE' : 'UNLOCK'}
                </Text>
              </View>
            </TouchableOpacity>
          </View>

          {/* Account & Personal Coach Card */}
          <View style={styles.groupCard}>
            <TouchableOpacity style={styles.row} activeOpacity={0.7} onPress={openEditProfile}>
              {avatarUri ? (
                <Image source={{ uri: avatarUri }} style={styles.avatarThumb} onError={() => setAvatarError(true)} />
              ) : (
                <View style={[styles.iconSquare, { backgroundColor: '#E50914', borderColor: '#EF4444' }]}>
                  <Text style={styles.avatarInit}>{(user?.display_name || 'G').charAt(0).toUpperCase()}</Text>
                </View>
              )}
              <View style={styles.rowBody}>
                <Text style={styles.rowTitle}>{user?.display_name || 'Guest'}</Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {user?.email || 'Sign in to sync workouts & reminders'}
                </Text>
              </View>
              <Icon name="chevron" size={16} color="#9CA3AF" />
            </TouchableOpacity>

            <SettingsTileRow
              icon="sparkles"
              iconBg="#260B0E"
              title="Personal Coach & Timers"
              subtitle={isPro ? 'Customize workout plan & voice times' : 'Locked · Unlock V_BUILD_PRO'}
              locked={!isPro}
              onPress={() => isPro ? nav.navigate('AiPlan', { initialMode: 'ai' }) : openPro()}
            />

            {isNewer && !!appUpdateUrl && (
              <SettingsTileRow
                icon="crown"
                iconBg="#260B0E"
                title={`Update available (v${latestAppVersion})`}
                subtitle="Tap to install the latest release"
                onPress={() => Linking.openURL(appUpdateUrl).catch(() => Alert.alert('Update link', appUpdateUrl))}
              />
            )}

            {user ? (
              <TouchableOpacity
                style={[styles.row, styles.rowLast]}
                activeOpacity={0.7}
                onPress={() => {
                  Alert.alert('Sign out', 'Are you sure you want to sign out?', [
                    { text: 'Cancel', style: 'cancel' },
                    {
                      text: 'Sign out',
                      style: 'destructive',
                      onPress: async () => {
                        await signOut();
                        resetTo('Auth');
                      },
                    },
                  ]);
                }}
              >
                <View style={[styles.iconSquare, { backgroundColor: '#260B0E' }]}>
                  <Icon name="logout" size={19} color="#FF4D5A" />
                </View>
                <Text style={[styles.rowTitle, { color: '#FF4D5A' }]}>{label(lang, 'signOut')}</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.row, styles.rowLast]}
                activeOpacity={0.7}
                onPress={() => resetTo('Auth')}
              >
                <View style={[styles.iconSquare, { backgroundColor: '#260B0E' }]}>
                  <Icon name="user" size={19} color="#EF4444" />
                </View>
                <Text style={[styles.rowTitle, { color: '#EF4444' }]}>{label(lang, 'signIn')}</Text>
                <Icon name="chevron" size={16} color="#9CA3AF" />
              </TouchableOpacity>
            )}
          </View>

          <Text style={styles.version}>V_build · Version {appVersion} ({buildCode})</Text>
        </ScreenEnter>
      </ScrollView>

      <EditProfileModal visible={editOpen} onClose={() => setEditOpen(false)} />
      <SelectModal
        visible={langModalOpen}
        title={label(lang, 'language')}
        options={langOptions}
        selected={lang}
        onSelect={(v) => { changeLanguage(String(v)); setLangModalOpen(false); }}
        onClose={() => setLangModalOpen(false)}
      />
    </SafeAreaView>
  );
}

function SettingsTileRow({
  icon, iconBg, title, subtitle, onPress, hideChevron, isLast, locked,
}: {
  icon: IconName;
  iconBg: string;
  title: string;
  subtitle?: string;
  onPress: () => void;
  hideChevron?: boolean;
  isLast?: boolean;
  locked?: boolean;
}) {
  return (
    <TouchableOpacity
      style={[styles.row, isLast && styles.rowLast]}
      activeOpacity={0.7}
      onPress={onPress}
    >
      <View style={[styles.iconSquare, { backgroundColor: iconBg }]}>
        <Icon name={icon} size={19} color="#EF4444" />
      </View>
      <View style={styles.rowBody}>
        <Text style={[styles.rowTitle, locked && { color: '#71717A' }]}>{title}</Text>
        {!!subtitle && <Text style={styles.rowSub}>{subtitle}</Text>}
      </View>
      {locked ? (
        <View style={styles.lockBadge}>
          <Icon name="lock" size={12} color="#8A5200" />
          <Text style={styles.lockBadgeText}>PRO</Text>
        </View>
      ) : (
        !hideChevron && <Icon name="chevron" size={16} color="#52525B" />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0A0A0D' },
  scroll: { paddingBottom: 36 },

  header: { paddingHorizontal: 18, paddingTop: 12, paddingBottom: 14 },
  headerTitle: { fontSize: 22, fontWeight: '900', color: '#EF4444', letterSpacing: -0.3 },

  groupCard: {
    marginHorizontal: 18, marginBottom: 14,
    backgroundColor: '#121216', borderRadius: 18, overflow: 'hidden',
    borderWidth: 1, borderColor: '#23232C',
    shadowColor: '#000000', shadowOpacity: 0.35, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 2,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: 15,
    paddingHorizontal: 16, paddingVertical: 15,
    borderBottomWidth: 1, borderBottomColor: '#1C1C24',
  },
  rowLast: { borderBottomWidth: 0 },
  iconSquare: {
    width: 38, height: 38, borderRadius: 11, borderWidth: 1, borderColor: '#52141A',
    alignItems: 'center', justifyContent: 'center',
  },
  avatarThumb: { width: 38, height: 38, borderRadius: 11, backgroundColor: '#1A1A22' },
  avatarInit: { color: '#FFFFFF', fontSize: 16, fontWeight: '900' },
  rowBody: { flex: 1 },
  rowTitle: { fontSize: 16, fontWeight: '600', color: '#FFFFFF' },
  rowTitleBold: { fontSize: 16, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.3 },
  rowSub: { fontSize: 12, color: '#A1A1AA', marginTop: 2 },

  lockBadge: {
    flexDirection: 'row', alignItems: 'center', gap: 4,
    backgroundColor: '#2A1809', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4,
    borderWidth: 1, borderColor: '#52340B',
  },
  lockBadgeText: { fontSize: 10, fontWeight: '900', color: '#F59E0B', letterSpacing: 0.4 },

  proActionPill: {
    backgroundColor: '#E50914', borderWidth: 1, borderColor: '#FF5A65',
    borderRadius: 999, paddingHorizontal: 14, paddingVertical: 6,
    shadowColor: '#E50914', shadowOpacity: 0.4, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: 3,
  },
  proActionPillOn: { backgroundColor: '#1A070A', borderWidth: 1.5, borderColor: '#EF4444', shadowOpacity: 0.15 },
  proActionText: { fontSize: 11, fontWeight: '900', color: '#FFFFFF', letterSpacing: 0.6 },
  proActionTextOn: { color: '#FFFFFF' },

  version: { fontSize: 11, color: '#71717A', textAlign: 'center', marginTop: 10 },
});
