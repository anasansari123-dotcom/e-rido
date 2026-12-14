import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { isCaptainApp, variantRole } from '../../src/app-variant';
import { colors } from '../../src/theme';
import { AppText, Button, Wordmark } from '../../src/ui';
import { openBecomePartner } from '../../src/website';

const points = isCaptainApp
  ? [
      { value: 'Live', label: 'Ride requests' },
      { value: 'Daily', label: 'Earnings' },
      { value: 'Local', label: 'Nagar trips' },
    ]
  : [
      { value: 'Live', label: 'Ride tracking' },
      { value: 'Fixed', label: 'Fare, no surge' },
      { value: 'Local', label: 'Nagar rides' },
    ];

const copy = isCaptainApp
  ? {
      headline: 'Apna Nagar.\nApni Kamai.',
      body: 'Go online, accept nearby e-rickshaw trips and track what you earn.',
    }
  : {
      headline: 'Apna Nagar.\nApni Ride.',
      body:
        variantRole === 'passenger'
          ? 'Real-time e-rickshaw booking in your nagar.'
          : 'Real-time e-rickshaw booking for passengers and local service providers.',
    };

export default function WelcomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <View style={{ flex: 1, backgroundColor: colors.navyDark }}>
      <LinearGradient colors={[colors.navyDark, colors.navy, '#087DB8']} style={{ flex: 1 }}>
        <View
          style={{
            position: 'absolute',
            width: 240,
            height: 240,
            borderRadius: 120,
            backgroundColor: 'rgba(0,168,79,0.22)',
            top: -70,
            right: -65,
          }}
        />
        <View
          style={{
            position: 'absolute',
            width: 150,
            height: 150,
            borderRadius: 75,
            backgroundColor: 'rgba(255,170,0,0.18)',
            bottom: 65,
            left: -60,
          }}
        />
        <SafeAreaView style={{ flex: 1 }} edges={['top']}>
          <View style={{ flex: 1, justifyContent: 'flex-end', paddingHorizontal: 24, paddingBottom: 52 }}>
            <Wordmark light size={32} />
            {isCaptainApp ? (
              <View
                style={{
                  alignSelf: 'flex-start',
                  marginTop: 10,
                  backgroundColor: colors.gold,
                  borderRadius: 999,
                  paddingHorizontal: 14,
                  paddingVertical: 5,
                }}
              >
                <AppText size={13} weight="extra" color={colors.navyDark} style={{ letterSpacing: 1.5 }}>
                  CAPTAIN
                </AppText>
              </View>
            ) : null}
            <AppText
              size={38}
              weight="extra"
              color="#FFFFFF"
              style={{ marginTop: 22, letterSpacing: -1 }}
            >
              {copy.headline}
            </AppText>
            <AppText color="rgba(255,255,255,0.78)" style={{ marginTop: 10 }}>
              {copy.body}
            </AppText>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 22 }}>
              {points.map((point) => (
                <View
                  key={point.label}
                  style={{
                    flex: 1,
                    backgroundColor: 'rgba(255,255,255,0.12)',
                    borderRadius: 16,
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.14)',
                    paddingVertical: 10,
                    paddingHorizontal: 8,
                  }}
                >
                  <AppText color="#FFFFFF" weight="extra" size={15} center>
                    {point.value}
                  </AppText>
                  <AppText color="rgba(255,255,255,0.72)" size={11} center>
                    {point.label}
                  </AppText>
                </View>
              ))}
            </View>
          </View>
        </SafeAreaView>
      </LinearGradient>
      <View
        style={{
          marginTop: -28,
          backgroundColor: colors.paper,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          paddingHorizontal: 20,
          paddingTop: 22,
          paddingBottom: Math.max(insets.bottom, 18),
          gap: 10,
        }}
      >
        {variantRole === 'passenger' ? (
          // Passenger-only app: just sign in or create an account.
          <>
            <Button
              label="Login"
              onPress={() => router.push({ pathname: '/login', params: { role: 'passenger' } })}
            />
            <Button
              label="Create account"
              variant="secondary"
              onPress={() => router.push({ pathname: '/signup', params: { role: 'passenger' } })}
            />
          </>
        ) : (
          <>
            <Button
              label={isCaptainApp ? 'Sign in as captain' : 'Get started'}
              onPress={() =>
                isCaptainApp
                  ? router.push({ pathname: '/login', params: { role: 'driver' } })
                  : router.push({ pathname: '/role', params: { intent: 'login' } })
              }
            />
            <Button
              label={isCaptainApp ? 'New captain? Become a partner' : 'Become a driver partner'}
              variant="secondary"
              // Captain app: the partner form opens inside the app. Combined app: website, as before.
              onPress={isCaptainApp ? () => router.push('/partner-apply') : openBecomePartner}
            />
          </>
        )}
      </View>
    </View>
  );
}
