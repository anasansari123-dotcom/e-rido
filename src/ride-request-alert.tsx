import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import * as Location from 'expo-location';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, Vibration, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { inr, kmBetween, rideTypeLabel } from './data';
import { RIDE_REQUEST_VIBRATION } from './push-notifications';
import { useStore } from './store';
import { colors } from './theme';
import type { Ride } from './types';
import { AppText } from './ui';

// How long the popup waits for the captain before hiding itself (the request stays in the
// Requests tab until it expires or someone else takes it).
const RESPOND_SECONDS = 30;

function distanceLabel(km: number) {
  return km < 1 ? `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m` : `${km.toFixed(1)} km`;
}

// Rapido-Captain-style popup for a new ride request while the app is open: big fare, distance
// to pickup, trip distance, countdown, Accept / Reject, and the phone keeps vibrating until the
// captain answers. When the app is in the background the alarm notification does this job.
export function RideRequestAlert() {
  // `incoming` only has requests this captain can take now: none during a private trip, and
  // only sharing requests that fit the free seats during a sharing trip.
  const { incoming, online } = useStore();
  const [closed, setClosed] = useState<Set<string>>(() => new Set());

  const ride: Ride | null = online ? (incoming.find((item) => !closed.has(item.id)) ?? null) : null;
  if (!ride) return null;

  // key: every new request gets a fresh card (countdown, distance, error).
  return (
    <RequestCard
      key={ride.id}
      ride={ride}
      onClose={() => setClosed((current) => new Set(current).add(ride.id))}
    />
  );
}

