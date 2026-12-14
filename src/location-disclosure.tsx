import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { colors } from './theme';
import { AppText, Button, Page, Surface } from './ui';
import { openLink, websiteUrl } from './website';

// Google Play "prominent disclosure" for the captain app: shown once, before the app asks for the
// location permission, because a captain's location is collected while the app is closed
// (online foreground service) and shared with passengers, the MTUK desk and traffic police.
const ACCEPTED_KEY = 'eride.driver.locationDisclosure.v1';

export function useLocationDisclosure() {
  // null while loading from storage.
  const [accepted, setAccepted] = useState<boolean | null>(Platform.OS === 'web' ? true : null);

  useEffect(() => {
    if (Platform.OS === 'web') return;
    let alive = true;
    AsyncStorage.getItem(ACCEPTED_KEY)
      .then((value) => alive && setAccepted(value === '1'))
      .catch(() => alive && setAccepted(false));
    return () => {
      alive = false;
    };
  }, []);

  const accept = useCallback(() => {
    setAccepted(true);
    AsyncStorage.setItem(ACCEPTED_KEY, '1').catch(() => {});
  }, []);

  return { accepted, accept };
}

function Point({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', marginBottom: 12 }}>
      <Ionicons name={icon} size={20} color={colors.navy} style={{ marginTop: 1 }} />
      <AppText size={14} color={colors.inkSoft} style={{ flex: 1, lineHeight: 20 }}>
        {text}
      </AppText>
    </View>
  );
}

export function LocationDisclosureScreen({ onAccept, onLogout }: { onAccept: () => void; onLogout: () => void }) {
  return (
    <Page bottomInset>
      <View style={{ alignItems: 'center', marginTop: 12, marginBottom: 18 }}>
        <View
          style={{
            width: 72,
            height: 72,
            borderRadius: 36,
            backgroundColor: colors.blueSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Ionicons name="location" size={36} color={colors.navy} />
        </View>
      </View>
      <AppText size={22} weight="bold" color={colors.ink} style={{ textAlign: 'center', marginBottom: 8 }}>
        Location use by MTUK Captain
      </AppText>
      <AppText size={14} color={colors.muted} style={{ textAlign: 'center', marginBottom: 18 }}>
        Please read before you continue.
      </AppText>

      <Surface style={{ padding: 16, marginBottom: 16 }}>
        <Point
          icon="navigate-outline"
          text="MTUK Captain collects your location to find ride requests near you, show passengers where you are, and track trips."
        />
        <Point
          icon="phone-portrait-outline"
          text="While you are ONLINE or on a trip, your location is collected even when the app is closed or not in use. A notification is shown the whole time."
        />
        <Point
          icon="people-outline"
          text="Your live location is shared with your passenger during the ride, with the MTUK team, and with local traffic police for safety."
        />
        <Point
          icon="power-outline"
          text="Go OFFLINE in the app at any time to stop location sharing. Nothing is collected while you are offline."
        />
      </Surface>

      <View style={{ gap: 10 }}>
        <Button label="I agree, continue" onPress={onAccept} />
        <Button label="Read Privacy Policy" variant="secondary" onPress={() => openLink(websiteUrl('/privacy#location'))} />
        <Button label="Log out" variant="ghost" onPress={onLogout} />
      </View>
    </Page>
  );
}
