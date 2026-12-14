import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  Image,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type ColorValue,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { fareLabel, formatWhen, initials, isFreeRide, rideTypeLabel, statusMeta } from './data';
import { useLang } from './i18n';
import { colors, font, shadow } from './theme';
import { Float, PressableScale, Stagger } from './motion';
import type { Ride, RideStatus } from './types';

type Weight = keyof typeof font;

export function AppText({
  children,
  size = 15,
  weight = 'regular',
  color = colors.ink,
  style,
  numberOfLines,
  center,
}: {
  children: React.ReactNode;
  size?: number;
  weight?: Weight;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
  center?: boolean;
}) {
  // Plain text is translated by its English wording (see src/i18n.tsx).
  const { t } = useLang();
  return (
    <Text
      numberOfLines={numberOfLines}
      maxFontSizeMultiplier={1.25}
      style={[
        {
          fontFamily: font[weight],
          fontSize: size,
          color,
          lineHeight: Math.round(size * 1.35),
          textAlign: center ? 'center' : 'auto',
        },
        style,
      ]}
    >
      {typeof children === 'string' ? t(children) : children}
    </Text>
  );
}

export function Mark({ size = 56 }: { size?: number }) {
  return (
    <Image
      source={require('../assets/brand-icon.png')}
      resizeMode="contain"
      style={{ width: size, height: size, borderRadius: size * 0.22 }}
    />
  );
}

export function Wordmark({ light = false, size = 26 }: { light?: boolean; size?: number }) {
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        borderRadius: 12,
        paddingHorizontal: light ? 8 : 0,
        paddingVertical: light ? 5 : 0,
        backgroundColor: light ? colors.white : 'transparent',
      }}
    >
      <Image
        source={require('../assets/brand-logo.png')}
        resizeMode="contain"
        style={{ width: size * 5.2, height: size * 2.35 }}
      />
    </View>
  );
}

export function TabItem({
  icon,
  activeIcon,
  label,
  color,
  focused,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  activeIcon: keyof typeof Ionicons.glyphMap;
  label: string;
  color: ColorValue;
  focused: boolean;
}) {
  const { t } = useLang();
  return (
    <View style={{ minWidth: 76, height: 52, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
      <Ionicons name={focused ? activeIcon : icon} color={color} size={22} />
      <Text
        maxFontSizeMultiplier={1}
        numberOfLines={1}
        style={{ fontFamily: font.semibold, fontSize: 11, lineHeight: 15, color, textAlign: 'center' }}
      >
        {t(label)}
      </Text>
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled,
  loading,
  icon,
}: {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  loading?: boolean;
  icon?: React.ReactNode;
}) {
  const { t } = useLang();
  const palette = {
    primary: { bg: colors.navy, border: colors.navy, text: '#FFFFFF' },
    secondary: { bg: colors.white, border: colors.line, text: colors.ink },
    ghost: { bg: colors.blueSoft, border: colors.blueSoft, text: colors.navy },
    danger: { bg: colors.dangerSoft, border: colors.dangerSoft, text: colors.danger },
  }[variant];

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: Boolean(disabled || loading), busy: Boolean(loading) }}
      disabled={disabled || loading}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          opacity: disabled ? 0.45 : pressed ? 0.9 : 1,
          transform: [{ scale: pressed && !disabled && !loading ? 0.985 : 1 }],
        },
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={palette.text} /> : icon}
      <Text maxFontSizeMultiplier={1.2} style={{ fontFamily: font.bold, fontSize: 16, color: palette.text, lineHeight: 20 }}>
        {t(label)}
      </Text>
    </Pressable>
  );
}

