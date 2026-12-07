import { Ionicons } from '@expo/vector-icons';
import { Linking, Platform, Pressable, View } from 'react-native';

import { colors } from './theme';
import { AppText } from './ui';

// Location error with a fix-it button: ask again, open app settings, or retry the GPS fix.
export function LocationBanner({
  message,
  canAskAgain,
  loading,
  onRetry,
}: {
  message: string;
  canAskAgain: boolean;
  loading?: boolean;
  onRetry: () => void;
}) {
  if (!message) return null;
  const openSettings = !canAskAgain && Platform.OS !== 'web';
  const label = loading
    ? 'Finding location…'
    : openSettings
      ? 'Open settings'
      : message.toLowerCase().includes('permission')
        ? 'Allow location'
        : 'Try again';

  return (
    <View
      style={{
        backgroundColor: colors.goldSoft,
        borderRadius: 14,
        padding: 12,
        marginBottom: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <Ionicons name="location-outline" size={20} color={colors.goldDark} />
      <AppText size={13} weight="medium" color={colors.ink} style={{ flex: 1 }}>
        {message}
      </AppText>
      <Pressable
        accessibilityRole="button"
        disabled={loading}
        onPress={() => {
          if (openSettings) {
            void Linking.openSettings().catch(() => {});
            return;
          }
          onRetry();
        }}
        style={({ pressed }) => ({
          backgroundColor: colors.navy,
          borderRadius: 10,
          paddingHorizontal: 12,
          paddingVertical: 8,
          opacity: pressed || loading ? 0.7 : 1,
        })}
      >
        <AppText size={12} weight="bold" color="#FFFFFF">
          {label}
        </AppText>
      </Pressable>
    </View>
  );
}
