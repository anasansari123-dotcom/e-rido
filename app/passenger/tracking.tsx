import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform, Pressable, TextInput, View } from 'react-native';

import {
  fareLabel,
  firstParam,
  formatWhen,
  inr,
  isFreeRide,
  passengerHeadline,
  rideFare,
  rideSteps,
  rideTypeLabel,
} from '../../src/data';
import { useLang } from '../../src/i18n';
import { RateRideCard, RatingChip, useDriverRating } from '../../src/ratings';
import { RealMap } from '../../src/real-map';
import { SafetyBar } from '../../src/safety';
import { useStore } from '../../src/store';
import { colors, font } from '../../src/theme';
import type { Ride, RideStatus } from '../../src/types';
import { formatArrival, formatDistance, useDriverTracking } from '../../src/use-driver-tracking';
import type { DriverTracking } from '../../utils/api';
import { supabase } from '../../utils/supabase';
import {
  AppText,
  Avatar,
  Banner,
  Button,
  callPhone,
  EmptyState,
  IconAction,
  Page,
  PulseDot,
  RouteSummary,
  ScreenHeader,
  Surface,
} from '../../src/ui';

// While no driver has accepted: a sharing passenger who waits too long can switch to Private
// (any driver can take it), and a private passenger can switch to Sharing to save money.
const SHARING_WAIT_HINT_MS = 90_000;

