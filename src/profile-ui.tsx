import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, shadow } from './theme';
import { AppText, Avatar, Banner, Button, Field } from './ui';

type IconName = keyof typeof Ionicons.glyphMap;

export type ProfileStat = { value: string; label: string };

// Navy gradient card at the top of the profile: photo, name, role, contact and a stats strip.
export function ProfileHero({
  name,
  photo,
  badge,
  badgeTone = 'green',
  lines,
  stats,
  onEdit,
}: {
  name: string;
  photo?: string | null;
  badge: string;
  badgeTone?: 'green' | 'gold' | 'grey';
  lines: string[];
  stats: ProfileStat[];
  onEdit?: () => void;
}) {
  const tone =
    badgeTone === 'gold'
      ? { bg: colors.goldSoft, fg: colors.goldDark }
      : badgeTone === 'grey'
        ? { bg: 'rgba(255,255,255,0.18)', fg: '#FFFFFF' }
        : { bg: colors.mint, fg: '#047857' };

  return (
    <LinearGradient
      colors={[colors.navy, colors.navyDark]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[{ borderRadius: 28, padding: 20, overflow: 'hidden', marginBottom: 18 }, shadow]}
    >
      {/* Soft decorative circles */}
      <View style={{ position: 'absolute', width: 180, height: 180, borderRadius: 90, right: -60, top: -70, backgroundColor: 'rgba(0,168,79,0.28)' }} />
      <View style={{ position: 'absolute', width: 120, height: 120, borderRadius: 60, left: -40, bottom: -50, backgroundColor: 'rgba(255,170,0,0.14)' }} />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ padding: 3, borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.9)' }}>
          <Avatar name={name} size={72} uri={photo} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <AppText size={21} weight="extra" color="#FFFFFF" numberOfLines={1}>
            {[name]}
          </AppText>
          <View style={{ alignSelf: 'flex-start', marginTop: 6, backgroundColor: tone.bg, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 }}>
            <AppText size={11} weight="bold" color={tone.fg}>
              {badge}
            </AppText>
          </View>
        </View>
        {onEdit ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit profile"
            onPress={onEdit}
            hitSlop={8}
            style={({ pressed }) => ({
              width: 40,
              height: 40,
              borderRadius: 14,
              backgroundColor: 'rgba(255,255,255,0.14)',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Ionicons name="create-outline" size={20} color="#FFFFFF" />
          </Pressable>
        ) : null}
      </View>

      <View style={{ marginTop: 14, gap: 4 }}>
        {lines.filter(Boolean).map((line) => (
          <AppText key={line} size={13} color="rgba(255,255,255,0.78)" numberOfLines={1}>
            {[line]}
          </AppText>
        ))}
      </View>

      {stats.length > 0 ? (
        <View
          style={{
            flexDirection: 'row',
            marginTop: 16,
            borderRadius: 18,
            backgroundColor: 'rgba(255,255,255,0.1)',
            borderWidth: 1,
            borderColor: 'rgba(255,255,255,0.14)',
            paddingVertical: 12,
          }}
        >
          {stats.map((stat, index) => (
            <View
              key={stat.label}
              style={{
                flex: 1,
                alignItems: 'center',
                borderLeftWidth: index === 0 ? 0 : 1,
                borderLeftColor: 'rgba(255,255,255,0.14)',
                paddingHorizontal: 4,
              }}
            >
              <AppText size={18} weight="extra" color="#FFFFFF" numberOfLines={1}>
                {[stat.value]}
              </AppText>
              <AppText size={11} color="rgba(255,255,255,0.7)" numberOfLines={1}>
                {stat.label}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}
    </LinearGradient>
  );
}

export function MenuGroup({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <AppText size={12} weight="bold" color={colors.muted} style={{ letterSpacing: 0.8, marginBottom: 8, marginLeft: 4 }}>
        {title}
      </AppText>
      <View
        style={[
          {
            backgroundColor: colors.white,
            borderRadius: 22,
            borderWidth: 1,
            borderColor: colors.line,
            overflow: 'hidden',
          },
          shadow,
        ]}
      >
        {children}
      </View>
    </View>
  );
}

const iconTones = {
  navy: { bg: colors.blueSoft, fg: colors.navy },
  green: { bg: colors.mint, fg: colors.green },
  gold: { bg: colors.goldSoft, fg: colors.goldDark },
  red: { bg: colors.dangerSoft, fg: colors.danger },
};

// One tappable row in a MenuGroup: icon tile, label, optional detail and chevron.
export function MenuRow({
  icon,
  label,
  detail,
  tone = 'navy',
  onPress,
  last = false,
  right,
}: {
  icon: IconName;
  label: string;
  detail?: string;
  tone?: keyof typeof iconTones;
  onPress?: () => void;
  last?: boolean;
  right?: React.ReactNode;
}) {
  const colorsFor = iconTones[tone];
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
        backgroundColor: pressed ? colors.paper : colors.white,
        borderBottomWidth: last ? 0 : 1,
        borderBottomColor: '#EEF3F8',
      })}
    >
      <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: colorsFor.bg, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={19} color={colorsFor.fg} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <AppText weight="semibold" color={tone === 'red' ? colors.danger : colors.ink} numberOfLines={1}>
          {label}
        </AppText>
        {detail ? (
          <AppText size={12} color={colors.muted} numberOfLines={1}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Ionicons name="chevron-forward" size={18} color="#9AABBC" /> : null)}
    </Pressable>
  );
}

// Bottom sheet to change name and mobile number.
export function EditProfileSheet({
  visible,
  initialName,
  initialPhone,
  onClose,
  onSave,
}: {
  visible: boolean;
  initialName: string;
  initialPhone: string;
  onClose: () => void;
  onSave: (input: { name: string; phone: string }) => Promise<{ ok: true } | { ok: false; error: string }>;
}) {
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState(initialPhone);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
      onShow={() => {
        setName(initialName);
        setPhone(initialPhone);
        setError('');
      }}
    >
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(4,45,88,0.45)' }} onPress={onClose} accessibilityLabel="Close" />
        <View
          style={{
            backgroundColor: colors.paper,
            borderTopLeftRadius: 28,
            borderTopRightRadius: 28,
            padding: 20,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
            gap: 12,
          }}
        >
          <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.line, marginBottom: 4 }} />
          <AppText size={20} weight="extra">
            Edit profile
          </AppText>
          <AppText size={13} color={colors.muted}>
            Drivers see your name and call this number at the pickup.
          </AppText>
          <Field label="Full name" value={name} onChangeText={setName} autoCapitalize="words" maxLength={60} />
          <Field label="Mobile number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" prefix="+91" maxLength={14} />
          {error ? <Banner message={error} /> : null}
          <Button
            label="Save changes"
            loading={saving}
            disabled={saving}
            onPress={async () => {
              setSaving(true);
              setError('');
              const result = await onSave({ name, phone });
              setSaving(false);
              if (result.ok) onClose();
              else setError(result.error);
            }}
          />
          <Button label="Cancel" variant="ghost" onPress={onClose} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// Row of big shortcut tiles under the hero (My rides, Help, Share...).
