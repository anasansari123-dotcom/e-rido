import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import {
  distanceLabel,
  firstParam,
  formatWhen,
  inr,
  isFreeRide,
  sharingRouteFit,
  VEHICLE_SEATS,
} from '../../../src/data';
import { useLang } from '../../../src/i18n';
import { useStore } from '../../../src/store';
import { colors } from '../../../src/theme';
import type { Ride } from '../../../src/types';
import { AppText, Avatar, Banner, Button, EmptyState, Page, PassengerCountBanner, PulseDot, Surface } from '../../../src/ui';
import { useCurrentLocation } from '../../../src/use-current-location';

export default function RequestsScreen() {
  const router = useRouter();
  const { incoming, online, setOnline, activeDriverRides, capacity, acceptRide, declineRide, refreshRides } = useStore();
  const { t } = useLang();
  const [message, setMessage] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [accepting, setAccepting] = useState<string | null>(null);
  const { place: here } = useCurrentLocation(true);

  async function onAccept(id: string) {
    if (accepting) return;
    setAccepting(id);
    setMessage('');
    const result = await acceptRide(id);
    setAccepting(null);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    router.push({ pathname: '/driver/trip', params: { id } });
  }

  // "Accept" pressed on a ride-request notification opens this screen with ?accept=<ride id>.
  const params = useLocalSearchParams<{ accept?: string }>();
  const fromNotification = firstParam(params.accept);
  const onAcceptRef = useRef(onAccept);
  useEffect(() => {
    onAcceptRef.current = onAccept;
  });
  useEffect(() => {
    if (!fromNotification) return;
    router.setParams({ accept: undefined });
    void onAcceptRef.current(fromNotification);
  }, [fromNotification, router]);

  // During a sharing trip, requests on the way (pickup near, same direction) come first.
  const onTrip = activeDriverRides.length > 0;
  const listed = incoming
    .map((ride: Ride) => ({ ride, fit: sharingRouteFit(ride, activeDriverRides, here) }))
    .sort((a, b) => (a.fit.onRoute === b.fit.onRoute ? 0 : a.fit.onRoute ? -1 : 1));

  return (
    <Page
      refreshing={refreshing}
      onRefresh={async () => {
        setRefreshing(true);
        setMessage('');
        const result = await refreshRides();
        setRefreshing(false);
        if (!result.ok) setMessage(result.error);
      }}
    >
      <AppText size={30} weight="extra">
        Requests
      </AppText>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4, marginBottom: 18 }}>
        {online ? <PulseDot color={colors.green} /> : null}
        <AppText color={colors.muted}>
          {online ? 'Listening for new trips near you.' : 'Go online to see nearby requests.'}
        </AppText>
      </View>
      {message ? <Banner message={message} /> : null}
      {online && capacity.trips > 0 ? (
        <Banner
          tone="info"
          message={
            capacity.locked
              ? t('You are on a private ride. New requests will show after you finish it.')
              : capacity.seatsFree > 0
                ? t('Sharing trip: {a} of {b} seats filled. Showing sharing requests that fit your {n} free seat(s).', { a: capacity.seatsUsed, b: VEHICLE_SEATS, n: capacity.seatsFree })
                : t('Your e-rickshaw is full. Drop a passenger to get more sharing requests.')
          }
        />
      ) : null}
      {!online ? (
        <EmptyState
          title="You are offline"
          body="Passengers cannot request you until you go online."
          action={<Button label="Go online" onPress={() => setOnline(true)} />}
        />
      ) : incoming.length === 0 ? (
        <EmptyState
          title="No requests right now"
          body={
            activeDriverRides.length > 0
              ? 'Requests you can take with your current trip will appear here.'
              : 'Stay online. New trips will appear here automatically.'
          }
        />
      ) : (
        <View style={{ gap: 12 }}>
          {listed.map(({ ride, fit }) => {
            const away = fit.pickupKm !== null ? distanceLabel(fit.pickupKm) : null;
            return (
              <Surface key={ride.id}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <Avatar name={ride.passengerName} size={40} />
                  <View style={{ flex: 1 }}>
                    <AppText weight="bold" numberOfLines={1}>
                      {[ride.passengerName]}
                    </AppText>
                    <AppText size={12} color={colors.muted}>
                      {t('Requested {when}', { when: formatWhen(ride.createdAt).toLowerCase() })}
                    </AppText>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <AppText size={22} weight="extra" color={isFreeRide(ride) ? colors.green : colors.ink}>
                      {isFreeRide(ride) ? inr(ride.listFare ?? 0) : inr(ride.fare)}
                    </AppText>
                    <AppText size={12} weight={isFreeRide(ride) ? 'bold' : 'regular'} color={isFreeRide(ride) ? colors.green : colors.muted}>
                      {isFreeRide(ride) ? 'FREE · MTUK pays' : 'Cash'}
                    </AppText>
                  </View>
                </View>

                {ride.rideType ? (
                  <View style={{ marginTop: 12 }}>
                    <PassengerCountBanner ride={ride} compact />
                  </View>
                ) : null}

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                  {away ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        backgroundColor: colors.mint,
                        borderRadius: 999,
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                      }}
                    >
                      <Ionicons name="navigate" size={12} color={colors.greenDark} />
                      <AppText size={12} weight="bold" color={colors.greenDark}>
                        {t('Pickup {d}', { d: t('{d} away', { d: away }) })}
                      </AppText>
                    </View>
                  ) : null}
                  {onTrip ? (
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 5,
                        backgroundColor: fit.onRoute ? colors.mint : colors.goldSoft,
                        borderRadius: 999,
                        paddingHorizontal: 10,
                        paddingVertical: 4,
                      }}
                    >
                      <Ionicons
                        name={fit.onRoute ? 'checkmark-circle' : 'git-branch-outline'}
                        size={12}
                        color={fit.onRoute ? colors.greenDark : colors.goldDark}
                      />
                      <AppText size={12} weight="bold" color={fit.onRoute ? colors.greenDark : colors.goldDark}>
                        {fit.onRoute ? 'On your route' : 'Off your route'}
                      </AppText>
                    </View>
                  ) : null}
                </View>

                <View style={{ flexDirection: 'row', gap: 12, marginTop: 14 }}>
                  <View style={{ alignItems: 'center', paddingTop: 6 }}>
                    <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.green }} />
                    <View style={{ width: 2, flex: 1, minHeight: 22, backgroundColor: colors.line, marginVertical: 3 }} />
                    <View style={{ width: 9, height: 9, borderRadius: 2, backgroundColor: colors.gold }} />
                  </View>
                  <View style={{ flex: 1, gap: 10 }}>
                    <View>
                      <AppText weight="semibold" numberOfLines={1}>
                        {ride.pickup}
                      </AppText>
                      {ride.pickupArea ? (
                        <AppText size={12} color={colors.muted} numberOfLines={1}>
                          {ride.pickupArea}
                        </AppText>
                      ) : null}
                    </View>
                    <View>
                      <AppText weight="semibold" numberOfLines={1}>
                        {ride.drop}
                      </AppText>
                      {ride.dropArea ? (
                        <AppText size={12} color={colors.muted} numberOfLines={1}>
                          {ride.dropArea}
                        </AppText>
                      ) : null}
                    </View>
                  </View>
                </View>

                <AppText size={13} color={colors.muted} style={{ marginTop: 12, marginBottom: 14 }}>
                  {t('Trip: {km} km · about {n} min', { km: ride.distanceKm.toFixed(1), n: ride.minutes })}
                </AppText>
                <View style={{ flexDirection: 'row', gap: 10 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Decline"
                      variant="secondary"
                      onPress={() => declineRide(ride.id)}
                      disabled={accepting === ride.id}
                    />
                  </View>
                  <View style={{ flex: 1.4 }}>
                    <Button
                      label={accepting === ride.id ? 'Accepting…' : 'Accept'}
                      onPress={() => onAccept(ride.id)}
                      loading={accepting === ride.id}
                      disabled={accepting !== null && accepting !== ride.id}
                    />
                  </View>
                </View>
              </Surface>
            );
          })}
        </View>
      )}
    </Page>
  );
}
