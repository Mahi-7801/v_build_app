import React from 'react';
import {
  View, StyleSheet, ScrollView, TouchableOpacity, Alert, Platform, Linking, AppState, Modal,
} from 'react-native';
import type { WebViewMessageEvent } from 'react-native-webview';
import { SvgXml } from 'react-native-svg';
import { Text } from '../components/LocalizedText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../navigation/RootNavigator';
import { colors } from '../theme/colors';
import { radius, spacing, typography, shadows } from '../theme/theme';
import { Icon, IconName } from '../components/Icon';
import { Button } from '../components/Button';
import { Brand } from '../components/Brand';
import { C, GradientBox } from '../onboarding/design';
import { useAppStore } from '../store/useAppStore';
import { subscriptionsApi } from '../api/client';
import { formatMoney, formatPoints } from '../points';

const FEATURES: Array<{ icon: IconName; title: string; body: string }> = [
  { icon: 'volume', title: 'Voice TTS & Telugu Coach', body: 'Unlock natural Voice Options, Telugu coach reminders & Health Connect.' },
  { icon: 'dumbbell', title: 'All premium workouts', body: 'Unlock every V_BUILD_PRO plan, including Broad Shoulders and advanced HIIT.' },
  { icon: 'star', title: 'Personalized plans', body: 'Adaptive difficulty based on your level and goals.' },
  { icon: 'clock', title: 'Advanced analytics', body: 'Track calories, streaks and exercise history in detail.' },
  { icon: 'bell', title: 'Smart reminders', body: 'Never miss a session with scheduled workout reminders.' },
  { icon: 'crown', title: 'All features unlocked', body: 'Remove every lock across Settings, Discover, Training, and Report.' },
  { icon: 'award', title: 'Unlimited plans', body: 'Save and follow as many workout plans as you like.' },
  { icon: 'flame', title: 'Fire-point rewards', body: 'Earn points on every workout and unlock member-only prices.' },
  { icon: 'play', title: 'Exercise animations', body: 'Watch proper form with animated exercise demonstrations.' },
  { icon: 'heartPulse', title: 'Detailed progress', body: 'Full history, exercise stats and body-metric tracking.' },
  { icon: 'target', title: 'Priority support', body: 'Get help faster with dedicated member support.' },
];

const NativeWebView = Platform.OS !== 'web'
  ? (require('react-native-webview').WebView as typeof import('react-native-webview').WebView)
  : null;

const RAZORPAY_SHIELD_SVG = `<svg viewBox="0 0 120 138" fill="none">
  <defs>
    <linearGradient id="sg" x1="20" y1="10" x2="100" y2="128" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#EF4444"/>
      <stop offset="50%" stop-color="#DC2626"/>
      <stop offset="100%" stop-color="#7F1D1D"/>
    </linearGradient>
    <radialGradient id="gl" cx="50%" cy="44%" r="48%">
      <stop offset="0%" stop-color="#E50914" stop-opacity="0.9"/>
      <stop offset="100%" stop-color="#450A0A" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <path d="M60 6L108 24V64C108 95 87 119 60 132C33 119 12 95 12 64V24L60 6Z" fill="url(#sg)"/>
  <path d="M60 12L102 28V64C102 91 83 113 60 125C37 113 18 91 18 64V28L60 12Z" fill="#991B1B" stroke="#FCA5A5" stroke-opacity="0.35" stroke-width="1.5"/>
  <circle cx="60" cy="64" r="32" fill="url(#gl)"/>
</svg>`;

const RAZORPAY_MARK_SVG = `<svg viewBox="0 0 24 24" fill="none">
  <path d="M14.5 2L8 12.5H12.2L9.5 22L18 9.5H13.4L14.5 2Z" fill="#260B0E"/>
  <path d="M18.2 5L14.8 10.6H17.5L15.6 17.5L21.5 8.5H18.3L18.2 5Z" fill="#EF4444"/>
</svg>`;