export type QuickAction = { icon: IconName; label: string; tone?: keyof typeof iconTones; onPress: () => void };

export function QuickActions({ actions }: { actions: QuickAction[] }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18 }}>
      {actions.map((action) => {
        const tone = iconTones[action.tone ?? 'navy'];
        return (
          <Pressable
            key={action.label}
            accessibilityRole="button"
            accessibilityLabel={action.label}
            onPress={action.onPress}
            style={({ pressed }) => [
              {
                flex: 1,
                alignItems: 'center',
                gap: 8,
                paddingVertical: 14,
                paddingHorizontal: 4,
                borderRadius: 20,
                backgroundColor: colors.white,
                borderWidth: 1,
                borderColor: colors.line,
                opacity: pressed ? 0.85 : 1,
                transform: [{ scale: pressed ? 0.97 : 1 }],
              },
              shadow,
            ]}
          >
            <View style={{ width: 42, height: 42, borderRadius: 14, backgroundColor: tone.bg, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={action.icon} size={21} color={tone.fg} />
            </View>
            <AppText size={12} weight="semibold" numberOfLines={1} style={{ textAlign: 'center' }}>
              {action.label}
            </AppText>
          </Pressable>
        );
      })}
    </View>
  );
}

// "Finish your profile" card with a progress bar. Hidden once every item is done.
export type ChecklistItem = { label: string; detail?: string; done: boolean; onPress?: () => void };

