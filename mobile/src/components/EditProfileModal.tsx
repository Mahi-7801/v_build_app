import React from 'react';
import { View, StyleSheet, Modal, TouchableOpacity, TextInput, KeyboardAvoidingView, Platform, Alert, Image, ActivityIndicator } from 'react-native';
import { Text } from './LocalizedText';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system';
import { colors } from '../theme/colors';
import { radius, spacing, typography } from '../theme/theme';
import { Icon } from './Icon';
import { usersApi, apiMessage, resolveAssetUrl } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { resetTo } from '../navigation/navigationRef';
import type { User } from '../types';

const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

async function readImageUriAsBase64(uri: string): Promise<string> {
  if (!uri) return '';
  try {
    const ModernFile = (FileSystem as any)?.File;
    if (ModernFile) {
      const f = new ModernFile(uri);
      if (typeof f.base64 === 'function') {
        const res = await f.base64();
        if (res) return String(res).replace(/\s+/g, '');
      }
    }
  } catch { /* fall through */ }

  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const LegacyFS = require('expo-file-system/legacy');
    if (LegacyFS?.readAsStringAsync) {
      const res = await LegacyFS.readAsStringAsync(uri, { encoding: 'base64' });
      if (res) return String(res).replace(/\s+/g, '');
    }
  } catch { /* fall through */ }

  try {
    const response = await fetch(uri);
    const blob = await response.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('FileReader failed'));
      reader.readAsDataURL(blob);
    });
    const idx = dataUrl.indexOf(',');
    return idx >= 0 ? dataUrl.slice(idx + 1).replace(/\s+/g, '') : '';
  } catch {
    return '';
  }
}