export function Field({
  label,
  value,
  onChangeText,
  placeholder,
  error,
  secure,
  keyboardType,
  autoCapitalize = 'none',
  prefix,
  maxLength,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  error?: string;
  secure?: boolean;
  keyboardType?: KeyboardTypeOptions;
  autoCapitalize?: 'none' | 'words' | 'sentences' | 'characters';
  prefix?: string;
  maxLength?: number;
}) {
  const { t } = useLang();
  const [concealed, setConcealed] = useState(Boolean(secure));

  return (
    <View style={{ marginBottom: 14 }}>
      <AppText size={13} weight="semibold" color={colors.inkSoft} style={{ marginBottom: 6 }}>
        {label}
      </AppText>
      <View style={[styles.field, error ? { borderColor: colors.danger } : null]}>
        {prefix ? (
          <>
            <AppText weight="semibold" color={colors.inkSoft}>
              {prefix}
            </AppText>
            <View style={styles.prefixRule} />
          </>
        ) : null}
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder ? t(placeholder) : placeholder}
          placeholderTextColor={colors.muted}
          secureTextEntry={concealed}
          keyboardType={keyboardType}
          autoCapitalize={autoCapitalize}
          autoCorrect={false}
          maxLength={maxLength}
          selectionColor={colors.green}
          style={styles.input}
        />
        {secure ? (
          <Pressable accessibilityRole="button" onPress={() => setConcealed((current) => !current)} hitSlop={8}>
            <Ionicons name={concealed ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.muted} />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <AppText size={12} color={colors.danger} style={{ marginTop: 6 }}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export function Banner({ message, tone = 'danger' }: { message: string; tone?: 'danger' | 'info' }) {
  const palette = tone === 'info' ? { bg: colors.blueSoft, fg: colors.navy } : { bg: colors.dangerSoft, fg: colors.danger };
  return (
    <View style={{ backgroundColor: palette.bg, borderRadius: 14, padding: 12, marginBottom: 14 }}>
      <AppText size={13} weight="medium" color={palette.fg}>
        {message}
      </AppText>
    </View>
  );
}

// Every screen opens from the top. Tabs stay mounted in the background, so without this a tab
// reopens wherever it was last scrolled. Runs as the screen is left (hidden), so nothing jumps
// on screen when the user comes back.
export function useScrollTopOnLeave() {
  const ref = useRef<ScrollView>(null);
  useFocusEffect(
    useCallback(
      () => () => {
        ref.current?.scrollTo({ y: 0, animated: false });
      },
      [],
    ),
  );
  return ref;
}

export function Page({
  children,
  footer,
  bottomInset = false,
  refreshing = false,
  onRefresh,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  bottomInset?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const scrollRef = useScrollTopOnLeave();
  const edges = bottomInset ? (['top', 'left', 'right', 'bottom'] as const) : (['top', 'left', 'right'] as const);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={edges}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'web' ? undefined : 'padding'}>
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={onRefresh}
                colors={[colors.green]}
                tintColor={colors.green}
                progressBackgroundColor={colors.white}
              />
            ) : undefined
          }
          contentContainerStyle={{ padding: 20, paddingBottom: footer ? 20 : 28 }}
        >
          <Stagger>{children}</Stagger>
        </ScrollView>
        {footer ? (
          <View
            style={{
              paddingHorizontal: 20,
              paddingTop: 12,
              paddingBottom: Math.max(insets.bottom, 14),
              backgroundColor: colors.white,
              borderTopWidth: 1,
              borderTopColor: colors.line,
              gap: 10,
            }}
          >
            {footer}
          </View>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

export function BackButton({ fallback }: { fallback?: string }) {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Go back"
      hitSlop={8}
      onPress={() => {
        if (router.canGoBack()) router.back();
        else if (fallback) router.replace(fallback);
      }}
      style={styles.back}
    >
      <Ionicons name="arrow-back" size={20} color={colors.ink} />
    </Pressable>
  );
}

export function ScreenHeader({ title, subtitle, fallback }: { title: string; subtitle?: string; fallback?: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 }}>
      <BackButton fallback={fallback} />
      <View style={{ flex: 1 }}>
        <AppText size={22} weight="extra">
          {title}
        </AppText>
        {subtitle ? (
          <AppText size={13} color={colors.muted}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

export function Avatar({
  name,
  size = 44,
  light = false,
  uri,
}: {
  name: string;
  size?: number;
  light?: boolean;
  uri?: string | null;
}) {
  // Remember which link failed, so a fresh signed URL is tried again.
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showPhoto = Boolean(uri) && uri !== failedUri;
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: light ? 'rgba(255,255,255,0.16)' : colors.blueSoft,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}
    >
      {showPhoto ? (
        <Image
          source={{ uri: uri as string }}
          style={{ width: size, height: size }}
          resizeMode="cover"
          accessibilityLabel={`${name} profile photo`}
          onError={() => setFailedUri(uri ?? null)}
        />
      ) : (
        <AppText weight="bold" size={Math.round(size * 0.34)} color={light ? '#FFFFFF' : colors.navy}>
          {initials(name)}
        </AppText>
      )}
    </View>
  );
}

export function StatusPill({ status }: { status: RideStatus }) {
  const meta = statusMeta[status];
  return (
    <View style={{ backgroundColor: meta.bg, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 }}>
      <AppText size={11} weight="bold" color={meta.fg}>
        {meta.label}
      </AppText>
    </View>
  );
}

// "Private" (navy) or "Sharing · N seats" (green). Renders nothing for rides without a type.
export function RideTypeBadge({ ride, style }: { ride: Pick<Ride, 'rideType' | 'seats'>; style?: StyleProp<ViewStyle> }) {
  useLang(); // re-render when the language changes (rideTypeLabel is translated)
  const label = rideTypeLabel(ride);
  if (!label) return null;
  const sharing = ride.rideType === 'sharing';
  return (
    <View
      style={[
        {
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          backgroundColor: sharing ? colors.mint : colors.blueSoft,
          paddingHorizontal: 8,
          paddingVertical: 3,
          borderRadius: 999,
        },
        style,
      ]}
    >
      <MaterialCommunityIcons
        name={sharing ? 'account-multiple' : 'account-lock'}
        size={13}
        color={sharing ? colors.greenDark : colors.navy}
      />
      <AppText size={11} weight="bold" color={sharing ? colors.greenDark : colors.navy}>
        {label}
      </AppText>
    </View>
  );
}

// Big block for the captain: how many passengers, and Private (navy) or Sharing (green).
export function PassengerCountBanner({ ride, compact = false }: { ride: Pick<Ride, 'rideType' | 'seats'>; compact?: boolean }) {
  const { t } = useLang();
  if (!ride.rideType) return null;
  const sharing = ride.rideType === 'sharing';
  // A private ride is always one passenger.
  const count = sharing ? Math.max(1, ride.seats ?? 1) : 1;
  return (
    <View
      accessible
      accessibilityLabel={`${t(count === 1 ? '{n} PASSENGER' : '{n} PASSENGERS', { n: count })}, ${t(sharing ? 'SHARING' : 'PRIVATE')}`}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: compact ? 10 : 14,
        backgroundColor: sharing ? colors.green : colors.navy,
        borderRadius: compact ? 14 : 18,
        paddingVertical: compact ? 8 : 12,
        paddingHorizontal: compact ? 10 : 14,
      }}
    >
      <View
        style={{
          width: compact ? 44 : 60,
          height: compact ? 44 : 60,
          borderRadius: compact ? 22 : 30,
          backgroundColor: '#FFFFFF',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <AppText size={compact ? 24 : 34} weight="extra" color={sharing ? colors.greenDark : colors.navy}>
          {[String(count)]}
        </AppText>
      </View>
      <View style={{ flex: 1 }}>
        <AppText size={compact ? 18 : 26} weight="extra" color="#FFFFFF" style={{ letterSpacing: 0.3 }}>
          {t(count === 1 ? '{n} PASSENGER' : '{n} PASSENGERS', { n: count })}
        </AppText>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
          <MaterialCommunityIcons name={sharing ? 'account-multiple' : 'account-lock'} size={compact ? 16 : 20} color="#FFFFFF" />
          <AppText size={compact ? 14 : 18} weight="extra" color="#FFFFFF" style={{ letterSpacing: 1 }}>
            {t(sharing ? 'SHARING' : 'PRIVATE')}
          </AppText>
        </View>
      </View>
    </View>
  );
}

export function SectionLabel({ children, style }: { children: React.ReactNode; style?: StyleProp<TextStyle> }) {
  return (
    <AppText size={12} weight="bold" color={colors.muted} style={[{ letterSpacing: 0.8, marginBottom: 10 }, style]}>
      {children}
    </AppText>
  );
}

// Round icon action used for "Call" and "Navigate" on trip screens.
export function IconAction({
  icon,
  label,
  onPress,
  tone = 'green',
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  tone?: 'green' | 'light';
}) {
  const filled = tone === 'green';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({ alignItems: 'center', gap: 4, opacity: pressed ? 0.75 : 1 })}
    >
      <View
        style={{
          width: 46,
          height: 46,
          borderRadius: 23,
          backgroundColor: filled ? colors.green : colors.mint,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name={icon} size={20} color={filled ? '#FFFFFF' : colors.green} />
      </View>
      <AppText size={11} weight="semibold" color={colors.inkSoft}>
        {label}
      </AppText>
    </Pressable>
  );
}

export function callPhone(phone: string) {
  Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`).catch(() => {});
}

// Google Maps URLs open the installed Maps app for turn-by-turn directions and are not billed.
export function openDirections(lat: number, lng: number) {
  Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=driving`).catch(() => {});
}

export function Surface({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.surface, style]}>{children}</View>;
}

export function KeyValue({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <AppText color={colors.muted}>{label}</AppText>
      <AppText weight="semibold" style={{ flex: 1, textAlign: 'right' }} numberOfLines={1}>
        {value}
      </AppText>
    </View>
  );
}

export function RouteSummary({ ride }: { ride: Ride }) {
  return (
    <Surface>
      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ alignItems: 'center', paddingTop: 4 }}>
          <View style={styles.stopDot} />
          <View style={styles.stopLine} />
          <View style={styles.stopSquare} />
        </View>
        <View style={{ flex: 1, gap: 16 }}>
          <View>
            <AppText size={12} color={colors.muted}>
              Pickup
            </AppText>
            <AppText weight="semibold">{ride.pickup}</AppText>
          </View>
          <View>
            <AppText size={12} color={colors.muted}>
              Drop
            </AppText>
            <AppText weight="semibold">{ride.drop}</AppText>
          </View>
        </View>
      </View>
      <View style={styles.divider} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ gap: 6 }}>
          <AppText color={colors.muted}>
            {ride.distanceKm.toFixed(1)} km · {ride.minutes} min
          </AppText>
          <RideTypeBadge ride={ride} />
        </View>
        <AppText size={18} weight="extra" color={isFreeRide(ride) ? colors.green : colors.ink}>
          {fareLabel(ride)}
        </AppText>
      </View>
    </Surface>
  );
}