export function ProfileChecklist({ title = 'Complete your profile', items }: { title?: string; items: ChecklistItem[] }) {
  const done = items.filter((item) => item.done).length;
  if (items.length === 0 || done === items.length) return null;
  const percent = Math.round((done / items.length) * 100);

  return (
    <View
      style={[
        { backgroundColor: colors.white, borderRadius: 22, borderWidth: 1, borderColor: colors.line, padding: 16, marginBottom: 18 },
        shadow,
      ]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
        <AppText weight="bold">{title}</AppText>
        <AppText size={13} weight="bold" color={colors.green}>
          {[`${percent}%`]}
        </AppText>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.paper, overflow: 'hidden', marginBottom: 12 }}>
        <View style={{ width: `${percent}%`, height: '100%', borderRadius: 4, backgroundColor: colors.green }} />
      </View>
      {items.map((item, index) => (
        <Pressable
          key={item.label}
          accessibilityRole={item.onPress && !item.done ? 'button' : undefined}
          disabled={item.done || !item.onPress}
          onPress={item.onPress}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            paddingVertical: 8,
            borderTopWidth: index === 0 ? 0 : 1,
            borderTopColor: '#EEF3F8',
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Ionicons
            name={item.done ? 'checkmark-circle' : 'ellipse-outline'}
            size={22}
            color={item.done ? colors.green : '#9AABBC'}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <AppText
              size={14}
              weight={item.done ? 'regular' : 'semibold'}
              color={item.done ? colors.muted : colors.ink}
              style={item.done ? { textDecorationLine: 'line-through' } : undefined}
            >
              {item.label}
            </AppText>
            {item.detail && !item.done ? (
              <AppText size={12} color={colors.muted}>
                {item.detail}
              </AppText>
            ) : null}
          </View>
          {item.onPress && !item.done ? <Ionicons name="chevron-forward" size={18} color="#9AABBC" /> : null}
        </Pressable>
      ))}
    </View>
  );
}

// Clear log-out button and version line at the bottom of the profile.
export function ProfileFooter({ appLabel, version, onLogout }: { appLabel: string; version: string; onLogout: () => void }) {
  return (
    <View style={{ marginTop: 4, gap: 14 }}>
      <Pressable
        accessibilityRole="button"
        onPress={onLogout}
        style={({ pressed }) => ({
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          paddingVertical: 14,
          borderRadius: 18,
          borderWidth: 1,
          borderColor: '#F7C5CB',
          backgroundColor: pressed ? colors.dangerSoft : colors.white,
        })}
      >
        <Ionicons name="log-out-outline" size={20} color={colors.danger} />
        <AppText weight="bold" color={colors.danger}>
          Log out
        </AppText>
      </Pressable>
      <View style={{ alignItems: 'center', gap: 2 }}>
        <AppText size={12} weight="semibold" color={colors.muted}>
          {[`${appLabel} · v${version}`]}
        </AppText>
        <AppText size={11} color="#9AABBC">
          {['Made with ❤ in India · M-TUK Innovations']}
        </AppText>
      </View>
    </View>
  );
}