export function EditProfileModal({
  visible, onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const { user, setUser, refreshUser } = useAppStore();
  const u = user as User | null;
  const [name, setName] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [avatar, setAvatar] = React.useState('');
  const [previewError, setPreviewError] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [uploadingPhoto, setUploadingPhoto] = React.useState(false);

  React.useEffect(() => {
    if (visible) {
      setName(u?.display_name || '');
      setEmail(u?.email || '');
      setPhone(u?.phone || '');
      setAvatar(u?.avatar_url || '');
      setPreviewError(false);
    }
  }, [visible, u]);

  const applySelectedAsset = async (uri: string, mimeType?: string | null, inlineBase64?: string | null) => {
    let b64 = (inlineBase64 || '').replace(/\s+/g, '');
    if (!b64 && uri) {
      b64 = await readImageUriAsBase64(uri);
    }
    if (!b64) {
      Alert.alert('Upload failed', 'Could not read that photo file. Please try another JPG or PNG image.');
      return;
    }
    const approxBytes = Math.floor((b64.length * 3) / 4);
    if (approxBytes > MAX_IMAGE_BYTES) {
      Alert.alert('Image too large', 'Please pick a photo smaller than 3 MB.');
      return;
    }
    const rawMime = String(mimeType || '').toLowerCase();
    const mime = rawMime.includes('png') ? 'image/png'
      : rawMime.includes('webp') ? 'image/webp'
        : rawMime.includes('gif') ? 'image/gif'
          : 'image/jpeg';
    const dataUrl = `data:${mime};base64,${b64}`;
    setPreviewError(false);
    setAvatar(dataUrl);

    if (u) {
      setUploadingPhoto(true);
      try {
        const { data } = await usersApi.uploadAvatar({ mimeType: mime, base64: b64, dataUri: dataUrl });
        if (data?.user) {
          await setUser(data.user);
          if (data.user.avatar_url) setAvatar(data.user.avatar_url);
        }
      } catch (e) {
        Alert.alert('Photo selected locally', `Tap Save Changes to finish syncing (${apiMessage(e)}).`);
      } finally {
        setUploadingPhoto(false);
      }
    }
  };

  const pickPhotoFromFiles = async () => {
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: 'image/*',
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (picked.canceled || !picked.assets?.[0]) return;
      const asset = picked.assets[0];
      await applySelectedAsset(asset.uri, asset.mimeType, null);
    } catch (e) {
      Alert.alert('Could not pick file', apiMessage(e));
    }
  };

  const pickPhoto = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync().catch(() => null);
      if (perm && !perm.granted && perm.accessPrivileges === 'none' && perm.canAskAgain === false) {
        await pickPhotoFromFiles();
        return;
      }
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: false,
        quality: 0.6,
        base64: true,
      });
      if (result.canceled || !result.assets?.[0]) return;
      const asset = result.assets[0];
      await applySelectedAsset(asset.uri, asset.mimeType, asset.base64);
    } catch {
      await pickPhotoFromFiles();
    }
  };

  const save = async () => {
    if (!u) {
      Alert.alert('Sign in required', 'Sign in to save and sync your profile photo and details.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign In', onPress: () => { onClose(); resetTo('Auth'); } },
      ]);
      return;
    }
    if (!name.trim()) return Alert.alert('Name required', 'Please enter your name.');
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return Alert.alert('Email', 'Enter a valid email address.');
    setBusy(true);
    try {
      const nextAvatar = avatar.trim() || null;
      const { data } = await usersApi.updateMe({
        display_name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        avatar_url: nextAvatar,
      });
      if (data?.user) {
        await setUser(data.user);
      }
      await refreshUser();
      Alert.alert('Saved', 'Your profile was updated.');
      onClose();
    } catch (e) {
      Alert.alert('Could not save', apiMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const avatarPreviewUri = !previewError && avatar
    ? (resolveAssetUrl(avatar) || avatar)
    : null;

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.head}>
            <Text style={styles.title}>Edit profile</Text>
            <TouchableOpacity onPress={onClose} style={styles.close}>
              <Icon name="close" size={18} color={colors.text} />
            </TouchableOpacity>
          </View>

          <View style={styles.photoSection}>
            <View style={styles.photoHeader}>
              <Text style={styles.sectionLabel}>PROFILE PHOTO</Text>
              {!!avatar && (
                <TouchableOpacity onPress={() => { setAvatar(''); setPreviewError(false); }}>
                  <Text style={styles.removePhoto}>Remove</Text>
                </TouchableOpacity>
              )}
            </View>
            <TouchableOpacity activeOpacity={0.85} onPress={pickPhoto} disabled={uploadingPhoto} style={styles.photoRow}>
              {avatarPreviewUri ? (
                <Image
                  source={{ uri: avatarPreviewUri }}
                  style={styles.avatar}
                  onError={() => setPreviewError(true)}
                />
              ) : (
                <View style={[styles.avatar, styles.avatarPlaceholder]}>
                  <Text style={styles.avatarText}>{name.charAt(0).toUpperCase() || 'U'}</Text>
                </View>
              )}
              <View style={styles.photoCopy}>
                <Text style={styles.photoTitle}>
                  {uploadingPhoto ? 'Uploading photo...' : avatar ? 'Change photo' : 'Add a photo'}
                </Text>
                <Text style={styles.photoSub}>Tap to upload from your gallery</Text>
              </View>
              <View style={styles.photoArrow}>
                {uploadingPhoto
                  ? <ActivityIndicator size="small" color={colors.primary} />
                  : <Icon name="chevron" size={16} color={colors.primary} />}
              </View>
            </TouchableOpacity>
            <TouchableOpacity onPress={pickPhotoFromFiles} disabled={uploadingPhoto} style={{ marginTop: 8, alignSelf: 'flex-start' }}>
              <Text style={{ color: colors.primaryLight, fontSize: 11, fontWeight: '700' }}>
                Or browse image files directly
              </Text>
            </TouchableOpacity>
          </View>

          <View style={styles.divider} />

          <Field label="Name" value={name} onChange={setName} placeholder="Your name" />
          <Field label="Email" value={email} onChange={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" />
          <Field label="Phone" value={phone} onChange={setPhone} placeholder="+1 555 000 0000" keyboardType="phone-pad" />

          <TouchableOpacity style={styles.save} onPress={save} disabled={busy}>
            {busy ? <ActivityIndicator color={colors.white} /> : <Text style={styles.saveText}>SAVE CHANGES</Text>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Field({
  label, value, onChange, placeholder, keyboardType, autoCapitalize,
}: {
  label: string; value: string; onChange: (v: string) => void; placeholder: string;
  keyboardType?: any; autoCapitalize?: any;
}) {
  return (
    <View style={styles.fieldWrap}>
      <Text style={styles.fieldLabel}>{label}</Text>
      <TextInput
        style={styles.field}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.textMuted}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.75)' },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 24, borderTopRightRadius: 24, borderTopWidth: 1, borderColor: colors.border, padding: spacing.lg, paddingBottom: spacing.xxl },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  title: { ...typography.h2, color: colors.primaryLight },
  close: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' },
  photoSection: {
    backgroundColor: colors.canvas, borderRadius: radius.lg,
    padding: spacing.md, marginBottom: 4,
  },
  photoHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  sectionLabel: { color: colors.textMuted, fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  removePhoto: { color: colors.danger, fontSize: 11, fontWeight: '800' },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 13 },
  avatar: { width: 58, height: 58, borderRadius: 29, backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder },
  avatarPlaceholder: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.primary, fontSize: 24, fontWeight: '800' },
  photoCopy: { flex: 1 },
  photoTitle: { color: colors.text, fontSize: 14, fontWeight: '800' },
  photoSub: { color: colors.textMuted, fontSize: 11, marginTop: 3 },
  photoArrow: {
    width: 30, height: 30, borderRadius: 15,
    backgroundColor: colors.redTint, borderWidth: 1, borderColor: colors.redBorder, alignItems: 'center', justifyContent: 'center',
  },
  divider: { height: 1, backgroundColor: colors.divider, marginVertical: 16 },
  fieldWrap: { marginBottom: 12 },
  fieldLabel: { color: colors.textSecondary, fontSize: 11, fontWeight: '800', marginBottom: 6 },
  field: {
    borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surfaceAlt, borderRadius: radius.md,
    paddingHorizontal: 14, paddingVertical: 0, height: 48, color: colors.text, fontSize: 14,
    includeFontPadding: false, textAlignVertical: 'center',
  },
  save: { backgroundColor: colors.primary, borderRadius: radius.pill, height: 52, alignItems: 'center', justifyContent: 'center', marginTop: 12 },
  saveText: { color: colors.white, fontWeight: '800', letterSpacing: 1 },
});
