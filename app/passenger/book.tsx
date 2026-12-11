import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, TextInput, View } from 'react-native';

import { firstParam, inr, MAX_SHARING_SEATS, places, quoteBetween, rideFare } from '../../src/data';
import { decodePolyline } from '../../src/polyline';
import { RealMap } from '../../src/real-map';
import { useStore } from '../../src/store';
import { colors, font, shadow } from '../../src/theme';
import { AppText, Banner, Button, Page, ScreenHeader } from '../../src/ui';
import type { Place, RideType } from '../../src/types';
import { useCurrentLocation } from '../../src/use-current-location';
import { LocationBanner } from '../../src/location-banner';
import {
  getPlaceDetails,
  getRouteQuote,
  newPlacesSession,
  searchRealPlaces,
  type PlaceSuggestion,
  type RouteQuote,
} from '../../utils/api';

const connaught = places.find((place) => place.id === 'cp') ?? places[0];

type Choice = Place | PlaceSuggestion;

function isSuggestion(choice: Choice): choice is PlaceSuggestion {
  return 'placeId' in choice;
}

// A drop passed in from the home screen: a known Delhi place id, or a previous ride's drop ("Ride again").
function presetDrop(params: {
  drop?: string | string[];
  dropName?: string | string[];
  dropArea?: string | string[];
  dropLat?: string | string[];
  dropLng?: string | string[];
}): Place | null {
  const known = places.find((place) => place.id === firstParam(params.drop));
  if (known) return known;
  const name = firstParam(params.dropName);
  const lat = Number(firstParam(params.dropLat));
  const lng = Number(firstParam(params.dropLng));
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { id: `again-${lat},${lng}`, name, area: firstParam(params.dropArea) ?? '', lat, lng };
}

function routeKey(pickup: Place, drop: Place) {
  return `${pickup.lat},${pickup.lng}>${drop.lat},${drop.lng}`;
}

function currentPickupText(place: Place) {
  const detail = place.name === 'Current location' ? place.area : place.name;
  return `Current location · ${detail}`;
}

