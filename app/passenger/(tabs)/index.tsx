import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  fareSlabs,
  firstName,
  formatWhen,
  greeting,
  inr,
  kmBetween,
  passengerHeadline,
  PRIVATE_FARE_MULTIPLIER,
  quoteBetween,
} from '../../../src/data';
import { RealMap } from '../../../src/real-map';
import { useStore } from '../../../src/store';
import { colors, shadow } from '../../../src/theme';
import type { Ride } from '../../../src/types';
import { AppText, Avatar, Banner, PulseDot, SectionLabel, StatusPill, Wordmark } from '../../../src/ui';
import { useCurrentLocation } from '../../../src/use-current-location';
import { LocationBanner } from '../../../src/location-banner';
import { getNearbyPlaces, type NearbyPlace } from '../../../utils/api';

type Icon = keyof typeof Ionicons.glyphMap;
type Point = { lat: number; lng: number };

// Used only when GPS is not available yet (the app's default city).
const delhiPopular: { id: string; label: string; icon: Icon }[] = [
  { id: 'rajiv', label: 'Rajiv Chowk', icon: 'train-outline' },
  { id: 'cp', label: 'CP', icon: 'business-outline' },
  { id: 'khan', label: 'Khan Market', icon: 'basket-outline' },
  { id: 'aiims', label: 'AIIMS', icon: 'medkit-outline' },
];

const kindIcons: Record<string, Icon> = {
  train_station: 'train-outline',
  bus_station: 'bus-outline',
  hospital: 'medkit-outline',
  shopping_mall: 'bag-handle-outline',
  university: 'school-outline',
  tourist_attraction: 'camera-outline',
  park: 'leaf-outline',
  supermarket: 'cart-outline',
};

const NEAR_KM = 25; // "Ride again" only suggests drops in the passenger's own area
const HERE_KM = 0.3; // ...and skips the place they are standing at