export function RideRow({ ride, onPress }: { ride: Ride; onPress?: () => void }) {
  const { t } = useLang();
  return (
    <PressableScale accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress} scaleTo={0.98}>
      <Surface style={{ marginBottom: 10 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <View style={{ flex: 1 }}>
            <AppText weight="bold" numberOfLines={1}>
              {ride.pickup}
            </AppText>
            <AppText size={13} color={colors.muted} numberOfLines={1}>
              {t('to {place}', { place: ride.drop })}
            </AppText>
          </View>
          <AppText weight="extra" color={isFreeRide(ride) ? colors.green : colors.ink}>
            {fareLabel(ride)}
          </AppText>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 12 }}>
          <AppText size={12} color={colors.muted}>
            {formatWhen(ride.createdAt)}
            {rideTypeLabel(ride) ? ` · ${rideTypeLabel(ride)}` : ''}
          </AppText>
          <StatusPill status={ride.status} />
        </View>
      </Surface>
    </PressableScale>
  );
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: React.ReactNode }) {
  return (
    <View style={{ alignItems: 'center', paddingVertical: 28, paddingHorizontal: 8 }}>
      <Float>
        <View style={styles.emptyMark}>
          <MaterialCommunityIcons name="rickshaw" size={30} color={colors.green} />
        </View>
      </Float>
      <AppText weight="bold" size={18} center>
        {title}
      </AppText>
      <AppText color={colors.muted} center style={{ marginTop: 6 }}>
        {body}
      </AppText>
      {action ? <View style={{ marginTop: 16, alignSelf: 'stretch' }}>{action}</View> : null}
    </View>
  );
}