export default function BookScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    drop?: string;
    dropName?: string;
    dropArea?: string;
    dropLat?: string;
    dropLng?: string;
  }>();
  const { bookRide, activePassengerRide, passengerRides } = useStore();
  const preset = presetDrop(params);
  const [pickup, setPickup] = useState<Place | null>(connaught);
  const [drop, setDrop] = useState<Place | null>(preset);
  const [pickupText, setPickupText] = useState(connaught.name);
  const [dropText, setDropText] = useState(preset?.name ?? '');
  const [active, setActive] = useState<'pickup' | 'drop' | null>(preset ? null : 'drop');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [placeSearch, setPlaceSearch] = useState<{ query: string; places: PlaceSuggestion[]; failed: boolean }>({
    query: '',
    places: [],
    failed: false,
  });
  const [searchingPlaces, setSearchingPlaces] = useState(false);
  const [placesSession, setPlacesSession] = useState(newPlacesSession);
  const [resolvingPlace, setResolvingPlace] = useState(false);
  const [route, setRoute] = useState<{ key: string; quote: RouteQuote | null }>({ key: '', quote: null });
  const [pickupEdited, setPickupEdited] = useState(false);
  const [rideType, setRideType] = useState<RideType>('sharing');
  const [seats, setSeats] = useState(1);
  const {
    place: currentLocation,
    loading: locating,
    error: locationError,
    canAskAgain,
    locate,
  } = useCurrentLocation(true);

  const { drop: dropParam, dropName, dropArea, dropLat, dropLng } = params;
  useEffect(() => {
    const match = presetDrop({ drop: dropParam, dropName, dropArea, dropLat, dropLng });
    if (!match) return;
    const timer = setTimeout(() => {
      setDrop(match);
      setDropText(match.name);
      setActive(null);
    }, 0);
    return () => clearTimeout(timer);
  }, [dropParam, dropName, dropArea, dropLat, dropLng]);

  useEffect(() => {
    if (!currentLocation || pickupEdited) return;
    const timer = setTimeout(() => {
      setPickup(currentLocation);
      setPickupText(currentPickupText(currentLocation));
    }, 0);
    return () => clearTimeout(timer);
  }, [currentLocation, pickupEdited]);

  const samePlace = Boolean(pickup && drop && pickup.id === drop.id);
  const currentKey = pickup && drop && !samePlace ? routeKey(pickup, drop) : '';
  const estimate = pickup && drop && !samePlace ? quoteBetween(pickup, drop) : null;
  // Show the Routes API fare once it arrives; the straight-line estimate is only a fallback.
  const quoting = Boolean(currentKey) && route.key !== currentKey;
  const quote = route.key === currentKey && route.quote ? route.quote : estimate;
  // Prices from the server quote when it sends them; same formula locally otherwise.
  const sharingSeatFare = quote
    ? (route.key === currentKey && route.quote?.fares?.sharing) || rideFare(quote.distanceKm, 'sharing', 1)
    : 0;
  const privateFare = quote
    ? (route.key === currentKey && route.quote?.fares?.private) || rideFare(quote.distanceKm, 'private')
    : 0;
  const maxSeats = (route.key === currentKey && route.quote?.seats?.maxSharing) || MAX_SHARING_SEATS;
  const bookedSeats = rideType === 'sharing' ? Math.min(seats, maxSeats) : 1;
  const total = rideType === 'private' ? privateFare : sharingSeatFare * bookedSeats;
  const routePath = useMemo(
    () => (route.key === currentKey && route.quote?.polyline ? decodePolyline(route.quote.polyline) : undefined),
    [currentKey, route],
  );

  useEffect(() => {
    if (!pickup || !drop || !currentKey) return;
    let cancelled = false;
    getRouteQuote(pickup, drop).then((result) => {
      if (!cancelled) setRoute({ key: currentKey, quote: result.ok ? result.data.quote : null });
    });
    return () => {
      cancelled = true;
    };
  }, [currentKey, drop, pickup]);

  const query = (active === 'pickup' ? pickupText : dropText).trim().toLowerCase();
  const nearLat = currentLocation?.lat;
  const nearLng = currentLocation?.lng;
  useEffect(() => {
    if (!active || query.length < 3) return;
    let cancelled = false;
    const near = nearLat !== undefined && nearLng !== undefined ? { lat: nearLat, lng: nearLng } : undefined;
    const timer = setTimeout(() => {
      setSearchingPlaces(true);
      searchRealPlaces(query, placesSession, near)
        .then((result) => {
          if (cancelled) return;
          setPlaceSearch(
            result.ok
              ? { query, places: result.data.suggestions, failed: false }
              : { query, places: [], failed: true },
          );
        })
        .finally(() => {
          if (!cancelled) setSearchingPlaces(false);
        });
    }, 450);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, nearLat, nearLng, placesSession, query]);
  // Places from the passenger's own past rides (with real coordinates), for both boxes.
  const otherStop = active === 'pickup' ? drop : pickup;
  const recent = useMemo(() => {
    const seen = new Set<string>();
    const list: Place[] = [];
    for (const ride of passengerRides) {
      const stops: Place[] = [];
      if (ride.dropLat !== undefined && ride.dropLng !== undefined) {
        stops.push({ id: `recent-${ride.dropLat},${ride.dropLng}`, name: ride.drop, area: ride.dropArea ?? '', lat: ride.dropLat, lng: ride.dropLng });
      }
      if (ride.pickupLat !== undefined && ride.pickupLng !== undefined) {
        stops.push({ id: `recent-${ride.pickupLat},${ride.pickupLng}`, name: ride.pickup, area: ride.pickupArea ?? '', lat: ride.pickupLat, lng: ride.pickupLng });
      }
      for (const stop of stops) {
        const key = stop.name.trim().toLowerCase();
        if (!key || key.startsWith('current location') || seen.has(key)) continue;
        seen.add(key);
        list.push(stop);
      }
    }
    return list;
  }, [passengerRides]);

  const matches = (place: { name: string; area: string }) =>
    !query || place.name.toLowerCase().includes(query) || place.area.toLowerCase().includes(query);
  const notOther = (place: Place) =>
    !otherStop || Math.abs(place.lat - otherStop.lat) > 1e-5 || Math.abs(place.lng - otherStop.lng) > 1e-5;

  const recentMatches = active ? recent.filter((place) => matches(place) && notOther(place)).slice(0, query ? 3 : 4) : [];
  // The built-in Delhi list only appears when the typed text matches it (it is not location-aware).
  const localMatches = active && query ? places.filter((place) => matches(place) && notOther(place)) : [];
  const remoteSuggestions = placeSearch.query === query ? placeSearch.places : [];
  const searchFailed = placeSearch.query === query && placeSearch.failed;
  const sameName = (a: { name: string; area: string }, b: { name: string; area: string }) =>
    a.name.toLowerCase() === b.name.toLowerCase();
  const suggestions: { choice: Choice; recent: boolean }[] = [
    ...recentMatches.map((choice) => ({ choice, recent: true })),
    ...remoteSuggestions
      .filter((remote) => !recentMatches.some((item) => sameName(item, remote)))
      .map((choice) => ({ choice, recent: false })),
    ...localMatches
      .filter((local) => !remoteSuggestions.some((remote) => sameName(remote, local)))
      .filter((local) => !recentMatches.some((item) => sameName(item, local)))
      .map((choice) => ({ choice, recent: false })),
  ].slice(0, 7);

  function updateStop(kind: 'pickup' | 'drop', text: string) {
    setActive(kind);
    setMessage('');
    const match = places.find((place) => place.name.toLowerCase() === text.trim().toLowerCase());
    if (kind === 'pickup') {
      setPickupEdited(true);
      setPickupText(text);
      setPickup(match ?? null);
    } else {
      setDropText(text);
      setDrop(match ?? null);
    }
  }

  async function choose(choice: Choice) {
    if (resolvingPlace) return;
    const kind = active;
    let place: Place;
    if (isSuggestion(choice)) {
      setResolvingPlace(true);
      const result = await getPlaceDetails(choice, placesSession);
      setResolvingPlace(false);
      // The session ends with this Place Details call; start a fresh one for the next search.
      setPlacesSession(newPlacesSession());
      if (!result.ok) {
        setMessage(result.error);
        return;
      }
      place = result.data;
    } else {
      place = choice;
    }
    if (kind === 'pickup') {
      setPickupEdited(true);
      setPickup(place);
      setPickupText(place.name);
      setActive(drop ? null : 'drop');
    } else {
      setDrop(place);
      setDropText(place.name);
      setActive(pickup ? null : 'pickup');
    }
    setMessage('');
  }

  function swap() {
    setPickupEdited(true);
    setPickup(drop);
    setDrop(pickup);
    setPickupText(drop?.name ?? '');
    setDropText(pickup?.name ?? '');
  }

  async function useCurrentPickup() {
    const current = currentLocation ?? (await locate());
    if (!current) return;
    setPickupEdited(false);
    setPickup(current);
    setPickupText(currentPickupText(current));
    setActive(drop ? null : 'drop');
    setMessage('');
  }

  async function confirm() {
    if (!quote || !pickup || !drop || submitting) return;
    setSubmitting(true);
    const result = await bookRide({
      pickup: pickup.name,
      pickupArea: pickup.area,
      pickupLat: pickup.lat,
      pickupLng: pickup.lng,
      drop: drop.name,
      dropArea: drop.area,
      dropLat: drop.lat,
      dropLng: drop.lng,
      rideType,
      seats: bookedSeats,
    });
    setSubmitting(false);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    router.replace({ pathname: '/passenger/tracking', params: { id: result.ride.id } });
  }

  return (
    <Page
      bottomInset={!quote}
      footer={
        quote ? (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <AppText weight="bold">Choose your ride</AppText>
              <AppText size={12} color={colors.muted}>
                {quote.distanceKm.toFixed(1)} km · {quote.minutes} min
              </AppText>
            </View>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <RideTypeCard
                icon="account-multiple"
                title="Sharing"
                price={`${inr(sharingSeatFare)}/seat`}
                detail="Others may join on the way"
                selected={rideType === 'sharing'}
                onPress={() => setRideType('sharing')}
              />
              <RideTypeCard
                icon="rickshaw"
                title="Private"
                price={inr(privateFare)}
                detail="Whole e-rickshaw, only you"
                selected={rideType === 'private'}
                onPress={() => setRideType('private')}
              />
            </View>
            {rideType === 'sharing' ? (
              <SeatPicker value={bookedSeats} max={maxSeats} onChange={setSeats} />
            ) : null}
            <AppText size={12} color={colors.muted}>
              {quoting
                ? 'Checking the road route…'
                : rideType === 'sharing'
                  ? 'The driver may pick up and drop other passengers on the way. Pay in cash when you arrive.'
                  : 'No other passenger will be picked up. Pay in cash when you arrive.'}
            </AppText>
            <Button
              label={
                submitting
                  ? 'Booking…'
                  : `Book ${rideType === 'private' ? 'Private' : 'Sharing'} · ${inr(total)}`
              }
              onPress={confirm}
              loading={submitting}
              disabled={quoting}
            />
          </>
        ) : undefined
      }
    >
      <ScreenHeader title="Plan your ride" subtitle="Live GPS pickup with upfront fare." fallback="/passenger" />
      {activePassengerRide ? (
        <Banner tone="info" message="You already have a ride in progress. Finish or cancel it before booking another." />
      ) : null}
      {message ? <Banner message={message} /> : null}
      <LocationBanner
        message={locationError}
        canAskAgain={canAskAgain}
        loading={locating}
        onRetry={() => void locate()}
      />
      {samePlace ? <Banner message="Pickup and drop should be different places." /> : null}

      {/* While typing, the map is hidden so the suggestion popup stays above the keyboard. */}
      <View style={{ marginBottom: 14, display: active ? 'none' : 'flex' }}>
        <RealMap
          current={
            currentLocation
              ? { latitude: currentLocation.lat, longitude: currentLocation.lng, title: currentLocation.name }
              : undefined
          }
          pickup={pickup ? { latitude: pickup.lat, longitude: pickup.lng, title: pickup.name } : undefined}
          drop={drop ? { latitude: drop.lat, longitude: drop.lng, title: drop.name } : undefined}
          route={routePath}
          height={190}
        />
      </View>

      <View
        style={{
          backgroundColor: colors.white,
          borderRadius: 20,
          borderWidth: 1,
          borderColor: colors.line,
          padding: 12,
        }}
      >
        <StopInput
          kind="pickup"
          value={pickupText}
          placeholder="Pickup location"
          active={active === 'pickup'}
          onFocus={() => setActive('pickup')}
          onChangeText={(text) => updateStop('pickup', text)}
          onClear={() => updateStop('pickup', '')}
        />
        {active === 'pickup' ? (
          <SuggestionPopup
            query={query}
            items={suggestions}
            searching={searchingPlaces || resolvingPlace}
            failed={searchFailed}
            onChoose={choose}
            onUseCurrent={useCurrentPickup}
            locating={locating}
          />
        ) : null}

        {/* Divider with the swap button between the two boxes */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 6 }}>
          <View style={{ flex: 1, height: 1, backgroundColor: colors.line, marginLeft: 34 }} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Swap pickup and drop"
            onPress={swap}
            hitSlop={6}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.white,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Ionicons name="swap-vertical" size={16} color={colors.green} />
          </Pressable>
        </View>

        <StopInput
          kind="drop"
          value={dropText}
          placeholder="Where to?"
          active={active === 'drop'}
          onFocus={() => setActive('drop')}
          onChangeText={(text) => updateStop('drop', text)}
          onClear={() => updateStop('drop', '')}
        />
        {active === 'drop' ? (
          <SuggestionPopup
            query={query}
            items={suggestions}
            searching={searchingPlaces || resolvingPlace}
            failed={searchFailed}
            onChoose={choose}
            locating={locating}
          />
        ) : null}
      </View>
      <Pressable
        accessibilityRole="button"
        disabled={locating}
        onPress={useCurrentPickup}
        style={{
          display: active ? 'none' : 'flex',
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 7,
          paddingVertical: 10,
          paddingHorizontal: 4,
          opacity: locating ? 0.55 : 1,
        }}
      >
        <Ionicons name="navigate" size={17} color={colors.green} />
        <AppText size={13} weight="bold" color={colors.green}>
          {locating ? 'Finding your location…' : 'Use my current location'}
        </AppText>
      </Pressable>
      {pickup?.id === 'current-location' ? (
        <AppText size={12} color={colors.muted} style={{ marginTop: -4, marginBottom: 4, marginLeft: 4 }}>
          GPS pickup: {pickup.name}, {pickup.area}
        </AppText>
      ) : null}

      {active && (pickup || drop) ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => setActive(null)}
          style={{ alignSelf: 'center', paddingVertical: 10, paddingHorizontal: 16 }}
        >
          <AppText size={13} weight="bold" color={colors.navy}>
            Show map
          </AppText>
        </Pressable>
      ) : null}
    </Page>
  );
}