export default function ProScreen() {
  const nav = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user, refreshUser, refreshConfig, pointsTarget, proDiscountPercent, proPriceCents, supportEmail, supportAddress, paymentCurrency } = useAppStore();
  const [busy, setBusy] = React.useState(false);
  const [awaitingPayment, setAwaitingPayment] = React.useState(false);
  const [checkoutUrl, setCheckoutUrl] = React.useState<string | null>(null);
  const [webLoading, setWebLoading] = React.useState(true);
  const [payStatus, setPayStatus] = React.useState<{
    tone: 'error' | 'info' | 'success'; title: string; message: string; url?: string;
  } | null>(null);

  // Always derive the price from the admin-editable config so a price changed
  // in Admin Settings shows up for existing users without re-login.
  const points = Number(user?.points || 0);
  const hasFireReward = points >= pointsTarget;
  const discount = hasFireReward ? proDiscountPercent : 0;
  const priceCents = hasFireReward
    ? Math.round(proPriceCents * (100 - proDiscountPercent) / 100)
    : proPriceCents;
  const priceText = formatMoney(priceCents / 100, paymentCurrency);
  const monthlyText = formatMoney(priceCents / 100 / 12, paymentCurrency);

  // Refresh pricing when the PRO screen opens and when the app returns from background.
  useFocusEffect(React.useCallback(() => { refreshConfig(); }, [refreshConfig]));
  React.useEffect(() => {
    const onForeground = (state: string) => { if (state === 'active') refreshConfig(); };
    const subscription = AppState.addEventListener('change', onForeground);
    return () => subscription.remove();
  }, [refreshConfig]);

  /** Called when checkout finishes inside the WebView (or while polling) after payment. */
  const confirmPayment = React.useCallback(async (manualCheck = false) => {
    try {
      const { data } = await subscriptionsApi.status();
      if (data.isPro) {
        setCheckoutUrl(null);
        setAwaitingPayment(false);
        setPayStatus({
          tone: 'success',
          title: 'Payment complete',
          message: 'PRO is active. All premium workouts are unlocked.',
        });
        await refreshUser();
        useAppStore.getState().bumpCatalog();
        Alert.alert('Payment complete', 'PRO is active. All premium workouts are unlocked.');
        nav.goBack();
        return true;
      }
      if (manualCheck) {
        setPayStatus((prev) => ({
          tone: 'info',
          title: 'Waiting for confirmation',
          message: 'Payment has not been confirmed yet. Finish checkout inside the app window, then tap Check status.',
          url: prev?.url,
        }));
      }
    } catch { /* keep waiting */ }
    return false;
  }, [nav, refreshUser]);

  React.useEffect(() => {
    if (!awaitingPayment) return;
    const onState = (state: string) => { if (state === 'active') confirmPayment(); };
    const subscription = AppState.addEventListener('change', onState);
    const linkSub = Linking.addEventListener('url', () => { confirmPayment(); });
    const onFocus = () => { confirmPayment(); };
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.addEventListener('focus', onFocus);
    }
    const poll = setInterval(() => {
      if (Platform.OS === 'web' || AppState.currentState === 'active') confirmPayment();
    }, 2500);
    return () => {
      subscription.remove();
      linkSub.remove();
      clearInterval(poll);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.removeEventListener('focus', onFocus);
      }
    };
  }, [awaitingPayment, confirmPayment]);

  const subscribe = async () => {
    setPayStatus(null);
    if (!user) {
      setPayStatus({ tone: 'info', title: 'Sign in required', message: 'Please sign in before subscribing.' });
      Alert.alert('Sign in required', 'Please sign in before subscribing.');
      nav.navigate('Auth');
      return;
    }
    setBusy(true);
    try {
      // Secret Razorpay keys remain strictly on the server. The app receives the
      // hosted checkout URL and renders it inside an in-app checkout modal.
      const { data } = await subscriptionsApi.createPaymentLink();
      if (!data?.url) throw new Error('no_checkout_url');
      setAwaitingPayment(true);
      if (Platform.OS === 'web' && typeof window !== 'undefined') {
        window.open(data.url, '_blank', 'noopener,noreferrer');
        setPayStatus({
          tone: 'info',
          title: 'Complete your payment',
          message: 'Finish checkout in the opened browser tab. PRO unlocks automatically once confirmed.',
          url: data.url,
        });
      } else {
        setWebLoading(true);
        setCheckoutUrl(data.url);
        setPayStatus({
          tone: 'info',
          title: 'Checkout ready',
          message: 'Complete checkout inside the payment window. PRO unlocks automatically once confirmed.',
          url: data.url,
        });
      }
    } catch (e: any) {
      const message = e?.response?.data?.message
        || 'Payment is not available yet. Ask the admin to add Razorpay keys in Settings.';
      setPayStatus({ tone: 'error', title: 'Payment unavailable', message });
      Alert.alert('Payment unavailable', message);
    } finally { setBusy(false); }
  };

  const openInAppOrWeb = (url: string) => {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      window.open(url, '_blank', 'noopener,noreferrer');
    } else {
      setWebLoading(true);
      setCheckoutUrl(url);
    }
  };

  const handleWebViewMessage = (ev: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(ev.nativeEvent.data);
      if (msg?.type !== 'payment_result') return;
      if (msg.ok) {
        setCheckoutUrl(null);
        confirmPayment(true);
      } else {
        const currentUrl = checkoutUrl || payStatus?.url;
        setCheckoutUrl(null);
        setAwaitingPayment(false);
        setPayStatus({
          tone: 'error',
          title: 'Payment not completed',
          message: 'Checkout was cancelled or failed. You can retry payment anytime.',
          url: currentUrl,
        });
      }
    } catch { /* ignore non-JSON messages from payment provider scripts */ }
  };

  const handleCheckoutRequest = (url: string) => {
    if (!url) return true;
    if (url.startsWith('homeworkout://')) {
      const failed = url.includes('status=failed') || url.includes('status=cancel');
      const currentUrl = checkoutUrl || payStatus?.url;
      setCheckoutUrl(null);
      if (failed) {
        setAwaitingPayment(false);
        setPayStatus({
          tone: 'error',
          title: 'Payment not completed',
          message: 'Checkout was cancelled. You can retry payment anytime.',
          url: currentUrl,
        });
      } else {
        confirmPayment(true);
      }
      return false;
    }
    if (/^(upi|tez|phonepe|paytmmp|gpay|credpay|bhim):/i.test(url)) {
      Linking.openURL(url).catch(() => {
        Alert.alert('UPI app unavailable', 'Please pay using UPI ID, Card, or Netbanking inside checkout.');
      });
      return false;
    }
    return true;
  };

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => nav.goBack()} style={styles.iconBtn} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
          <Icon name="close" size={20} color={colors.text} />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.hero}>
          <View style={styles.crownWrap}>
            <Icon name="crown" size={38} color="#FDE047" />
          </View>
          <View style={styles.brandRow}>
            <Brand size={26} centered />
            <View style={styles.proTag}>
              <Text style={styles.proTagText}>V_BUILD_PRO</Text>
            </View>
          </View>
          <Text style={styles.heroTitle}>Unlock every V_BUILD_PRO feature</Text>
          <Text style={styles.heroSub}>
            Unlock all locked workouts, Voice Options (TTS), Telugu coach alerts, Languages, Health Connect &amp; Custom Builder.
          </Text>
        </View>

        <View style={styles.features}>
          {FEATURES.map((f) => (
            <View key={f.title} style={styles.feature}>
              <View style={styles.featureIcon}>
                <Icon name={f.icon} size={20} color={colors.primaryLight} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.featureTitle}>{f.title}</Text>
                <Text style={styles.featureBody}>{f.body}</Text>
              </View>
            </View>
          ))}
        </View>

        {!user?.is_pro ? (
          <View style={styles.planCard}>
            <View style={styles.planTop}>
              <Text style={styles.planName}>Yearly</Text>
              <View style={styles.saveChip}>
                <Text style={styles.saveText}>
                  {discount > 0 ? `${proDiscountPercent}% FIRE REWARD` : 'SAVE 50%'}
                </Text>
              </View>
            </View>
            {discount > 0 && <Text style={styles.oldPrice}>{formatMoney(proPriceCents / 100, paymentCurrency)}</Text>}
            <Text style={[styles.price, discount > 0 && { marginTop: 2 }]}>
              {priceText}<Text style={styles.per}>/year</Text>
            </Text>
            <Text style={styles.priceSub}>
              {discount > 0
                ? `${proDiscountPercent}% off applied from your ${formatPoints(points)} fire points`
                : `Just ${monthlyText} per month`}
            </Text>
            {discount === 0 && (
              <View style={styles.pointsProgress}>
                <View style={styles.pointsTrack}>
                  <View style={[styles.pointsFill, { width: `${Math.min(100, points / pointsTarget * 100)}%` }]} />
                </View>
                <Text style={styles.pointsHint}>
                  {formatPoints(points)} / {formatPoints(pointsTarget)} fire points · reach 5,000 for {proDiscountPercent}% off
                </Text>
              </View>
            )}
          </View>
        ) : (
          <View style={styles.membershipBanner}>
            <View style={styles.membershipRow}>
              <Icon name="crown" size={18} color="#F59E0B" />
              <Text style={styles.membershipTitle}>V_BUILD_PRO ACTIVE</Text>
            </View>
            <Text style={styles.membershipSub}>
              All V_BUILD_PRO routines, Voice TTS, Telugu coach alerts, Languages, Health Connect &amp; statistics are unlocked.
            </Text>
          </View>
        )}
      </ScrollView>

      <View style={styles.footer}>
        {!!payStatus && (
          <View style={[
            styles.statusBanner,
            payStatus.tone === 'error' ? styles.statusBannerErr
              : payStatus.tone === 'success' ? styles.statusBannerOk
              : styles.statusBannerInfo,
          ]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.statusBannerTitle}>{payStatus.title}</Text>
              <Text style={styles.statusBannerMsg}>{payStatus.message}</Text>
              {!!payStatus.url && (
                <View style={styles.statusActions}>
                  <TouchableOpacity
                    onPress={() => openInAppOrWeb(payStatus.url!)}
                    style={styles.statusBtn}
                  >
                    <Text style={styles.statusBtnText}>Open checkout</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={() => confirmPayment(true)} style={styles.statusBtnOutline}>
                    <Text style={styles.statusBtnOutlineText}>Check status</Text>
                  </TouchableOpacity>
                </View>
              )}
            </View>
            <TouchableOpacity onPress={() => setPayStatus(null)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
              <Icon name="close" size={14} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}
        {user?.is_pro ? (
          <GradientBox radius={20} style={styles.activeCard} colors={['#E50914', '#8B0710']}>
            <View style={styles.activeCrown}>
              <Icon name="crown" size={28} color={colors.white} />
            </View>
            <View style={{ flex: 1 }}>
              <View style={styles.activeTitleRow}>
                <Text style={styles.activeTitle}>V_BUILD_PRO ACTIVE</Text>
                <View style={styles.activeCheck}>
                  <Icon name="check" size={12} color="#E50914" strokeWidth={3} />
                </View>
              </View>
              <Text style={styles.activeSub}>All V_BUILD_PRO features unlocked</Text>
              <Text style={styles.activePlan}>Full membership · Zero locks</Text>
            </View>
          </GradientBox>
        ) : (
          <Button
            title="Unlock V_BUILD_PRO"
            onPress={subscribe}
            loading={busy}
            full
            icon={<Icon name="crown" size={18} color="#FDE047" />}
          />
        )}
        <TouchableOpacity
          onPress={() => nav.goBack()}
          style={styles.maybe}
          hitSlop={{ top: 10, bottom: 10, left: 20, right: 20 }}
        >
          <Text style={styles.maybeText}>Maybe later</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => Linking.openURL(`mailto:${supportEmail || 'support@vbuild.app'}?subject=PRO%20support`).catch(() => {})}
          style={styles.support}
        >
          <Icon name="info" size={15} color={colors.primaryLight} />
          <Text style={styles.supportText}>Priority support — {supportEmail || 'contact us'}</Text>
        </TouchableOpacity>
        {!!supportAddress && <Text style={styles.supportAddress}>{supportAddress}</Text>}
      </View>

      {Platform.OS !== 'web' && !!NativeWebView && (
        <Modal
          visible={!!checkoutUrl}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => { setCheckoutUrl(null); confirmPayment(false); }}
        >
          <View style={styles.webModalBackdrop}>
            {!!checkoutUrl && (
              <NativeWebView
                source={{ uri: checkoutUrl }}
                style={{ flex: 1, backgroundColor: 'transparent' }}
                containerStyle={{ flex: 1, backgroundColor: 'transparent' }}
                javaScriptEnabled
                domStorageEnabled
                thirdPartyCookiesEnabled
                sharedCookiesEnabled
                mixedContentMode="compatibility"
                startInLoadingState={false}
                setSupportMultipleWindows={false}
                originWhitelist={['https://*', 'http://*', 'about:*', 'homeworkout://*']}
                onLoadStart={() => setWebLoading(true)}
                onLoadEnd={() => setWebLoading(false)}
                onMessage={handleWebViewMessage}
                onNavigationStateChange={(navState) => {
                  if (/\/api\/payments\/(callback|checkout-verify)/i.test(navState.url || '') && !navState.loading) {
                    confirmPayment(false);
                  }
                }}
                onShouldStartLoadWithRequest={(req) => handleCheckoutRequest(req.url)}
              />
            )}
            {webLoading && (
              <View style={styles.rzpSplashOverlay} pointerEvents="box-none">
                <View style={styles.rzpSplashSheet}>
                  <View style={styles.rzpShieldWrap}>
                    <SvgXml xml={RAZORPAY_SHIELD_SVG} width={116} height={134} />
                  </View>
                  <View style={styles.rzpSecuredRow}>
                    <Text style={styles.rzpSecuredLabel}>Secured By</Text>
                    <SvgXml xml={RAZORPAY_MARK_SVG} width={16} height={16} />
                    <Text style={styles.rzpSecuredBrand}>Razorpay</Text>
                  </View>
                </View>
              </View>
            )}
          </View>
        </Modal>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.canvas,
  },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadows.card,
  },
  content: {
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.xl,
  },
  hero: {
    alignItems: 'center',
    paddingTop: spacing.xs,
    paddingBottom: spacing.lg,
  },
  crownWrap: {
    width: 78,
    height: 78,
    borderRadius: 39,
    backgroundColor: '#1A080C',
    borderWidth: 2,
    borderColor: '#E50914',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#E50914',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: spacing.md,
  },
  proTag: {
    backgroundColor: '#E50914',
    borderWidth: 1,
    borderColor: '#FF5A65',
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: radius.sm,
  },
  proTagText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 0.8,
  },
  heroTitle: {
    ...typography.h2,
    fontSize: 22,
    color: colors.primaryLight,
    marginTop: spacing.sm,
    textAlign: 'center',
  },
  heroSub: {
    ...typography.body,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textSecondary,
    marginTop: spacing.xs,
    textAlign: 'center',
    paddingHorizontal: spacing.sm,
  },
  features: {
    marginTop: spacing.md,
    gap: spacing.md,
  },
  feature: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: spacing.md,
    ...shadows.card,
  },
  featureIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#260B0E', borderWidth: 1, borderColor: '#52141A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  featureTitle: {
    ...typography.bodyBold,
    color: colors.text,
  },
  featureBody: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 3,
  },
  planCard: {
    marginTop: spacing.xl,
    backgroundColor: '#16090C',
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 2,
    borderColor: '#E50914',
    ...shadows.card,
  },
  planTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  planName: {
    ...typography.h3,
    color: colors.text,
  },
  saveChip: {
    backgroundColor: '#E50914',
    borderWidth: 1,
    borderColor: '#FF5A65',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  saveText: {
    ...typography.tiny,
    color: '#FFFFFF',
    fontWeight: '900',
  },
  oldPrice: {
    ...typography.body,
    color: colors.textMuted,
    textDecorationLine: 'line-through',
    marginTop: spacing.md,
  },
  price: {
    ...typography.h1,
    color: colors.primaryLight,
    marginTop: spacing.md,
  },
  per: {
    ...typography.body,
    color: colors.textSecondary,
  },
  priceSub: {
    ...typography.caption,
    color: colors.textSecondary,
    marginTop: 2,
  },
  pointsProgress: { marginTop: spacing.md },
  pointsTrack: { height: 7, borderRadius: 4, backgroundColor: '#23232C', overflow: 'hidden' },
  pointsFill: { height: 7, borderRadius: 4, backgroundColor: '#EF4444' },
  pointsHint: { ...typography.tiny, color: colors.textMuted, marginTop: 6 },
  membershipBanner: {
    marginTop: spacing.xl,
    backgroundColor: '#18080C',
    borderRadius: radius.lg,
    padding: spacing.lg,
    borderWidth: 1.5,
    borderColor: '#EF4444',
    ...shadows.card,
  },
  membershipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  membershipTitle: {
    fontSize: 13,
    fontWeight: '900',
    color: '#FFFFFF',
    letterSpacing: 0.8,
  },
  membershipSub: {
    fontSize: 12,
    lineHeight: 18,
    color: '#FBBF24',
    marginTop: 6,
    fontWeight: '500',
  },
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: Platform.OS === 'ios' ? spacing.xl : spacing.md,
    backgroundColor: colors.canvas,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  activeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 16,
    shadowColor: '#E50914',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  activeCrown: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: 'rgba(255,255,255,0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.4)',
  },
  activeTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  activeTitle: {
    color: C.white,
    fontSize: 15,
    fontWeight: '900',
    letterSpacing: 0.9,
  },
  activeCheck: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: C.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  activeSub: {
    color: C.white,
    fontSize: 13,
    fontWeight: '700',
    marginTop: 4,
  },
  activePlan: {
    color: 'rgba(255,255,255,0.88)',
    fontSize: 11,
    marginTop: 2,
    fontWeight: '600',
  },
  maybe: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 8,
  },
  maybeText: {
    ...typography.caption,
    color: colors.textSecondary,
    fontWeight: '700',
    fontSize: 13,
  },
  support: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 8 },
  supportText: { ...typography.tiny, color: colors.primaryLight, fontWeight: '800' },
  supportAddress: {
    ...typography.tiny, color: colors.textMuted,
    textAlign: 'center', paddingBottom: 6, lineHeight: 15,
  },
  statusBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: radius.md,
    borderWidth: 1,
    padding: 11,
    marginBottom: 10,
  },
  statusBannerErr: { backgroundColor: '#2A0B0E', borderColor: '#7F1D1D' },
  statusBannerInfo: { backgroundColor: '#260B0E', borderColor: '#52141A' },
  statusBannerOk: { backgroundColor: '#260B0E', borderColor: '#EF4444' },
  statusBannerTitle: { color: colors.text, fontSize: 12, fontWeight: '900' },
  statusBannerMsg: { color: colors.textSecondary, fontSize: 11, marginTop: 2, lineHeight: 16 },
  statusActions: { flexDirection: 'row', gap: 8, marginTop: 8 },
  statusBtn: { backgroundColor: colors.primary, borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 6 },
  statusBtnText: { color: colors.white, fontSize: 11, fontWeight: '800' },
  statusBtnOutline: {
    backgroundColor: colors.surface, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.primary,
    paddingHorizontal: 11, paddingVertical: 6,
  },
  statusBtnOutlineText: { color: colors.primaryLight, fontSize: 11, fontWeight: '800' },
  webModalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.42)' },
  rzpSplashOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'flex-end',
  },
  rzpSplashSheet: {
    height: '58%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 56,
    paddingBottom: 32,
  },
  rzpShieldWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  rzpSecuredRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rzpSecuredLabel: { color: '#A1A1AA', fontSize: 13, fontWeight: '500' },
  rzpSecuredBrand: { color: '#FFFFFF', fontSize: 15, fontWeight: '800', fontStyle: 'italic' },
});