export function CityMap() {
  return (
    <View style={styles.map}>
      <View style={[styles.block, { top: 12, left: 12, width: 78, height: 40 }]} />
      <View style={[styles.block, { top: 12, left: 118, width: 64, height: 40 }]} />
      <View style={[styles.block, { top: 12, right: 12, width: 52, height: 40 }]} />
      <View style={[styles.block, { bottom: 12, left: 12, width: 58, height: 34 }]} />
      <View style={[styles.block, { bottom: 12, left: 96, width: 88, height: 34 }]} />
      <View style={[styles.block, { bottom: 12, right: 12, width: 46, height: 34 }]} />
      <View style={styles.roadH} />
      <View style={styles.roadV} />
      <View style={styles.pinWrap}>
        <View style={styles.pinHalo} />
        <View style={styles.pin} />
      </View>
      <View style={[styles.chip, { top: 20, right: 24 }]}>
        <MaterialCommunityIcons name="rickshaw" size={13} color={colors.greenDeep} />
      </View>
      <View style={[styles.chip, { bottom: 20, left: 28 }]}>
        <MaterialCommunityIcons name="rickshaw" size={13} color={colors.greenDeep} />
      </View>
    </View>
  );
}

export function PulseDot({ color = colors.gold }: { color?: string }) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.25, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
        Animated.timing(opacity, { toValue: 1, duration: 700, useNativeDriver: Platform.OS !== 'web' }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color, opacity }} />;
}