function distanceLabel(from: Point, to: Point) {
  const km = kmBetween(from, to);
  return km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1)} km`;
}

function fareFrom(from: Point, to: Point & { name: string; area?: string }) {
  return quoteBetween(
    { id: 'here', name: 'Here', area: '', lat: from.lat, lng: from.lng },
    { id: 'there', name: to.name, area: to.area ?? '', lat: to.lat, lng: to.lng },
  ).fare;
}

// Unique completed drops with coordinates. With GPS: only drops near the passenger, nearest first.
// Without GPS: newest first.
function recentDrops(rides: Ride[], here: Point | null) {
  const seen = new Set<string>();
  const unique = rides
    .filter((ride) => ride.status === 'completed' && ride.dropLat !== undefined && ride.dropLng !== undefined)
    .filter((ride) => {
      const key = ride.drop.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  if (!here) return unique.slice(0, 3);
  return unique
    .map((ride) => ({ ride, km: kmBetween(here, { lat: ride.dropLat as number, lng: ride.dropLng as number }) }))
    .filter(({ km }) => km >= HERE_KM && km <= NEAR_KM)
    .sort((a, b) => a.km - b.km)
    .slice(0, 3)
    .map(({ ride }) => ride);
}

// Fetches popular places once per ~1 km area the passenger is in.
function useNearbyPlaces(here: Point | null) {
  const cell = here ? `${here.lat.toFixed(2)},${here.lng.toFixed(2)}` : '';
  const [state, setState] = useState<{ cell: string; places: NearbyPlace[]; failed: boolean }>({
    cell: '',
    places: [],
    failed: false,
  });
  const lat = here?.lat;
  const lng = here?.lng;
  useEffect(() => {
    if (!cell || lat === undefined || lng === undefined) return;
    let cancelled = false;
    getNearbyPlaces({ lat, lng }).then((result) => {
      if (cancelled) return;
      setState(result.ok ? { cell, places: result.data.places, failed: false } : { cell, places: [], failed: true });
    });
    return () => {
      cancelled = true;
    };
    // Re-fetch only when the passenger moves to another ~1 km cell, not on every GPS jitter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cell]);
  const fresh = state.cell === cell;
  return { places: fresh ? state.places : [], loading: Boolean(cell) && !fresh, failed: fresh && state.failed };
}

export default function PassengerHome() {
  const router = useRouter();
  const { user, activePassengerRide, passengerRides, refreshRides } = useStore();
  const [refreshing, setRefreshing] = useState(false);
  const [message, setMessage] = useState('');
  const {
    place: currentLocation,
    error: locationError,
    loading: locating,
    canAskAgain,
    locate,
  } = useCurrentLocation(true);
  const here = useMemo<Point | null>(
    () => (currentLocation ? { lat: currentLocation.lat, lng: currentLocation.lng } : null),
    [currentLocation],
  );
  const nearby = useNearbyPlaces(here);
  if (!user) return null;

  const again = recentDrops(passengerRides, here);
  const nearbyPopular = nearby.places.filter((place) => !here || kmBetween(here, place) >= HERE_KM).slice(0, 8);
  // "district, city, ..." from reverse geocoding: show the city part in the section title.
  const areaParts = currentLocation?.area.split(',').map((part) => part.trim()).filter(Boolean) ?? [];
  const city = areaParts[1] ?? areaParts[0] ?? '';

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.paper }} edges={['top']}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              setMessage('');
              const result = await refreshRides();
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
        {message ? <Banner message={message} /> : null}
        <LocationBanner
          message={locationError}
          canAskAgain={canAskAgain}
          loading={locating}
          onRetry={() => void locate()}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Wordmark size={22} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open profile"
            onPress={() => router.push('/passenger/profile')}
          >
            <Avatar name={user.name} />
          </Pressable>
        </View>

        <AppText color={colors.muted} style={{ marginTop: 22 }}>
          {greeting()},
        </AppText>
        <AppText size={30} weight="extra" style={{ letterSpacing: -0.6 }}>
          {firstName(user.name)}
        </AppText>

        {activePassengerRide ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => router.push({ pathname: '/passenger/tracking', params: { id: activePassengerRide.id } })}
            style={({ pressed }) => ({
              marginTop: 18,
              backgroundColor: colors.goldSoft,
              borderRadius: 20,
              padding: 16,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              opacity: pressed ? 0.9 : 1,
            })}
          >
            <PulseDot />
            <View style={{ flex: 1 }}>
              <AppText weight="bold">{passengerHeadline(activePassengerRide.status)}</AppText>
              <AppText size={13} color={colors.inkSoft} numberOfLines={1} style={{ marginTop: 2 }}>
                {activePassengerRide.pickup} → {activePassengerRide.drop}
              </AppText>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <StatusPill status={activePassengerRide.status} />
                <AppText size={13} weight="bold">
                  {inr(activePassengerRide.fare)}
                </AppText>
              </View>
            </View>
            <Ionicons name="chevron-forward" size={20} color={colors.goldDark} />
          </Pressable>
        ) : null}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Book a ride. Where to?"
          onPress={() => router.push('/passenger/book')}
          style={({ pressed }) => ({
            marginTop: 18,
            backgroundColor: colors.greenDark,
            borderRadius: 24,
            padding: 14,
            opacity: pressed ? 0.94 : 1,
            ...shadow,
          })}
        >
          <View pointerEvents="none">
            <RealMap
              current={
                currentLocation
                  ? { latitude: currentLocation.lat, longitude: currentLocation.lng, title: currentLocation.name }
                  : undefined
              }
              height={150}
            />
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 12, marginLeft: 2 }}>
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.gold }} />
            <AppText size={12} weight="semibold" color="rgba(255,255,255,0.8)" numberOfLines={1} style={{ flex: 1 }}>
              {currentLocation ? `Pickup: ${currentLocation.name}` : 'Finding your location…'}
            </AppText>
          </View>
          <View
            style={{
              marginTop: 10,
              height: 54,
              borderRadius: 16,
              backgroundColor: colors.white,
              paddingHorizontal: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
            }}
          >
            <Ionicons name="search" size={18} color={colors.green} />
            <AppText weight="bold" style={{ flex: 1 }}>
              Where to?
            </AppText>
            <View
              style={{
                width: 32,
                height: 32,
                borderRadius: 10,
                backgroundColor: colors.gold,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name="arrow-forward" size={17} color={colors.greenDeep} />
            </View>
          </View>
          <AppText size={12} color="rgba(255,255,255,0.7)" style={{ marginTop: 10, marginLeft: 2 }}>
            First ride free · No surge · Pay in cash
          </AppText>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open full map"
          onPress={() => router.push('/passenger/map')}
          style={({ pressed }) => ({
            marginTop: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            paddingVertical: 8,
            opacity: pressed ? 0.7 : 1,
          })}
        >
          <Ionicons name="map-outline" size={16} color={colors.green} />
          <AppText size={13} weight="bold" color={colors.green}>
            Open full map
          </AppText>
        </Pressable>

        {again.length > 0 ? (
          <>
            <SectionLabel style={{ marginTop: 24 }}>RIDE AGAIN</SectionLabel>
            <View
              style={{
                backgroundColor: colors.white,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: colors.line,
                paddingHorizontal: 14,
              }}
            >
              {again.map((ride, index) => (
                <Pressable
                  key={ride.id}
                  accessibilityRole="button"
                  onPress={() =>
                    router.push({
                      pathname: '/passenger/book',
                      params: {
                        dropName: ride.drop,
                        dropArea: ride.dropArea ?? '',
                        dropLat: String(ride.dropLat),
                        dropLng: String(ride.dropLng),
                      },
                    })
                  }
                  style={({ pressed }) => ({
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingVertical: 12,
                    borderBottomWidth: index === again.length - 1 ? 0 : 1,
                    borderBottomColor: colors.line,
                    opacity: pressed ? 0.7 : 1,
                  })}
                >
                  <View
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 14,
                      backgroundColor: colors.mint,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Ionicons name="time-outline" size={18} color={colors.green} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <AppText weight="semibold" numberOfLines={1}>
                      {ride.drop}
                    </AppText>
                    <AppText size={12} color={colors.muted} numberOfLines={1}>
                      {here
                        ? `${distanceLabel(here, { lat: ride.dropLat as number, lng: ride.dropLng as number })} away · ${ride.dropArea || 'Previous drop'}`
                        : `${ride.dropArea || 'Previous drop'} · ${formatWhen(ride.createdAt)}`}
                    </AppText>
                  </View>
                  {here ? (
                    <AppText size={13} weight="bold" color={colors.green}>
                      {inr(fareFrom(here, { name: ride.drop, lat: ride.dropLat as number, lng: ride.dropLng as number }))}
                    </AppText>
                  ) : null}
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        {here ? (
          nearby.loading || nearbyPopular.length > 0 ? (
            <>
              <SectionLabel style={{ marginTop: 24 }}>
                {city ? `POPULAR NEAR YOU · ${city.toUpperCase()}` : 'POPULAR NEAR YOU'}
              </SectionLabel>
              {nearby.loading ? (
                <AppText size={13} color={colors.muted}>
                  Finding popular places around you…
                </AppText>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: 10, paddingRight: 4 }}
                >
                  {nearbyPopular.map((place) => (
                    <Pressable
                      key={place.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Ride to ${place.name}`}
                      onPress={() =>
                        router.push({
                          pathname: '/passenger/book',
                          params: {
                            dropName: place.name,
                            dropArea: place.area,
                            dropLat: String(place.lat),
                            dropLng: String(place.lng),
                          },
                        })
                      }
                      style={({ pressed }) => ({
                        width: 132,
                        backgroundColor: colors.white,
                        borderRadius: 18,
                        borderWidth: 1,
                        borderColor: colors.line,
                        padding: 12,
                        opacity: pressed ? 0.75 : 1,
                      })}
                    >
                      <View
                        style={{
                          width: 38,
                          height: 38,
                          borderRadius: 13,
                          backgroundColor: colors.mint,
                          alignItems: 'center',
                          justifyContent: 'center',
                        }}
                      >
                        <Ionicons name={kindIcons[place.kind] ?? 'location-outline'} size={19} color={colors.green} />
                      </View>
                      <AppText size={13} weight="bold" numberOfLines={2} style={{ marginTop: 8, minHeight: 34 }}>
                        {place.name}
                      </AppText>
                      <View
                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 6 }}
                      >
                        <AppText size={11} color={colors.muted}>
                          {distanceLabel(here, place)}
                        </AppText>
                        <AppText size={12} weight="bold" color={colors.green}>
                          {inr(fareFrom(here, place))}
                        </AppText>
                      </View>
                    </Pressable>
                  ))}
                </ScrollView>
              )}
            </>
          ) : null
        ) : (
          <>
        <SectionLabel style={{ marginTop: 24 }}>POPULAR IN DELHI</SectionLabel>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          {delhiPopular.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={`Ride to ${item.label}`}
              onPress={() => router.push({ pathname: '/passenger/book', params: { drop: item.id } })}
              style={({ pressed }) => ({ width: 76, alignItems: 'center', opacity: pressed ? 0.7 : 1 })}
            >
              <View
                style={{
                  width: 58,
                  height: 58,
                  borderRadius: 20,
                  backgroundColor: colors.white,
                  borderWidth: 1,
                  borderColor: colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name={item.icon} size={22} color={colors.green} />
              </View>
              <AppText size={12} weight="semibold" center numberOfLines={1} style={{ marginTop: 8 }}>
                {item.label}
              </AppText>
            </Pressable>
          ))}
        </View>
          </>
        )}

        <View style={{ marginTop: 24, backgroundColor: colors.greenDeep, borderRadius: 20, padding: 18 }}>
          <AppText size={12} weight="bold" color={colors.gold} style={{ letterSpacing: 0.8 }}>
            WHY ERIDE
          </AppText>
          <AppText size={20} weight="extra" color="#FFFFFF" style={{ marginTop: 8 }}>
            A fair fare, before you sit down.
          </AppText>
          <View style={{ marginTop: 12, gap: 8 }}>
            {[
              ['flash-outline', 'Quiet, zero-emission e-rickshaws'],
              ['pricetag-outline', 'Fare locked at booking, no surge'],
              [
                'cash-outline',
                `Sharing seat: ${inr(fareSlabs.shortFare)} up to ${fareSlabs.shortKm} km · ${inr(fareSlabs.midFare)} up to ${fareSlabs.midKm} km · +${inr(fareSlabs.extraPerKm)}/km after`,
              ],
              ['person-outline', `Private ride: whole e-rickshaw for ${PRIVATE_FARE_MULTIPLIER}× the seat fare`],
              ['shield-checkmark-outline', 'OTP check before every ride'],
            ].map(([icon, text]) => (
              <View key={text} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={16} color={colors.gold} />
                <AppText size={13} color="rgba(255,255,255,0.82)">
                  {text}
                </AppText>
              </View>
            ))}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