function RideTypeCard({
  icon,
  title,
  price,
  detail,
  selected,
  onPress,
}: {
  icon: 'account-multiple' | 'rickshaw';
  title: string;
  price: string;
  detail: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={`${title}, ${price}. ${detail}`}
      onPress={onPress}
      style={({ pressed }) => ({
        flex: 1,
        borderRadius: 16,
        borderWidth: 2,
        borderColor: selected ? colors.green : colors.line,
        backgroundColor: selected ? colors.mint : colors.white,
        padding: 12,
        opacity: pressed ? 0.85 : 1,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <MaterialCommunityIcons name={icon} size={22} color={selected ? colors.greenDark : colors.inkSoft} />
        <Ionicons
          name={selected ? 'radio-button-on' : 'radio-button-off'}
          size={18}
          color={selected ? colors.green : colors.muted}
        />
      </View>
      <AppText weight="bold" style={{ marginTop: 6 }}>
        {title}
      </AppText>
      <AppText size={18} weight="extra">
        {price}
      </AppText>
      <AppText size={11} color={colors.muted} numberOfLines={2}>
        {detail}
      </AppText>
    </Pressable>
  );
}

function SeatPicker({ value, max, onChange }: { value: number; max: number; onChange: (seats: number) => void }) {
  const options = Array.from({ length: Math.max(1, max) }, (_, index) => index + 1);
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <AppText size={13} weight="semibold" color={colors.inkSoft}>
        Seats
      </AppText>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {options.map((count) => {
          const selected = count === value;
          return (
            <Pressable
              key={count}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${count} seat${count === 1 ? '' : 's'}`}
              onPress={() => onChange(count)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                borderRadius: 999,
                borderWidth: 1.5,
                borderColor: selected ? colors.green : colors.line,
                backgroundColor: selected ? colors.green : colors.white,
                paddingHorizontal: 14,
                paddingVertical: 6,
              }}
            >
              <Ionicons name="person" size={13} color={selected ? '#FFFFFF' : colors.inkSoft} />
              <AppText size={13} weight="bold" color={selected ? '#FFFFFF' : colors.inkSoft}>
                {count}
              </AppText>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const GOOGLE_MIN = 3; // the server only searches Google from 3 letters

// Dropdown shown right under the box being typed in.
function SuggestionPopup({
  query,
  items,
  searching,
  failed,
  onChoose,
  onUseCurrent,
  locating,
}: {
  query: string;
  items: { choice: Choice; recent: boolean }[];
  searching: boolean;
  failed: boolean;
  onChoose: (choice: Choice) => void;
  onUseCurrent?: () => void;
  locating: boolean;
}) {
  let hint = '';
  if (searching) hint = 'Searching places…';
  else if (failed) hint = 'Place search is not available right now. Check your internet and try again.';
  else if (query.length > 0 && query.length < GOOGLE_MIN) hint = 'Keep typing to search all places…';
  else if (query.length >= GOOGLE_MIN && items.length === 0) hint = 'No places found. Try another name or a nearby landmark.';
  else if (!query && items.length === 0) hint = 'Type a place, area or landmark.';

  return (
    <View
      style={{
        marginTop: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: colors.line,
        backgroundColor: colors.white,
        paddingHorizontal: 6,
        paddingVertical: 4,
        ...shadow,
      }}
    >
      {onUseCurrent ? (
        <Pressable
          accessibilityRole="button"
          onPress={onUseCurrent}
          disabled={locating}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 10,
            paddingHorizontal: 6,
            borderRadius: 12,
            backgroundColor: pressed ? colors.paper : 'transparent',
            opacity: locating ? 0.6 : 1,
          })}
        >
          <View style={[iconBox, { backgroundColor: colors.blueSoft }]}>
            <Ionicons name="navigate" size={16} color={colors.navy} />
          </View>
          <AppText weight="semibold" color={colors.navy}>
            {locating ? 'Finding your location…' : 'Use my current location'}
          </AppText>
        </Pressable>
      ) : null}

      {items.map(({ choice, recent }) => (
        <Pressable
          key={choice.id}
          accessibilityRole="button"
          accessibilityLabel={`${choice.name}, ${choice.area}`}
          onPress={() => onChoose(choice)}
          style={({ pressed }) => ({
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingVertical: 10,
            paddingHorizontal: 6,
            borderRadius: 12,
            backgroundColor: pressed ? colors.paper : 'transparent',
          })}
        >
          <View style={iconBox}>
            <Ionicons name={recent ? 'time-outline' : 'location-outline'} size={16} color={colors.green} />
          </View>
          <View style={{ flex: 1 }}>
            <AppText weight="semibold" numberOfLines={1}>
              {choice.name}
            </AppText>
            {choice.area ? (
              <AppText size={12} color={colors.muted} numberOfLines={1}>
                {choice.area}
              </AppText>
            ) : null}
          </View>
          <Ionicons name="arrow-up-outline" size={16} color={colors.muted} style={{ transform: [{ rotate: '45deg' }] }} />
        </Pressable>
      ))}

      {hint ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 10, paddingHorizontal: 8 }}>
          {searching ? <ActivityIndicator size="small" color={colors.green} /> : null}
          <AppText size={13} color={colors.muted} style={{ flex: 1 }}>
            {hint}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const iconBox = {
  width: 34,
  height: 34,
  borderRadius: 11,
  backgroundColor: colors.mint,
  alignItems: 'center',
  justifyContent: 'center',
} as const;

function StopInput({
  kind,
  value,
  placeholder,
  active,
  onChangeText,
  onFocus,
  onClear,
}: {
  kind: 'pickup' | 'drop';
  value: string;
  placeholder: string;
  active: boolean;
  onChangeText: (value: string) => void;
  onFocus: () => void;
  onClear: () => void;
}) {
  return (
    <View
      style={{
        height: 50,
        borderRadius: 12,
        backgroundColor: colors.paper,
        borderWidth: 1.5,
        borderColor: active ? colors.green : 'transparent',
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 12,
        gap: 10,
      }}
    >
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: kind === 'pickup' ? 5 : 2,
          backgroundColor: kind === 'pickup' ? colors.green : colors.gold,
        }}
      />
      <TextInput
        value={value}
        placeholder={placeholder}
        placeholderTextColor={colors.muted}
        onChangeText={onChangeText}
        onFocus={onFocus}
        selectionColor={colors.green}
        autoCorrect={false}
        returnKeyType="search"
        accessibilityLabel={placeholder}
        style={{
          flex: 1,
          height: '100%',
          fontFamily: font.semibold,
          fontSize: 15,
          color: colors.ink,
          ...(Platform.OS === 'web' ? { outlineWidth: 0 } : null),
        }}
      />
      {value && active ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Clear ${placeholder}`}
          onPress={onClear}
          hitSlop={8}
          style={{ paddingHorizontal: 12, height: '100%', justifyContent: 'center' }}
        >
          <Ionicons name="close-circle" size={18} color={colors.muted} />
        </Pressable>
      ) : (
        <View style={{ width: 12 }} />
      )}
    </View>
  );
}
