import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import { Alert, Linking, View } from 'react-native';

import { appName, roleAllowed, storeUrlFor } from '../src/app-variant';
import { useStore } from '../src/store';
import { colors } from '../src/theme';
import { AppText, Button, Page } from '../src/ui';

// Shown when an account of the other role is signed in on a passenger-only or captain-only build,
// e.g. a driver whose combined app updated to the passenger app. Nothing breaks: they sign out
// here, or install the right app.
export default function WrongAppScreen() {
  const { user, ready, logout } = useStore();
  if (!ready) return null;
  if (!user) return <Redirect href="/welcome" />;
  if (roleAllowed(user.role)) return <Redirect href={user.role === 'driver' ? '/driver' : '/passenger'} />;

  const isDriver = user.role === 'driver';
  const otherApp = isDriver ? 'MTUK Captain' : 'MTUK Nagar Ride';
  const url = storeUrlFor(user.role);

  async function openStore() {
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Could not open Play Store', `Search for "${otherApp}" on the Play Store.`);
    }
  }

  return (
    <Page bottomInset>
      <View style={{ alignItems: 'center', marginTop: 40, gap: 14 }}>
        <View
          style={{
            width: 76,
            height: 76,
            borderRadius: 24,
            backgroundColor: isDriver ? colors.goldSoft : colors.blueSoft,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <MaterialCommunityIcons
            name={isDriver ? 'rickshaw' : 'account'}
            size={38}
            color={isDriver ? colors.goldDark : colors.navy}
          />
        </View>
        <AppText size={22} weight="extra" center>
          Use the {otherApp} app
        </AppText>
        <AppText center color={colors.muted}>
          {isDriver
            ? `${user.name || 'This account'} is a captain (service provider) account. Ride requests, trips and earnings are now in the MTUK Captain app.`
            : `${user.name || 'This account'} is a passenger account. Booking rides is in the MTUK Nagar Ride app.`}
        </AppText>
        <AppText center size={13} color={colors.muted}>
          {appName} is only for {isDriver ? 'passengers' : 'captains'}.
        </AppText>
      </View>
      <View style={{ gap: 10, marginTop: 28 }}>
        <Button label={`Get ${otherApp}`} onPress={openStore} />
        <Button label="Sign out" variant="secondary" onPress={logout} />
      </View>
    </Page>
  );
}