function RequestCard({ ride, onClose }: { ride: Ride; onClose: () => void }) {
  const router = useRouter();
  const { acceptRide, declineRide } = useStore();
  const [accepting, setAccepting] = useState(false);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(RESPOND_SECONDS);
  const [awayKm, setAwayKm] = useState<number | null>(null);
  const [active, setActive] = useState(AppState.currentState === 'active');
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);

  // How far the pickup is from the captain (last known GPS fix: instant, no new location request).
  const { pickupLat, pickupLng } = ride;
  useEffect(() => {
    if (pickupLat === undefined || pickupLng === undefined) return;
    let alive = true;
    Location.getLastKnownPositionAsync()
      .then((position) => {
        if (!alive || !position) return;
        setAwayKm(kmBetween({ lat: position.coords.latitude, lng: position.coords.longitude }, { lat: pickupLat, lng: pickupLng }));
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [pickupLat, pickupLng]);

  // Countdown; when time is up hide the popup (the request stays listed under Requests).
  useEffect(() => {
    const tick = setInterval(() => setSecondsLeft((value) => Math.max(0, value - 1)), 1000);
    const timeout = setTimeout(() => closeRef.current(), RESPOND_SECONDS * 1000);
    return () => {
      clearInterval(tick);
      clearTimeout(timeout);
    };
  }, []);

  // Keep vibrating like an alarm while the popup is on screen.
  useEffect(() => {
    if (!active) return;
    Vibration.vibrate(RIDE_REQUEST_VIBRATION, true);
    return () => Vibration.cancel();
  }, [active]);

  async function accept() {
    if (accepting) return;
    Vibration.cancel();
    setAccepting(true);
    setError('');
    const result = await acceptRide(ride.id);
    setAccepting(false);
    if (!result.ok) {
      setError(result.error || 'This ride is no longer available.');
      setTimeout(() => closeRef.current(), 1500);
      return;
    }
    onClose();
    router.push({ pathname: '/driver/trip', params: { id: ride.id } });
  }

  function reject() {
    Vibration.cancel();
    onClose();
    declineRide(ride.id);
  }
  const close = () => onClose();

  const progress = secondsLeft / RESPOND_SECONDS;

  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, backgroundColor: 'rgba(4,45,88,0.45)' }}>
        <SafeAreaView edges={['top']} style={{ paddingHorizontal: 12, paddingTop: 8 }}>
          <View
            style={{
              backgroundColor: colors.white,
              borderRadius: 26,
              borderWidth: 3,
              borderColor: colors.green,
              padding: 16,
              shadowColor: '#000',
              shadowOpacity: 0.25,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 8 },
              elevation: 12,
            }}
          >
            <View
              style={{
                alignSelf: 'flex-start',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: colors.paper,
                borderRadius: 999,
                paddingHorizontal: 12,
                paddingVertical: 6,
              }}
            >
              <MaterialCommunityIcons
                name={ride.rideType === 'sharing' ? 'account-multiple' : 'rickshaw'}
                size={18}
                color={colors.ink}
              />
              <AppText size={15} weight="semibold">
                {rideTypeLabel(ride) ? `E-Rickshaw · ${rideTypeLabel(ride)}` : 'E-Rickshaw'}
              </AppText>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8, marginTop: 8 }}>
              <AppText size={40} weight="extra" style={{ letterSpacing: -1 }}>
                {inr(ride.fare)}
              </AppText>
              <AppText size={15} color={colors.inkSoft} style={{ marginBottom: 8 }}>
                (Cash)
              </AppText>
            </View>

            <View style={{ flexDirection: 'row', gap: 12, marginTop: 10 }}>
              <View style={{ alignItems: 'center', paddingTop: 8 }}>
                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: colors.ink }} />
                <View style={{ width: 2, flex: 1, minHeight: 40, backgroundColor: colors.ink, marginVertical: 3 }} />
                <Ionicons name="caret-down" size={14} color={colors.ink} />
              </View>
              <View style={{ flex: 1, gap: 14 }}>
                <View>
                  <AppText size={22} weight="extra">
                    {awayKm !== null ? `${distanceLabel(awayKm)} away` : 'Pickup'}
                  </AppText>
                  <AppText size={16} weight="bold" numberOfLines={2}>
                    {ride.pickup}
                  </AppText>
                  {ride.pickupArea ? (
                    <AppText size={14} color={colors.muted} numberOfLines={2}>
                      {ride.pickupArea}
                    </AppText>
                  ) : null}
                </View>
                <View>
                  <AppText size={22} weight="extra">
                    {ride.distanceKm.toFixed(1)} km trip
                  </AppText>
                  <View style={{ alignSelf: 'flex-start', backgroundColor: colors.mint, borderRadius: 4, paddingHorizontal: 4 }}>
                    <AppText size={16} weight="bold" numberOfLines={2}>
                      {ride.drop}
                    </AppText>
                  </View>
                  {ride.dropArea ? (
                    <AppText size={14} color={colors.muted} numberOfLines={2}>
                      {ride.dropArea}
                    </AppText>
                  ) : null}
                </View>
              </View>
            </View>

            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                backgroundColor: colors.greenDark,
                borderRadius: 8,
                paddingHorizontal: 12,
                paddingVertical: 8,
                marginTop: 14,
              }}
            >
              <Ionicons name="person-circle-outline" size={18} color="#FFFFFF" />
              <AppText size={14} weight="bold" color="#FFFFFF" numberOfLines={1} style={{ flex: 1 }}>
                {ride.passengerName} · about {ride.minutes} min
              </AppText>
            </View>

            {error ? (
              <AppText size={13} weight="bold" color={colors.danger} style={{ marginTop: 10 }}>
                {error}
              </AppText>
            ) : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 }}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Reject ride"
                onPress={reject}
                disabled={accepting}
                style={({ pressed }) => ({
                  width: 60,
                  height: 60,
                  borderRadius: 30,
                  borderWidth: 4,
                  borderColor: progress > 0.33 ? colors.danger : colors.gold,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.7 : 1,
                })}
              >
                <AppText size={15} weight="extra" color={colors.danger}>
                  {secondsLeft}s
                </AppText>
                <Ionicons name="close" size={14} color={colors.danger} />
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={accept}
                disabled={accepting}
                style={({ pressed }) => ({
                  flex: 1,
                  height: 60,
                  borderRadius: 30,
                  backgroundColor: colors.gold,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed || accepting ? 0.85 : 1,
                })}
              >
                <AppText size={22} weight="extra" color={colors.ink}>
                  {accepting ? 'Accepting…' : 'Accept'}
                </AppText>
              </Pressable>
            </View>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