// Profile row that opens the in-app About screen (company, mission, founders).
export function AboutLink() {
  const router = useRouter();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="About M-TUK Innovations"
      onPress={() => router.push('/about')}
      style={({ pressed }) => [
        styles.surface,
        { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 12, opacity: pressed ? 0.8 : 1 },
      ]}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderRadius: 14,
          backgroundColor: colors.blueSoft,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Ionicons name="information-circle-outline" size={22} color={colors.navy} />
      </View>
      <View style={{ flex: 1 }}>
        <AppText weight="bold">About Us</AppText>
        <AppText size={12} color={colors.muted}>
          M-TUK Innovations · Mission · Founders
        </AppText>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

export function SessionActions({ onLogout }: { onLogout: () => void }) {
  return (
    <View style={{ marginTop: 8 }}>
      <Button
        label="Log out"
        variant="secondary"
        onPress={onLogout}
        icon={<Ionicons name="log-out-outline" size={18} color={colors.ink} />}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 56,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
  },
  field: {
    minHeight: 56,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  prefixRule: {
    width: 1,
    height: 18,
    backgroundColor: colors.line,
  },
  input: {
    flex: 1,
    fontFamily: font.semibold,
    fontSize: 15,
    color: colors.ink,
    paddingVertical: 12,
    ...(Platform.OS === 'web' ? { outlineWidth: 0 } : null),
  },
  back: {
    width: 42,
    height: 42,
    borderRadius: 15,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  surface: {
    backgroundColor: colors.white,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 16,
    ...shadow,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 11,
  },
  divider: {
    height: 1,
    backgroundColor: colors.line,
    marginVertical: 14,
  },
  stopDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.green,
  },
  stopLine: {
    width: 2,
    flex: 1,
    minHeight: 28,
    backgroundColor: colors.line,
    marginVertical: 4,
  },
  stopSquare: {
    width: 10,
    height: 10,
    borderRadius: 2,
    backgroundColor: colors.gold,
  },
  emptyMark: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.mint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  map: {
    height: 156,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  block: {
    position: 'absolute',
    borderRadius: 8,
    backgroundColor: 'rgba(255,255,255,0.1)',
  },
  roadH: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '46%',
    height: 16,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  roadV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: '40%',
    width: 16,
    backgroundColor: 'rgba(255,255,255,0.22)',
  },
  pinWrap: {
    position: 'absolute',
    left: '40%',
    top: '46%',
    width: 28,
    height: 28,
    marginLeft: -6,
    marginTop: -6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pinHalo: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255,255,255,0.28)',
  },
  pin: {
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
  },
  chip: {
    position: 'absolute',
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: colors.gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
});

// Yes/No confirm that works everywhere: React Native Web's Alert.alert ignores buttons,
// so the web build uses the browser's confirm dialog instead.
export function confirmAction(title: string, message: string, confirmLabel: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: confirmLabel, style: 'destructive', onPress: onConfirm },
  ]);
}
