import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';

import {
  distanceLabel,
  driverActionLabel,
  driverHeadline,
  firstName,
  firstParam,
  formatPhone,
  inr,
  isFreeRide,
  isSharingRide,
  nextStops,
  statusMeta,
  VEHICLE_SEATS,
} from '../../src/data';
import { useLang } from '../../src/i18n';
import { RealMap } from '../../src/real-map';
import { SafetyBar } from '../../src/safety';
import { useStore } from '../../src/store';
import { colors } from '../../src/theme';
import {
  AppText,
  Avatar,
  Banner,
  Button,
  callPhone,
  EmptyState,
  Field,
  IconAction,
  openDirections,
  Page,
  PassengerCountBanner,
  RideTypeBadge,
  RouteSummary,
  ScreenHeader,
  Surface,
} from '../../src/ui';
import { useCurrentLocation } from '../../src/use-current-location';

export default function TripScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string }>();
  const { user, rideById, activeDriverRide, activeDriverRides, capacity, incoming, online, advanceRide, refreshRides } =
    useStore();
  const { t } = useLang();
  const id = firstParam(params.id);
  const found = id ? rideById(id) : activeDriverRide;
  const ride =
    found && user && (found.driverId === user.id || (!found.driverId && found.driverPhone === user.phone))
      ? found
      : null;
  const [pending, setPending] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [otpByRide, setOtpByRide] = useState<Record<string, string>>({});
  const otp = ride ? (otpByRide[ride.id] ?? '') : '';
  const setOtp = (value: string) => {
    if (ride) setOtpByRide((current) => ({ ...current, [ride.id]: value }));
  };
  const [message, setMessage] = useState('');
  // Other passengers on the same sharing trip, to switch between them.
  const others = ride ? activeDriverRides.filter((item) => item.id !== ride.id) : [];
  const nextRide = others[0] ?? null;
  const canAddMore = Boolean(ride && isSharingRide(ride) && !capacity.locked && capacity.seatsFree > 0);
  const { place: currentLocation, error: locationError } = useCurrentLocation(true);
  const action = ride ? driverActionLabel(ride.status) : null;
  const passengerPhone = ride?.passengerPhone;
  // Navigate to the pickup until the ride starts, then to the drop.
  const target =
    !ride || ride.status === 'completed' || ride.status === 'cancelled'
      ? null
      : ride.status === 'ongoing'
        ? ride.dropLat !== undefined && ride.dropLng !== undefined
          ? { lat: ride.dropLat, lng: ride.dropLng }
          : null
        : ride.pickupLat !== undefined && ride.pickupLng !== undefined
          ? { lat: ride.pickupLat, lng: ride.pickupLng }
          : null;

  if (!ride) {
    return (
      <Page bottomInset>
        <ScreenHeader title="Trip" fallback="/driver" />
        <EmptyState title="No trip open" body="Accept a request to start a ride." action={<Button label="View requests" onPress={() => router.replace('/driver/requests')} />} />
      </Page>
    );
  }

  return (
    <Page
      bottomInset={!action && ride.status !== 'completed'}
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        setMessage('');
        const result = await refreshRides();
        setRefreshing(false);
        if (!result.ok) setMessage(result.error);
      }}
      footer={
        action ? (
          <Button
            label={action}
            loading={pending}
            disabled={ride.status === 'arriving' && otp.length !== 4}
            onPress={async () => {
              if (ride.status === 'arriving' && otp.length !== 4) {
                setMessage(t('Enter the 4-digit OTP from the passenger.'));
                return;
              }
              setPending(true);
              setMessage('');
              const result = await advanceRide(ride.id, ride.status === 'arriving' ? otp : undefined);
              setPending(false);
              if (!result.ok) setMessage(result.error);
            }}
          />
        ) : ride.status === 'completed' || ride.status === 'cancelled' ? (
          nextRide ? (
            <Button
              label={t('Next passenger · {name}', { name: firstName(nextRide.passengerName) })}
              onPress={() => router.replace({ pathname: '/driver/trip', params: { id: nextRide.id } })}
            />
          ) : (
            <Button label="Back to dashboard" onPress={() => router.replace('/driver')} />
          )
        ) : undefined
      }
    >
      <ScreenHeader title={ride.passengerName} subtitle={driverHeadline(ride.status)} fallback="/driver" />
      {message ? <Banner message={message} /> : null}
      {locationError ? <Banner message={locationError} /> : null}
      {others.length > 0 ? (
        <View style={{ marginBottom: 14 }}>
          <AppText size={12} weight="bold" color={colors.muted} style={{ marginBottom: 8, letterSpacing: 0.6 }}>
            {t('PASSENGERS ON THIS TRIP · {a}/{b} SEATS', { a: capacity.seatsUsed, b: VEHICLE_SEATS })}
          </AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {[ride, ...others].map((item) => {
              const selected = item.id === ride.id;
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    if (!selected) router.setParams({ id: item.id });
                  }}
                  style={{
                    borderRadius: 14,
                    borderWidth: 1.5,
                    borderColor: selected ? colors.green : colors.line,
                    backgroundColor: selected ? colors.mint : colors.white,
                    paddingHorizontal: 12,
                    paddingVertical: 8,
                  }}
                >
                  <AppText size={13} weight="bold">
                    {firstName(item.passengerName)}
                    {isSharingRide(item) ? ` · ${t((item.seats ?? 1) === 1 ? 'Sharing · {n} seat' : 'Sharing · {n} seats', { n: item.seats ?? 1 })}` : ''}
                  </AppText>
                  <AppText size={11} color={statusMeta[item.status].fg}>
                    {statusMeta[item.status].label}
                  </AppText>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      {activeDriverRides.length > 1 ? (
        <Surface style={{ marginBottom: 14 }}>
          <AppText weight="bold" style={{ marginBottom: 2 }}>
            Next stops
          </AppText>
          <AppText size={12} color={colors.muted} style={{ marginBottom: 10 }}>
            Nearest first. Tap a stop to open that passenger.
          </AppText>
          {nextStops(activeDriverRides, currentLocation).map((stop, index) => (
            <Pressable
              key={stop.ride.id}
              accessibilityRole="button"
              onPress={() => {
                if (stop.ride.id !== ride.id) router.setParams({ id: stop.ride.id });
              }}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingVertical: 8,
                borderTopWidth: index === 0 ? 0 : 1,
                borderTopColor: colors.line,
              }}
            >
              <View
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 14,
                  backgroundColor: stop.kind === 'pickup' ? colors.mint : colors.goldSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons
                  name={stop.kind === 'pickup' ? 'person-add' : 'flag'}
                  size={14}
                  color={stop.kind === 'pickup' ? colors.greenDark : colors.goldDark}
                />
              </View>
              <View style={{ flex: 1 }}>
                <AppText size={13} weight={stop.ride.id === ride.id ? 'extra' : 'bold'} numberOfLines={1}>
                  {t(stop.kind === 'pickup' ? 'Pick up {name}' : 'Drop {name}', { name: firstName(stop.ride.passengerName) })}
                </AppText>
                <AppText size={12} color={colors.muted} numberOfLines={1}>
                  {stop.name}
                </AppText>
              </View>
              {stop.km !== null ? (
                <AppText size={12} weight="bold" color={colors.inkSoft}>
                  {distanceLabel(stop.km)}
                </AppText>
              ) : null}
            </Pressable>
          ))}
        </Surface>
      ) : null}
      {canAddMore && ride.status !== 'completed' && ride.status !== 'cancelled' ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => router.push('/driver/requests')}
          style={({ pressed }) => ({
            marginBottom: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            borderRadius: 14,
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.white,
            padding: 12,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <AppText size={13} weight="bold" color={colors.green} style={{ flex: 1 }}>
            {t('{n} seat(s) free', { n: capacity.seatsFree })} ·{' '}
            {online
              ? incoming.length > 0
                ? t('{n} sharing request(s) nearby', { n: incoming.length })
                : t('Find more passengers')
              : t('Go online to pick up more passengers')}
          </AppText>
          <AppText size={13} weight="bold" color={colors.green}>
            View
          </AppText>
        </Pressable>
      ) : null}
      {ride.rideType ? (
        <View style={{ marginBottom: 10 }}>
          <PassengerCountBanner ride={ride} compact />
        </View>
      ) : null}
      <Surface style={{ marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Avatar name={ride.passengerName} size={48} />
        <View style={{ flex: 1 }}>
          <AppText size={12} color={colors.muted}>
            Passenger
          </AppText>
          <AppText size={18} weight="extra" numberOfLines={1}>
            {[ride.passengerName]}
          </AppText>
          <AppText size={13} color={colors.muted}>
            {passengerPhone ? formatPhone(passengerPhone) : 'Phone not provided'}
          </AppText>
          <RideTypeBadge ride={ride} style={{ marginTop: 4 }} />
        </View>
        {passengerPhone && ride.status !== 'completed' ? (
          <IconAction icon="call" label="Call" tone="light" onPress={() => callPhone(passengerPhone)} />
        ) : null}
        {target ? (
          <IconAction
            icon="navigate"
            label={ride.status === 'ongoing' ? 'To drop' : 'To pickup'}
            onPress={() => openDirections(target.lat, target.lng)}
          />
        ) : null}
      </Surface>
      {ride.status === 'arriving' ? (
        <Surface style={{ marginBottom: 14 }}>
          <AppText weight="bold" style={{ marginBottom: 4 }}>
            Verify passenger
          </AppText>
          <AppText size={13} color={colors.muted} style={{ marginBottom: 12 }}>
            Ask the passenger for their 4-digit trip OTP before starting.
          </AppText>
          <Field
            label="Trip OTP"
            value={otp}
            onChangeText={(value) => setOtp(value.replace(/\D/g, ''))}
            placeholder="4-digit code"
            keyboardType="number-pad"
            maxLength={4}
          />
        </Surface>
      ) : null}
      {ride.pickupLat !== undefined &&
      ride.pickupLng !== undefined &&
      ride.dropLat !== undefined &&
      ride.dropLng !== undefined ? (
        <View style={{ marginBottom: 14 }}>
          <RealMap
            current={
              currentLocation
                ? { latitude: currentLocation.lat, longitude: currentLocation.lng, title: currentLocation.name }
                : undefined
            }
            pickup={{ latitude: ride.pickupLat, longitude: ride.pickupLng, title: ride.pickup }}
            drop={{ latitude: ride.dropLat, longitude: ride.dropLng, title: ride.drop }}
            height={220}
          />
        </View>
      ) : null}
      {ride.status === 'accepted' || ride.status === 'arriving' || ride.status === 'ongoing' ? (
        <SafetyBar ride={ride} role="driver" />
      ) : null}
      {isFreeRide(ride) ? (
        <View style={{ backgroundColor: colors.mint, borderRadius: 16, padding: 14, marginBottom: 12, flexDirection: 'row', gap: 10, alignItems: 'center' }}>
          <Ionicons name="gift" size={22} color={colors.green} />
          <AppText size={13} weight="semibold" color={colors.ink} style={{ flex: 1 }}>
            {t("FREE first ride: don't collect cash from the passenger. MTUK pays you {a}.", { a: inr(ride.listFare ?? 0) })}
          </AppText>
        </View>
      ) : null}
      <RouteSummary ride={ride} />
      {ride.status === 'completed' && !isFreeRide(ride) ? (
        <AppText center color={colors.muted} style={{ marginTop: 14 }}>
          {t('Collect {a} in cash from the passenger.', { a: inr(ride.fare) })}
        </AppText>
      ) : null}
    </Page>
  );
}