function RideTypeSwitch({ ride, onError }: { ride: Ride; onError: (message: string) => void }) {
  const { changeRideType } = useStore();
  const { t } = useLang();
  const [pending, setPending] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, []);
  const sharing = ride.rideType === 'sharing';
  const waitedLong = now - new Date(ride.createdAt).getTime() >= SHARING_WAIT_HINT_MS;
  const privateFare = rideFare(ride.distanceKm, 'private');
  // Switching keeps the number of people (seats) the passenger booked for.
  const people = Math.max(1, ride.seats ?? 1);
  const sharingFare = rideFare(ride.distanceKm, 'sharing', people);

  async function switchTo(rideType: 'private' | 'sharing') {
    if (pending) return;
    setPending(true);
    onError('');
    const result = await changeRideType(ride.id, rideType, people);
    setPending(false);
    if (!result.ok) onError(result.error);
  }

  return (
    <Surface style={{ marginBottom: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <MaterialCommunityIcons name={sharing ? 'account-multiple' : 'account-lock'} size={22} color={colors.green} />
        <View style={{ flex: 1 }}>
          <AppText weight="bold">{rideTypeLabel(ride)}</AppText>
          <AppText size={12} color={colors.muted}>
            {sharing
              ? 'You may share the e-rickshaw with others going your way.'
              : 'The whole e-rickshaw is yours. No other passenger.'}
          </AppText>
        </View>
      </View>
      {/* Private is for one passenger only, so a group booking stays Sharing. */}
      {sharing && people === 1 ? (
        <>
          {waitedLong ? (
            <AppText size={13} weight="semibold" color={colors.goldDark}>
              No driver yet. A private ride pays the driver more, so it is usually accepted faster.
            </AppText>
          ) : null}
          <Button
            label={pending ? 'Switching…' : t('Switch to Private · {a}', { a: isFreeRide(ride) ? t('FREE') : inr(privateFare) })}
            variant={waitedLong ? undefined : 'secondary'}
            loading={pending}
            onPress={() => void switchTo('private')}
          />
        </>
      ) : !sharing && sharingFare < privateFare ? (
        <Button
          label={
            pending
              ? 'Switching…'
              : isFreeRide(ride)
                ? t('Switch to Sharing · {a}', { a: t('FREE') })
                : t('Switch to Sharing · {a} (save {b})', { a: inr(sharingFare), b: inr(privateFare - sharingFare) })
          }
          variant="secondary"
          loading={pending}
          onPress={() => void switchTo('sharing')}
        />
      ) : null}
    </Surface>
  );
}

const order: RideStatus[] = ['requested', 'accepted', 'arriving', 'ongoing', 'completed'];

const OTHER = 'Other';
// Shown when the passenger cancels. "Driver" reasons only make sense once a driver has accepted.
function cancelReasons(status: RideStatus) {
  return [
    ...(status === 'accepted' ? ['Driver is taking too long', 'Driver asked me to cancel', 'Could not contact the driver'] : []),
    ...(status === 'requested' ? ['Waiting too long for a driver'] : []),
    'Booked by mistake',
    'Wrong pickup or drop location',
    'Changed my plans',
    'Found another ride',
    OTHER,
  ];
}

export default function TrackingScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ id?: string; rate?: string }>();
  const { user, rideById, activePassengerRide, cancelRide, refreshRides } = useStore();
  const { t } = useLang();
  const id = firstParam(params.id);
  const found = id ? rideById(id) : activePassengerRide;
  const ride =
    found && user && (found.passengerId === user.id || (!found.passengerId && found.passengerPhone === user.phone))
      ? found
      : null;
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  const canCancel = ride?.status === 'requested' || ride?.status === 'accepted';
  const { tracking, route: liveRoute, loaded: trackingLoaded } = useDriverTracking(ride?.id, ride?.status);
  // The captain's average rating on the driver card (undefined until a driver is assigned).
  const { summary: driverRating } = useDriverRating(ride?.driverId ?? undefined);
  // Stars picked on the home-screen "Rate your ride" prompt.
  const presetStars = Math.min(5, Math.max(0, Number(firstParam(params.rate)) || 0));
  const driverFix = tracking?.driver ?? null;

  if (!ride) {
    return (
      <Page bottomInset>
        <ScreenHeader title="Your ride" fallback="/passenger" />
        <EmptyState
          title="Ride not available"
          body="This trip is not on your account."
          action={<Button label="Book a ride" onPress={() => router.replace('/passenger/book')} />}
        />
      </Page>
    );
  }

  const finished = ride.status === 'completed' || ride.status === 'cancelled';
  const showOtp = ride.status === 'accepted' || ride.status === 'arriving';
  const current = order.indexOf(ride.status);
  const driverPhone = ride.driverPhone;
  const { pickupLat, pickupLng, dropLat, dropLng } = ride;

  return (
    <Page
      bottomInset
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        setMessage('');
        const result = await refreshRides();
        setRefreshing(false);
        if (!result.ok) setMessage(result.error);
      }}
    >
      <ScreenHeader
        title={finished ? 'Trip summary' : 'Your ride'}
        subtitle={ride.updatedAt ? t('Updated {when}', { when: formatWhen(ride.updatedAt) }) : formatWhen(ride.createdAt)}
        fallback="/passenger"
      />
      {message ? <Banner message={message} /> : null}
      {!finished && ride.rideType === 'sharing' && ride.status !== 'requested' ? (
        <Banner
          tone="info"
          message={
            typeof tracking?.coRiders === 'number' && tracking.coRiders > 0
              ? t('Sharing with {n} other passenger(s). The driver may stop for them on the way. Your fare stays {a}.', { n: tracking.coRiders, a: fareLabel(ride) })
              : t('Sharing ride: the driver may pick up or drop other passengers on the way. Your fare stays {a}.', { a: fareLabel(ride) })
          }
        />
      ) : null}
      {ride.status === 'requested' && ride.rideType ? <RideTypeSwitch ride={ride} onError={setMessage} /> : null}

      {finished ? (
        <Surface style={{ alignItems: 'center', marginBottom: 14, paddingVertical: 22 }}>
          <View
            style={{
              width: 68,
              height: 68,
              borderRadius: 34,
              backgroundColor: ride.status === 'completed' ? colors.mint : colors.dangerSoft,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons
              name={ride.status === 'completed' ? 'checkmark' : 'close'}
              size={34}
              color={ride.status === 'completed' ? colors.green : colors.danger}
            />
          </View>
          <AppText size={20} weight="extra" style={{ marginTop: 12 }}>
            {passengerHeadline(ride.status)}
          </AppText>
          <AppText center color={colors.muted} style={{ marginTop: 4 }}>
            {ride.status === 'completed'
              ? isFreeRide(ride)
                ? 'Your first ride was FREE. Nothing to pay.'
                : 'Paid in cash to your driver.'
              : 'You can book another e-rickshaw anytime.'}
          </AppText>
        </Surface>
      ) : null}
      {finished ? (
        <RateRideCard ride={ride} initialStars={presetStars} />
      ) : (
        <>
          {pickupLat !== undefined && pickupLng !== undefined && dropLat !== undefined && dropLng !== undefined ? (
            <View style={{ marginBottom: 14 }}>
              <RealMap
                pickup={{ latitude: pickupLat, longitude: pickupLng, title: ride.pickup }}
                drop={{ latitude: dropLat, longitude: dropLng, title: ride.drop }}
                driver={
                  driverFix
                    ? {
                        latitude: driverFix.lat,
                        longitude: driverFix.lng,
                        heading: driverFix.heading,
                        title: ride.driverName ?? t('Your driver'),
                      }
                    : undefined
                }
                route={liveRoute.length > 1 ? liveRoute : undefined}
                height={driverFix ? 280 : 220}
              />
            </View>
          ) : null}

          {ride.status === 'accepted' || ride.status === 'arriving' || ride.status === 'ongoing' ? (
            <LiveEtaCard status={ride.status} tracking={tracking} loaded={trackingLoaded} />
          ) : null}

          <Surface style={{ marginBottom: 14 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <PulseDot color={ride.status === 'requested' ? colors.gold : colors.green} />
              <AppText size={18} weight="extra" style={{ flex: 1 }}>
                {passengerHeadline(ride.status)}
              </AppText>
            </View>
            {ride.status === 'requested' ? (
              <>
                <AppText size={13} color={colors.muted} style={{ marginTop: 6 }}>
                  Keep this screen open. Driver details appear here as soon as someone accepts.
                </AppText>
                <DispatchStatus rideId={ride.id} />
              </>
            ) : null}
            <View style={{ flexDirection: 'row', gap: 6, marginTop: 14 }}>
              {rideSteps.map((step, index) => (
                <View
                  key={step.status}
                  style={{
                    flex: 1,
                    height: 5,
                    borderRadius: 3,
                    backgroundColor: index < current ? colors.green : index === current ? colors.gold : colors.line,
                  }}
                />
              ))}
            </View>
            <AppText size={12} color={colors.muted} style={{ marginTop: 8 }}>
              {rideSteps[Math.min(current, rideSteps.length - 1)]?.body}
            </AppText>
          </Surface>
        </>
      )}

      {showOtp ? (
        <View
          style={{
            backgroundColor: colors.goldSoft,
            borderRadius: 18,
            padding: 16,
            marginBottom: 14,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 14,
          }}
        >
          <View style={{ flex: 1 }}>
          <AppText size={12} weight="bold" color={colors.goldDark} style={{ letterSpacing: 0.8 }}>
              TRIP OTP
            </AppText>
            <AppText size={12} color={colors.inkSoft} style={{ marginTop: 2 }}>
              Share with your driver to start the ride.
            </AppText>
          </View>
          <View
            accessible
            accessibilityLabel={`Trip OTP ${ride.otp.split('').join(' ')}`}
            style={{ flexDirection: 'row', gap: 6 }}
          >
            {ride.otp.split('').map((digit, index) => (
              <View
                key={index}
                style={{
                  width: 36,
                  height: 44,
                  borderRadius: 10,
                  backgroundColor: colors.white,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <AppText size={22} weight="extra">
                  {digit}
                </AppText>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {ride.driverName ? (
        <Surface style={{ marginBottom: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={ride.driverName} size={50} />
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                <AppText weight="bold" numberOfLines={1} style={{ flexShrink: 1 }}>
                  {ride.driverName}
                </AppText>
                <Ionicons name="shield-checkmark" size={15} color={colors.green} />
              </View>
              <RatingChip summary={driverRating} />
              <AppText size={13} color={colors.muted} numberOfLines={1}>
                {ride.vehicleModel ?? 'E-Rickshaw'}
              </AppText>
              {ride.vehicleNumber ? <NumberPlate value={ride.vehicleNumber} /> : null}
            </View>
            {driverPhone && !finished ? (
              <IconAction icon="call" label="Call" onPress={() => callPhone(driverPhone)} />
            ) : null}
          </View>
        </Surface>
      ) : null}

      {ride.status === 'accepted' || ride.status === 'arriving' || ride.status === 'ongoing' ? (
        <SafetyBar ride={ride} role="passenger" />
      ) : null}

      <RouteSummary ride={ride} />

      {canCancel ? (
        <View style={{ marginTop: 16 }}>
          {confirming ? (
            <Surface style={{ gap: 8 }}>
              <AppText center weight="bold">
                Cancel this ride?
              </AppText>
              <AppText center size={13} color={colors.muted}>
                {ride.status === 'accepted' ? 'Your driver is already on the way.' : 'We will stop looking for a driver.'}
              </AppText>

              <AppText size={13} weight="bold" style={{ marginTop: 6 }}>
                Why are you cancelling?
              </AppText>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
                {cancelReasons(ride.status).map((option) => {
                  const selected = reason === option;
                  return (
                    <Pressable
                      key={option}
                      accessibilityRole="radio"
                      accessibilityState={{ selected }}
                      onPress={() => setReason(option)}
                      style={({ pressed }) => ({
                        paddingHorizontal: 12,
                        paddingVertical: 8,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: selected ? colors.navy : colors.line,
                        backgroundColor: selected ? colors.navy : colors.white,
                        opacity: pressed ? 0.8 : 1,
                      })}
                    >
                      <AppText size={13} weight="semibold" color={selected ? colors.white : colors.inkSoft}>
                        {option}
                      </AppText>
                    </Pressable>
                  );
                })}
              </View>

              <TextInput
                value={details}
                onChangeText={setDetails}
                placeholder={t(reason === OTHER ? 'Please write your reason' : 'Add more details (optional)')}
                placeholderTextColor={colors.muted}
                multiline
                maxLength={200}
                textAlignVertical="top"
                style={{
                  minHeight: 72,
                  borderRadius: 14,
                  borderWidth: 1,
                  borderColor: reason === OTHER && !details.trim() ? colors.gold : colors.line,
                  backgroundColor: colors.white,
                  paddingHorizontal: 12,
                  paddingTop: 10,
                  paddingBottom: 10,
                  fontFamily: font.medium,
                  fontSize: 14,
                  color: colors.ink,
                  ...(Platform.OS === 'web' ? { outlineWidth: 0 } : null),
                }}
              />
              <AppText size={11} color={colors.muted} style={{ textAlign: 'right' }}>
                {details.length}/200
              </AppText>

              <Button
                label={cancelling ? 'Cancelling…' : 'Yes, cancel'}
                variant="danger"
                loading={cancelling}
                disabled={!reason || (reason === OTHER && !details.trim())}
                onPress={async () => {
                  const text = details.trim();
                  const fullReason = reason === OTHER ? text : text ? `${reason}: ${text}` : reason;
                  setCancelling(true);
                  setMessage('');
                  const result = await cancelRide(ride.id, fullReason);
                  setCancelling(false);
                  if (!result.ok) {
                    setMessage(result.error);
                    return;
                  }
                  setConfirming(false);
                }}
              />
              <Button
                label="Keep ride"
                variant="ghost"
                onPress={() => {
                  setConfirming(false);
                  setReason('');
                  setDetails('');
                }}
              />
            </Surface>
          ) : (
            <Button label="Cancel ride" variant="ghost" onPress={() => setConfirming(true)} />
          )}
        </View>
      ) : null}

      {finished ? (
        <View style={{ marginTop: 16 }}>
          <Button label="Book another ride" onPress={() => router.replace('/passenger/book')} />
        </View>
      ) : null}
    </Page>
  );
}

// Zomato-style live card: big ETA, distance and arrival time, updated every few seconds.
function LiveEtaCard({
  status,
  tracking,
  loaded,
}: {
  status: RideStatus;
  tracking: DriverTracking | null;
  loaded: boolean;
}) {
  const driver = tracking?.driver ?? null;
  const meters = tracking?.meters;
  const minutes = tracking?.minutes;
  const toDrop = status === 'ongoing';
  const { t } = useLang();

  if (!driver || meters === undefined || minutes === undefined) {
    return (
      <Surface style={{ marginBottom: 14, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={liveIconStyle(colors.paper)}>
          <MaterialCommunityIcons name="crosshairs-gps" size={22} color={colors.muted} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight="bold">{loaded ? 'Live location not available' : 'Connecting to your driver…'}</AppText>
          <AppText size={12} color={colors.muted} style={{ marginTop: 2 }}>
            {loaded
              ? "The driver's GPS is off or their app is closed. You can call them below."
              : 'Getting the e-rickshaw position.'}
          </AppText>
        </View>
      </Surface>
    );
  }

  const arrived = status === 'arriving' || (!toDrop && minutes === 0);
  const headline = arrived ? t('Arrived') : t('{n} min', { n: Math.max(1, minutes) });
  const caption = arrived
    ? toDrop
      ? 'You have reached your drop'
      : 'Your driver is at the pickup point'
    : toDrop
      ? t('to your drop · {d} left', { d: formatDistance(meters) })
      : t('away · {d} from you', { d: formatDistance(meters) });

  return (
    <Surface style={{ marginBottom: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={liveIconStyle(colors.mint)}>
          <MaterialCommunityIcons name="rickshaw-electric" size={26} color={colors.green} />
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
            <AppText size={26} weight="extra" color={arrived ? colors.green : colors.ink}>
              {headline}
            </AppText>
            {!arrived ? (
              <AppText size={13} color={colors.inkSoft} style={{ flexShrink: 1 }}>
                {caption}
              </AppText>
            ) : null}
          </View>
          {arrived ? (
            <AppText size={13} color={colors.inkSoft}>
              {caption}
            </AppText>
          ) : null}
        </View>
      </View>

      <View
        style={{
          flexDirection: 'row',
          marginTop: 14,
          paddingTop: 12,
          borderTopWidth: 1,
          borderTopColor: colors.line,
        }}
      >
        <LiveStat label="Distance" value={formatDistance(meters)} />
        <LiveStat label={toDrop ? 'Reach drop by' : 'Pickup by'} value={arrived ? 'Now' : formatArrival(minutes)} />
        <View style={{ flex: 1, alignItems: 'flex-end', justifyContent: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <PulseDot color={colors.green} />
            <AppText size={12} weight="bold" color={colors.green}>
              LIVE
            </AppText>
          </View>
          <AppText size={11} color={colors.muted} style={{ marginTop: 2 }}>
            {formatWhen(driver.updatedAt)}
          </AppText>
        </View>
      </View>
    </Surface>
  );
}

function LiveStat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <AppText size={11} color={colors.muted}>
        {label}
      </AppText>
      <AppText size={15} weight="bold" style={{ marginTop: 2 }}>
        {value}
      </AppText>
    </View>
  );
}

function liveIconStyle(backgroundColor: string) {
  return {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  };
}

function NumberPlate({ value }: { value: string }) {
  return (
    <View
      style={{
        alignSelf: 'flex-start',
        marginTop: 6,
        borderWidth: 1.5,
        borderColor: colors.ink,
        borderRadius: 6,
        paddingHorizontal: 8,
        paddingVertical: 2,
        backgroundColor: '#FFFDF5',
      }}
    >
      <AppText size={13} weight="extra" style={{ letterSpacing: 1 }}>
        {value}
      </AppText>
    </View>
  );
}

// "Sent to 5 captains within 500 m": how far the request has reached (backend/sql/push-ride-dispatch.sql).
// Shows nothing until that SQL is installed.
function DispatchStatus({ rideId }: { rideId: string }) {
  const { t } = useLang();
  const [status, setStatus] = useState<{ captains: number; radiusKm: number } | null>(null);

  useEffect(() => {
    let stopped = false;
    const load = async () => {
      const { data, error } = await supabase.rpc('ride_dispatch_status', { p_ride_id: rideId });
      const row = Array.isArray(data) ? (data[0] as { captains?: number; radius_km?: number } | undefined) : undefined;
      if (stopped || error || !row) return;
      setStatus({ captains: Number(row.captains ?? 0), radiusKm: Number(row.radius_km ?? 0) });
    };
    void load();
    const timer = setInterval(() => void load(), 8_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [rideId]);

  if (!status) return null;
  const area = status.radiusKm < 1 ? `${Math.round(status.radiusKm * 1000)} m` : `${Math.round(status.radiusKm)} km`;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, backgroundColor: colors.blueSoft, borderRadius: 12, padding: 10 }}>
      <Ionicons name="radio-outline" size={18} color={colors.navy} />
      <AppText size={13} weight="semibold" color={colors.navy} style={{ flex: 1 }}>
        {[
          status.captains > 0
            ? t(status.captains === 1 ? 'Sent to 1 captain within {area}' : 'Sent to {n} captains within {area}', { n: status.captains, area })
            : t('Looking for captains near you…'),
        ]}
      </AppText>
    </View>
  );
}
