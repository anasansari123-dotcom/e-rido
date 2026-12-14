import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AlertReadinessCard } from '../../../src/alert-readiness';
import {
  captainEarning,
  captainFareLabel,
  firstName,
  greeting,
  inr,
  statusMeta,
  VEHICLE_SEATS,
} from '../../../src/data';
import { useLang } from '../../../src/i18n';
import { PartnerStatusCard, usePartnerApplication } from '../../../src/partner-status';
import { useProfilePhoto } from '../../../src/profile-photo';
import { RealMap } from '../../../src/real-map';
import { useStore } from '../../../src/store';
import { colors, shadow } from '../../../src/theme';
import { LivePulse, Stagger } from '../../../src/motion';
import { AppText, Avatar, Banner, RideTypeBadge, Wordmark, useScrollTopOnLeave } from '../../../src/ui';
import { useCurrentLocation } from '../../../src/use-current-location';
import { LocationBanner } from '../../../src/location-banner';

export default function DriverHome() {
  const router = useRouter();
  const scrollRef = useScrollTopOnLeave();
  const { user, online, setOnline, driverRides, activeDriverRides, capacity, incoming, refreshRides } = useStore();
  const { t } = useLang();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  const {
    place: currentLocation,
    error: locationError,
    loading: locating,
    canAskAgain,
    locate,
  } = useCurrentLocation(true);
  const kyc = usePartnerApplication(Boolean(user && !user.verified));
  const photo = useProfilePhoto(user?.id);
  if (!user) return null;

  const today = driverRides.filter(
    (ride) => ride.status === 'completed' && new Date(ride.createdAt).toDateString() === new Date().toDateString(),
  );
  const earned = today.reduce((sum, ride) => sum + captainEarning(ride), 0);
  const allTrips = driverRides.filter((ride) => ride.status === 'completed').length;
  const stats = [
    { label: 'Earned today', value: inr(earned) },
    { label: 'Trips today', value: String(today.length) },
    { label: 'All trips', value: String(allTrips) },
  ];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
      <ScrollView
        ref={scrollRef}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              setMessage('');
              const [result] = await Promise.all([refreshRides(), user.verified ? Promise.resolve() : kyc.reload()]);
              setRefreshing(false);
              if (!result.ok) setMessage(result.error);
            }}
            colors={[colors.green]}
            tintColor={colors.green}
            progressBackgroundColor={colors.white}
          />
        }
        contentContainerStyle={{ padding: 20, paddingBottom: 28 }}
      >
        <Stagger>
        {message ? <Banner message={message} /> : null}
        {!user.verified ? <PartnerStatusCard application={kyc.application} loaded={kyc.loaded} /> : null}
        <LocationBanner
          message={locationError}
          canAskAgain={canAskAgain}
          loading={locating}
          onRetry={() => void locate()}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Wordmark size={22} />
          <View style={{ backgroundColor: user.verified ? colors.mint : colors.goldSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 }}>
            <AppText size={12} weight="bold" color={user.verified ? colors.greenDark : colors.goldDark}>
              {user.verified ? 'Verified' : 'In review'}
            </AppText>
          </View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 22 }}>
          <Pressable accessibilityRole="button" accessibilityLabel="Open profile" onPress={() => router.push('/driver/profile')}>
            <Avatar name={user.name} size={60} uri={photo} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <AppText color={colors.muted}>{greeting()}</AppText>
            <AppText size={30} weight="extra" style={{ letterSpacing: -0.6 }} numberOfLines={1}>
              {[firstName(user.name)]}
            </AppText>
            <AppText size={13} color={colors.inkSoft} style={{ marginTop: 4 }}>
              {user.vehicleNumber ?? t('Vehicle pending')} · {user.vehicleModel ?? t('E-Rickshaw')}
            </AppText>
          </View>
        </View>

        <View style={{ marginTop: 20, backgroundColor: colors.greenDark, borderRadius: 24, padding: 16, ...shadow }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <LivePulse color={online && user.verified ? colors.green : '#9AABBC'} active={online && user.verified} />
                <AppText color="#FFFFFF" size={20} weight="extra">
                  {online ? 'You are online' : 'You are offline'}
                </AppText>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 3 }}>
                <Ionicons name="location" size={13} color={colors.gold} />
                <AppText size={13} color="rgba(255,255,255,0.75)" numberOfLines={1} style={{ flex: 1 }}>
                  {currentLocation ? `${currentLocation.name}, ${currentLocation.area}` : t('Finding your location…')}
                </AppText>
              </View>
            </View>
            <Switch
              accessibilityLabel={t(online ? 'Go offline' : 'Go online')}
              value={online}
              onValueChange={setOnline}
              disabled={!user.verified}
              trackColor={{ false: '#D5DEE7', true: colors.green }}
              thumbColor="#FFFFFF"
            />
          </View>
          <View style={{ opacity: online ? 1 : 0.4 }}>
            <View pointerEvents="none">
              <RealMap
                current={
                  currentLocation
                    ? { latitude: currentLocation.lat, longitude: currentLocation.lng, title: currentLocation.name }
                    : undefined
                }
                height={156}
              />
            </View>
          </View>
          <AppText size={13} color="rgba(255,255,255,0.78)" style={{ marginTop: 12 }}>
            {!user.verified
              ? 'Documents are in review. You can go online after MTUK approves your partner application.'
              : online
                ? 'Riders nearby can request you. While online, your live location is shared with MTUK and traffic police.'
                : 'You are hidden and your location is not shared. Go online to receive requests.'}
          </AppText>
        </View>

        {user.verified ? <AlertReadinessCard /> : null}

        <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
          {stats.map((stat) => (
            <View
              key={stat.label}
              style={{
                flex: 1,
                backgroundColor: colors.white,
                borderRadius: 16,
                borderWidth: 1,
                borderColor: colors.line,
                padding: 12,
              }}
            >
              <AppText size={12} color={colors.muted}>
                {stat.label}
              </AppText>
              <AppText weight="extra" size={18} style={{ marginTop: 4 }}>
                {stat.value}
              </AppText>
            </View>
          ))}
        </View>

        {activeDriverRides.length > 0 ? (
          <View style={{ marginTop: 16, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <AppText size={12} weight="bold" color={colors.green}>
              {activeDriverRides.length > 1 ? t('CURRENT TRIPS ({n})', { n: activeDriverRides.length }) : t('CURRENT TRIP')}
            </AppText>
            {!capacity.locked ? (
              <AppText size={12} weight="bold" color={colors.inkSoft}>
                {t('{a}/{b} seats filled', { a: capacity.seatsUsed, b: VEHICLE_SEATS })}
              </AppText>
            ) : null}
          </View>
        ) : null}
        {activeDriverRides.map((ride) => (
          <Pressable
            key={ride.id}
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/driver/trip', params: { id: ride.id } })}
            style={{
              marginTop: 10,
              backgroundColor: colors.white,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: colors.line,
              borderLeftWidth: 4,
              borderLeftColor: colors.green,
              padding: 14,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <AppText weight="bold" numberOfLines={1} style={{ flex: 1 }}>
                {ride.passengerName}
              </AppText>
              <RideTypeBadge ride={ride} />
            </View>
            <AppText size={13} color={colors.muted}>
              {t('{a} to {b}', { a: ride.pickup, b: ride.drop })}
            </AppText>
            <AppText size={13} weight="semibold" style={{ marginTop: 6 }}>
              {t(statusMeta[ride.status].label)} · {captainFareLabel(ride)}
            </AppText>
          </Pressable>
        ))}

        {online && incoming.length > 0 ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/driver/requests')}
            style={({ pressed }) => ({
              marginTop: 16,
              backgroundColor: colors.gold,
              borderRadius: 20,
              padding: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              opacity: pressed ? 0.9 : 1,
              ...shadow,
            })}
          >
            <View
              style={{
                width: 44,
                height: 44,
                borderRadius: 14,
                backgroundColor: colors.greenDeep,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <AppText size={18} weight="extra" color={colors.gold}>
                {incoming.length}
              </AppText>
            </View>
            <View style={{ flex: 1 }}>
              <AppText weight="extra" color={colors.greenDeep}>
                {t(
                  capacity.trips > 0
                    ? incoming.length === 1
                      ? 'Sharing request'
                      : 'Sharing requests'
                    : incoming.length === 1
                      ? 'New ride request'
                      : 'New ride requests',
                )}
              </AppText>
              <AppText size={13} color={colors.greenDark}>
                {capacity.trips > 0
                  ? t('{n} seat(s) free. Tap to pick up more passengers.', { n: capacity.seatsFree })
                  : t('Tap to see pickup, drop and fare.')}
              </AppText>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.greenDeep} />
          </Pressable>
        ) : null}

        <View style={{ marginTop: 16, backgroundColor: colors.white, borderRadius: 18, borderWidth: 1, borderColor: colors.line, padding: 16 }}>
          <AppText weight="bold">Before you start</AppText>
          <AppText size={13} color={colors.muted} style={{ marginTop: 6 }}>
            Ask the passenger for the trip OTP, then mark arrived, start, and complete. Cash is collected at the drop.
          </AppText>
        </View>
        </Stagger>
      </ScrollView>
    </SafeAreaView>
  );
}
