import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

const parsedPort = Number(process.env.PORT);
const port = Number.isInteger(parsedPort) && parsedPort > 0 ? parsedPort : 3000;

const supabaseUrl = process.env.SUPABASE_URL;
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY;
// Server-only key (Places API (New) + Routes API). Never sent to the app or written to logs.
const googleMapsServerKey = process.env.GOOGLE_MAPS_API_KEY?.trim() || undefined;
const googleTimeoutMs = 8000;

// Calls a Google Maps Platform endpoint with a timeout. On failure it logs only the HTTP status
// and Google's error status/message (key redacted), so misconfiguration is visible in Render logs.
async function callGoogle(api: string, url: string | URL, init: RequestInit): Promise<globalThis.Response | null> {
  try {
    const response = await fetch(url, { ...init, signal: AbortSignal.timeout(googleTimeoutMs) });
    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.clone().json()) as { error?: { status?: string; message?: string } };
        detail = [body.error?.status, body.error?.message].filter(Boolean).join(': ');
      } catch {
        // Non-JSON error body; the HTTP status is enough.
      }
      if (googleMapsServerKey) detail = detail.split(googleMapsServerKey).join('[redacted]');
      console.warn(`Google ${api} failed with HTTP ${response.status}${detail ? ` (${detail.slice(0, 300)})` : ''}`);
    }
    return response;
  } catch (error) {
    const reason = error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'network error';
    console.warn(`Google ${api} request ${reason}.`);
    return null;
  }
}

export const supabase: SupabaseClient | null =
  supabaseUrl && supabasePublishableKey
    ? createClient(supabaseUrl, supabasePublishableKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
    : null;

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Accept');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') {
    res.sendStatus(204);
    return;
  }
  next();
});
app.use(express.json());

type AuthedRequest = Request & { authUser?: User; accessToken?: string };

function userClient(token: string) {
  return createClient(supabaseUrl ?? '', supabasePublishableKey ?? '', {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function requireUser(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!supabase || !supabaseUrl || !supabasePublishableKey) {
    console.error('Supabase is not configured on the server.');
    res.status(503).json({ error: 'The service is temporarily unavailable. Try again shortly.' });
    return;
  }
  const header = req.header('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  req.authUser = data.user;
  req.accessToken = token;
  await probePromoColumns(token);
  next();
}

// "First ride free" needs rides.promo and rides.list_fare (backend/sql/first-ride-and-ratings.sql).
// Until that SQL is run, the server keeps working exactly as before: normal fares, no promo columns.
// Checked once with the first signed-in request, and again every 10 minutes while still missing.
let promoColumns: boolean | null = null;
let promoCheckedAt = 0;

async function probePromoColumns(token: string) {
  if (promoColumns === true) return;
  // Missing, or the check itself failed: do not repeat it on every request.
  if (promoCheckedAt && Date.now() - promoCheckedAt < (promoColumns === false ? 10 * 60_000 : 30_000)) return;
  promoCheckedAt = Date.now();
  try {
    const { error } = await userClient(token).from('rides').select('promo, list_fare').limit(1);
    if (!error) promoColumns = true;
    else if (isMissingColumn(error.code)) {
      if (promoColumns === null) console.warn('First ride free is off: run backend/sql/first-ride-and-ratings.sql in Supabase.');
      promoColumns = false;
    }
  } catch {
    // Network problem: try again on the next request.
  }
}

const FIRST_RIDE_PROMO = 'first_ride_free';

// A passenger's first booking is free until one of their rides is completed or still open.
// Cancelled bookings do not use up the offer.
async function firstRideFree(token: string, userId: string) {
  if (promoColumns !== true) return false;
  const { count, error } = await userClient(token)
    .from('rides')
    .select('id', { count: 'exact', head: true })
    .eq('passenger_id', userId)
    .neq('status', 'cancelled');
  return !error && count === 0;
}

function cleanText(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    // Safe boolean only — never expose the key. Places search + route polyline need this.
    mapsServerKey: Boolean(googleMapsServerKey),
  });
});

// Search bias when the app has no GPS fix yet: the service city from DEFAULT_SEARCH_LAT /
// DEFAULT_SEARCH_LNG if set, otherwise none (results still stay inside India).
const defaultCenter =
  process.env.DEFAULT_SEARCH_LAT?.trim() && process.env.DEFAULT_SEARCH_LNG?.trim()
    ? readLatLng(process.env.DEFAULT_SEARCH_LAT, process.env.DEFAULT_SEARCH_LNG)
    : null;

function readSession(value: unknown) {
  const session = cleanText(value);
  return /^[A-Za-z0-9_-]{8,64}$/.test(session) ? session : '';
}

function readLatLng(lat: unknown, lng: unknown) {
  const latitude = readNumber(lat);
  const longitude = readNumber(lng);
  if (latitude === null || longitude === null) return null;
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

// Autocomplete (New) is billed per request unless the session ends in a Place Details
// call with the same token, so the app sends one token per search session.
app.get('/maps/places', requireUser, async (req: AuthedRequest, res) => {
  if (!googleMapsServerKey) {
    res.status(503).json({ error: 'Google Places is not configured on the server.' });
    return;
  }
  const query = cleanText(req.query.query).slice(0, 100);
  if (query.length < 3) {
    res.json({ suggestions: [] });
    return;
  }
  const session = readSession(req.query.session);
  const center = readLatLng(req.query.lat, req.query.lng) ?? defaultCenter;
  try {
    const response = await callGoogle('Places autocomplete', 'https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleMapsServerKey,
      },
      body: JSON.stringify({
        input: query,
        languageCode: 'en',
        includedRegionCodes: ['in'],
        ...(center ? { locationBias: { circle: { center, radius: 30000 } } } : null),
        ...(session ? { sessionToken: session } : null),
      }),
    });
    if (!response?.ok) {
      res.status(502).json({ error: 'Google Places search is temporarily unavailable.' });
      return;
    }
    const payload = (await response.json()) as {
      suggestions?: {
        placePrediction?: {
          placeId?: string;
          structuredFormat?: { mainText?: { text?: string }; secondaryText?: { text?: string } };
        };
      }[];
    };
    const suggestions = (payload.suggestions ?? []).flatMap(({ placePrediction }) => {
      const placeId = cleanText(placePrediction?.placeId);
      const name = cleanText(placePrediction?.structuredFormat?.mainText?.text);
      const area = cleanText(placePrediction?.structuredFormat?.secondaryText?.text);
      if (!placeId || !name) return [];
      return [{ id: `google-${placeId}`, placeId, name, area }];
    });
    res.json({ suggestions: suggestions.slice(0, 6) });
  } catch {
    res.status(502).json({ error: 'Google Places search is temporarily unavailable.' });
  }
});

// Place Details with only Essentials fields (location, address). displayName would bill as Pro,
// so the app keeps the name it already got from the autocomplete suggestion.
app.get('/maps/places/:placeId', requireUser, async (req: AuthedRequest, res) => {
  if (!googleMapsServerKey) {
    res.status(503).json({ error: 'Google Places is not configured on the server.' });
    return;
  }
  const placeId = cleanText(req.params.placeId);
  if (!/^[A-Za-z0-9_-]{10,300}$/.test(placeId)) {
    res.status(400).json({ error: 'Choose a place from the list.' });
    return;
  }
  const session = readSession(req.query.session);
  const url = new URL(`https://places.googleapis.com/v1/places/${placeId}`);
  if (session) url.searchParams.set('sessionToken', session);
  try {
    const response = await callGoogle('Place Details', url, {
      headers: {
        'X-Goog-Api-Key': googleMapsServerKey,
        'X-Goog-FieldMask': 'id,location,shortFormattedAddress',
      },
    });
    if (!response?.ok) {
      res.status(502).json({ error: 'Could not load that place. Try another one.' });
      return;
    }
    const payload = (await response.json()) as {
      shortFormattedAddress?: string;
      location?: { latitude?: number; longitude?: number };
    };
    const point = readLatLng(payload.location?.latitude, payload.location?.longitude);
    if (!point) {
      res.status(502).json({ error: 'Could not load that place. Try another one.' });
      return;
    }
    res.json({
      place: {
        id: `google-${placeId}`,
        area: cleanText(payload.shortFormattedAddress),
        lat: point.latitude,
        lng: point.longitude,
      },
    });
  } catch {
    res.status(502).json({ error: 'Could not load that place. Try another one.' });
  }
});

// GPS point -> readable name ("Sector 18, Noida"). Uses Geocoding API first, then the nearest
// Place as a fallback (Places is already enabled for search). Cached per ~100 m cell for a day.
type ReverseLabel = { name: string; area: string };
const reverseCache = new Map<string, { label: ReverseLabel; expires: number }>();
const reverseTtlMs = 24 * 60 * 60_000;

type GeocodeComponent = { long_name?: string; types?: string[] };

// Names that are not useful to a rider: house numbers, "Unnamed Road", plus codes (7JWV+2F).
function isWeakPlaceName(text: string) {
  return (
    !text ||
    /^[\d\s,\-/#.]+[a-z]?$/i.test(text) ||
    /unnamed road/i.test(text) ||
    /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{0,3}\b/.test(text)
  );
}

function pickComponent(components: GeocodeComponent[], types: string[]) {
  for (const type of types) {
    const found = components.find((part) => part.types?.includes(type));
    const text = cleanText(found?.long_name);
    if (text && !isWeakPlaceName(text)) return text;
  }
  return '';
}

async function reverseWithGeocoding(
  center: { latitude: number; longitude: number },
): Promise<(ReverseLabel & { precise: boolean }) | null> {
  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('latlng', `${center.latitude},${center.longitude}`);
  url.searchParams.set('language', 'en');
  url.searchParams.set('key', googleMapsServerKey ?? '');
  const response = await callGoogle('Geocoding reverse', url, {});
  if (!response?.ok) return null;
  const payload = (await response.json()) as {
    status?: string;
    error_message?: string;
    results?: { address_components?: GeocodeComponent[]; formatted_address?: string }[];
  };
  if (payload.status !== 'OK' || !payload.results?.length) {
    console.warn(`Google Geocoding reverse returned ${payload.status ?? 'no status'}.`);
    return null;
  }
  // Google returns several results (exact address, street, neighbourhood, city...). The first one
  // is often only a plus code or "Unnamed Road", so look through all of them, best type first.
  const components = payload.results.flatMap((result) => result.address_components ?? []);
  const name = pickComponent(components, [
    'point_of_interest',
    'establishment',
    'premise',
    'neighborhood',
    'sublocality_level_3',
    'sublocality_level_2',
    'sublocality_level_1',
    'sublocality',
    'route',
    'locality',
  ]);
  const areaParts = [
    pickComponent(components, ['sublocality_level_1', 'sublocality']),
    pickComponent(components, ['locality', 'administrative_area_level_2']),
    pickComponent(components, ['administrative_area_level_1']),
  ].filter((part, index, all) => part && part !== name && all.indexOf(part) === index);
  const area = areaParts.join(', ') || cleanText(payload.results[0].formatted_address);
  if (!name) return null;
  // Only a city name? The caller then tries the nearby-place lookup for something more exact.
  const precise = name !== pickComponent(components, ['locality', 'administrative_area_level_2']);
  return { name, area, precise };
}

async function reverseWithPlaces(center: { latitude: number; longitude: number }): Promise<ReverseLabel | null> {
  const response = await callGoogle('Places reverse', 'https://places.googleapis.com/v1/places:searchNearby', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': googleMapsServerKey ?? '',
      'X-Goog-FieldMask': 'places.displayName,places.shortFormattedAddress',
    },
    body: JSON.stringify({
      maxResultCount: 1,
      rankPreference: 'DISTANCE',
      languageCode: 'en',
      regionCode: 'in',
      locationRestriction: { circle: { center, radius: 300 } },
    }),
  });
  if (!response?.ok) return null;
  const payload = (await response.json()) as {
    places?: { displayName?: { text?: string }; shortFormattedAddress?: string }[];
  };
  const place = payload.places?.[0];
  const name = cleanText(place?.displayName?.text);
  return name ? { name, area: cleanText(place?.shortFormattedAddress) } : null;
}

app.get('/maps/reverse', requireUser, async (req: AuthedRequest, res) => {
  if (!googleMapsServerKey) {
    res.status(503).json({ error: 'Google Maps is not configured on the server.' });
    return;
  }
  const center = readLatLng(req.query.lat, req.query.lng);
  if (!center) {
    res.status(400).json({ error: 'Your location is required.' });
    return;
  }
  const key = `${center.latitude.toFixed(3)},${center.longitude.toFixed(3)}`;
  const cached = reverseCache.get(key);
  if (cached && cached.expires > Date.now()) {
    res.json({ place: cached.label });
    return;
  }
  try {
    const geocoded = await reverseWithGeocoding(center);
    const nearby = geocoded?.precise ? null : await reverseWithPlaces(center);
    const label: ReverseLabel | null = nearby
      ? { name: nearby.name, area: nearby.area || geocoded?.area || '' }
      : geocoded
        ? { name: geocoded.name, area: geocoded.area }
        : null;
    if (!label) {
      res.status(502).json({ error: 'Could not find a name for your location.' });
      return;
    }
    reverseCache.set(key, { label, expires: Date.now() + reverseTtlMs });
    res.json({ place: label });
  } catch {
    res.status(502).json({ error: 'Could not find a name for your location.' });
  }
});

// Popular places near the passenger (station, bus stand, hospital, mall, college...), for the
// home screen. Results are cached per ~1 km grid cell for 6 hours to keep Places billing low.
type NearbyPlace = { id: string; name: string; area: string; lat: number; lng: number; kind: string };
const nearbyCache = new Map<string, { places: NearbyPlace[]; expires: number }>();
const nearbyTtlMs = 6 * 60 * 60_000;
const nearbyTypes = [
  'train_station',
  'bus_station',
  'hospital',
  'shopping_mall',
  'university',
  'tourist_attraction',
  'park',
  'supermarket',
];

app.get('/maps/nearby', requireUser, async (req: AuthedRequest, res) => {
  if (!googleMapsServerKey) {
    res.status(503).json({ error: 'Google Places is not configured on the server.' });
    return;
  }
  const center = readLatLng(req.query.lat, req.query.lng);
  if (!center) {
    res.status(400).json({ error: 'Your location is required.' });
    return;
  }
  const key = `${center.latitude.toFixed(2)},${center.longitude.toFixed(2)}`;
  const cached = nearbyCache.get(key);
  if (cached && cached.expires > Date.now()) {
    res.json({ places: cached.places });
    return;
  }
  try {
    const response = await callGoogle('Places nearby', 'https://places.googleapis.com/v1/places:searchNearby', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleMapsServerKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.location,places.primaryType,places.shortFormattedAddress',
      },
      body: JSON.stringify({
        includedTypes: nearbyTypes,
        maxResultCount: 12,
        rankPreference: 'POPULARITY',
        languageCode: 'en',
        regionCode: 'in',
        locationRestriction: { circle: { center, radius: 8000 } },
      }),
    });
    if (!response?.ok) {
      res.status(502).json({ error: 'Nearby places are temporarily unavailable.' });
      return;
    }
    const payload = (await response.json()) as {
      places?: {
        id?: string;
        displayName?: { text?: string };
        location?: { latitude?: number; longitude?: number };
        primaryType?: string;
        shortFormattedAddress?: string;
      }[];
    };
    const seen = new Set<string>();
    const places = (payload.places ?? []).flatMap((place) => {
      const id = cleanText(place.id);
      const name = cleanText(place.displayName?.text);
      const point = readLatLng(place.location?.latitude, place.location?.longitude);
      if (!id || !name || !point || seen.has(name.toLowerCase())) return [];
      seen.add(name.toLowerCase());
      return [
        {
          id: `google-${id}`,
          name,
          area: cleanText(place.shortFormattedAddress),
          lat: point.latitude,
          lng: point.longitude,
          kind: cleanText(place.primaryType),
        },
      ];
    });
    if (nearbyCache.size > 2000) nearbyCache.clear();
    nearbyCache.set(key, { places, expires: Date.now() + nearbyTtlMs });
    res.json({ places });
  } catch {
    res.status(502).json({ error: 'Nearby places are temporarily unavailable.' });
  }
});

type LatLng = { latitude: number; longitude: number };
type Quote = { distanceKm: number; minutes: number; fare: number; polyline: string; source: 'route' | 'estimate' };

// Slab fare (same all day). Keep in sync with fareForDistance in src/data.ts.
//   up to 3 km      -> ₹10
//   3 km to 5 km    -> ₹15
//   above 5 km      -> ₹15 + ₹5 for every started km after 5 (6 km = ₹20, 7 km = ₹25)
const fareSlabs = { shortKm: 3, shortFare: 10, midKm: 5, midFare: 15, extraPerKm: 5 };

function fareFor(distanceKm: number) {
  if (distanceKm <= fareSlabs.shortKm) return fareSlabs.shortFare;
  if (distanceKm <= fareSlabs.midKm) return fareSlabs.midFare;
  return fareSlabs.midFare + Math.ceil(distanceKm - fareSlabs.midKm - 1e-9) * fareSlabs.extraPerKm;
}

// Private and Sharing rides. Keep in sync with src/data.ts and backend/sql/ride-sharing.sql.
//   sharing -> fareFor(distance) per seat; 1 to 4 seats per booking; up to 4 seats per e-rickshaw.
//   private -> one passenger, the whole e-rickshaw: fareFor(distance) x 4; the driver takes
//              nobody else. Always seats = 1.
type RideType = 'private' | 'sharing';
const VEHICLE_SEATS = 4;
const MAX_SHARING_SEATS = 4;
const PRIVATE_FARE_MULTIPLIER = 4;

function readRideType(value: unknown): RideType {
  // Old app builds send no type: they show the per-seat fare, so book them as 1-seat sharing.
  return value === 'private' ? 'private' : 'sharing';
}

function readSeats(value: unknown, rideType: RideType) {
  if (rideType === 'private') return 1;
  const seats = Math.floor(Number(value));
  return Number.isFinite(seats) ? Math.min(MAX_SHARING_SEATS, Math.max(1, seats)) : 1;
}

function priceFor(distanceKm: number, rideType: RideType, seats: number) {
  const perSeat = fareFor(distanceKm);
  return rideType === 'private' ? perSeat * PRIVATE_FARE_MULTIPLIER : perSeat * seats;
}

function straightLineQuote(from: LatLng, to: LatLng): Quote {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLng = toRad(to.longitude - from.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLng / 2) ** 2;
  const raw = 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
  const distanceKm = Math.round(Math.max(raw, 0.8) * 10) / 10;
  const minutes = Math.max(6, Math.round(distanceKm * 4 + 3));
  return { distanceKm, minutes, fare: fareFor(distanceKm), polyline: '', source: 'estimate' };
}

// The quote shown on the booking screen and the fare saved on the ride come from the same
// cached route, so booking never pays for a second Routes call or changes the price.
const quoteCache = new Map<string, { quote: Quote; expires: number }>();
const quoteTtlMs = 15 * 60_000;

function metersBetween(from: LatLng, to: LatLng) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(to.latitude - from.latitude);
  const dLng = toRad(to.longitude - from.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(from.latitude)) * Math.cos(toRad(to.latitude)) * Math.sin(dLng / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// E-rickshaws are slower than the car estimate Google returns.
const rickshawSlowdown = 1.3;

type RoadRoute = { meters: number; seconds: number; polyline: string };

// One Google Routes call. TRAFFIC_UNAWARE with distance, duration and polyline keeps this on
// the Essentials SKU. Returns null when Google is not configured or fails.
async function roadRoute(from: LatLng, to: LatLng): Promise<RoadRoute | null> {
  if (!googleMapsServerKey) return null;
  try {
    const response = await callGoogle('Routes computeRoutes', 'https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': googleMapsServerKey,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline',
      },
      body: JSON.stringify({
        origin: { location: { latLng: from } },
        destination: { location: { latLng: to } },
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
        languageCode: 'en-IN',
        units: 'METRIC',
      }),
    });
    if (!response?.ok) return null;
    const payload = (await response.json()) as {
      routes?: { distanceMeters?: number; duration?: string; polyline?: { encodedPolyline?: string } }[];
    };
    const route = payload.routes?.[0];
    const meters = readNumber(route?.distanceMeters);
    const seconds = readNumber(cleanText(route?.duration).replace(/s$/, ''));
    if (meters === null || seconds === null) return null;
    return { meters, seconds, polyline: cleanText(route?.polyline?.encodedPolyline) };
  } catch {
    return null;
  }
}

async function quoteBetween(from: LatLng, to: LatLng): Promise<Quote> {
  const key = [from.latitude, from.longitude, to.latitude, to.longitude].map((value) => value.toFixed(5)).join(',');
  const cached = quoteCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.quote;

  let quote = straightLineQuote(from, to);
  const route = await roadRoute(from, to);
  if (route) {
    const distanceKm = Math.round(Math.max(route.meters / 1000, 0.8) * 10) / 10;
    quote = {
      distanceKm,
      minutes: Math.max(6, Math.round((route.seconds / 60) * rickshawSlowdown)),
      fare: fareFor(distanceKm),
      polyline: route.polyline,
      source: 'route',
    };
  }

  if (quoteCache.size > 5000) quoteCache.clear();
  quoteCache.set(key, { quote, expires: Date.now() + quoteTtlMs });
  return quote;
}

app.post('/maps/quote', requireUser, async (req: AuthedRequest, res) => {
  const from = readLatLng(req.body?.pickupLat, req.body?.pickupLng);
  const to = readLatLng(req.body?.dropLat, req.body?.dropLng);
  if (!from || !to) {
    res.status(400).json({ error: 'Pickup and drop are required.' });
    return;
  }
  const quote = await quoteBetween(from, to);
  const user = req.authUser;
  const free = Boolean(user && req.accessToken && !isDriver(user) && (await firstRideFree(req.accessToken, user.id)));
  // `fare` stays the 1-seat sharing price for old app builds; new builds read `fares`.
  res.json({
    quote: {
      ...quote,
      firstRideFree: free,
      fares: { sharing: priceFor(quote.distanceKm, 'sharing', 1), private: priceFor(quote.distanceKm, 'private', 1) },
      seats: { vehicle: VEHICLE_SEATS, maxSharing: MAX_SHARING_SEATS },
    },
  });
});

// Offers for the signed-in passenger (app welcome popup, home banner).
app.get('/promos/me', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token || isDriver(user)) {
    res.json({ firstRideFree: false });
    return;
  }
  res.json({ firstRideFree: await firstRideFree(token, user.id) });
});

app.get('/passengers/me', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const { data, error } = await userClient(token).from('passengers').select('id, name, phone, email').eq('id', user.id).maybeSingle();
  if (error) {
    res.status(503).json({ error: passengerSaveError(error.message, error.code) });
    return;
  }
  res.json({ passenger: data });
});

app.put('/passengers/me', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token || !user.email) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const name = cleanText(req.body?.name);
  const phone = cleanText(req.body?.phone);
  const email = cleanText(req.body?.email).toLowerCase();
  if (!name || !email) {
    res.status(400).json({ error: 'Name and email are required.' });
    return;
  }
  if (email !== user.email.toLowerCase()) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const row = {
    id: user.id,
    name,
    phone,
    email,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await userClient(token).from('passengers').upsert(row, { onConflict: 'id' }).select('id, name, phone, email').single();
  if (error || !data) {
    res.status(503).json({ error: passengerSaveError(error?.message ?? '', error?.code) });
    return;
  }
  res.json({ passenger: data });
});

app.get('/providers/me', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (!isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const { data, error } = await userClient(token)
    .from('providers')
    .select('id, name, phone, email, vehicle_number, vehicle_model, verification_status')
    .eq('id', user.id)
    .maybeSingle();
  if (error) {
    res.status(503).json({ error: tableSaveError('providers', error.message, error.code) });
    return;
  }
  res.json({ provider: data });
});

app.put('/providers/me', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token || !user.email) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (!isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const name = cleanText(req.body?.name);
  const phone = cleanText(req.body?.phone);
  const email = cleanText(req.body?.email).toLowerCase();
  const vehicleNumber = cleanText(req.body?.vehicleNumber).toUpperCase();
  const vehicleModel = cleanText(req.body?.vehicleModel) || 'E-Rickshaw';
  if (!name || !email || !vehicleNumber) {
    res.status(400).json({ error: 'Name, email, and vehicle number are required.' });
    return;
  }
  if (email !== user.email.toLowerCase()) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const row = {
    id: user.id,
    name,
    phone,
    email,
    vehicle_number: vehicleNumber,
    vehicle_model: vehicleModel,
    updated_at: new Date().toISOString(),
  };
  const { data, error } = await userClient(token)
    .from('providers')
    .upsert(row, { onConflict: 'id' })
    .select('id, name, phone, email, vehicle_number, vehicle_model, verification_status')
    .single();
  if (error || !data) {
    res.status(503).json({ error: tableSaveError('providers', error?.message ?? '', error?.code) });
    return;
  }
  res.json({ provider: data });
});

function isDriver(user: User) {
  return user.user_metadata?.role === 'driver';
}

function passengerSaveError(message: string, code?: string) {
  return tableSaveError('passengers', message, code);
}

function tableSaveError(table: 'passengers' | 'providers' | 'rides', message: string, code?: string) {
  const text = `${code ?? ''} ${message}`.toLowerCase();
  if (text.includes(table) || text.includes('pgrst205')) {
    // Setup detail goes to the server log; the app only sees a plain message.
    console.error(`The ${table} table is missing. Run backend/sql/${table}.sql in the Supabase SQL editor.`);
    return 'The service is temporarily unavailable. Try again shortly.';
  }
  if (table === 'providers') return 'Could not save the service provider.';
  if (table === 'rides') return 'Could not save the ride.';
  return 'Could not save the passenger.';
}

// Booking rate limit per passenger (in memory, per server instance): stops scripts and
// repeated taps from flooding drivers with ride alerts.
const BOOKING_WINDOW_MS = 10 * 60_000;
const BOOKINGS_PER_WINDOW = 5;
const recentBookings = new Map<string, number[]>();

function allowBooking(userId: string) {
  const now = Date.now();
  const recent = (recentBookings.get(userId) ?? []).filter((at) => now - at < BOOKING_WINDOW_MS);
  if (recent.length >= BOOKINGS_PER_WINDOW) {
    recentBookings.set(userId, recent);
    return false;
  }
  recent.push(now);
  if (recentBookings.size > 10_000) recentBookings.clear();
  recentBookings.set(userId, recent);
  return true;
}

app.post('/rides', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const pickup = readStop(req.body, 'pickup');
  const drop = readStop(req.body, 'drop');
  if (!pickup || !drop) {
    res.status(400).json({ error: 'Pickup and drop are required.' });
    return;
  }
  if (metersBetween({ latitude: pickup.lat, longitude: pickup.lng }, { latitude: drop.lat, longitude: drop.lng }) < 100) {
    res.status(400).json({ error: 'Pickup and drop are the same place. Choose a different drop.' });
    return;
  }
  if (!allowBooking(user.id)) {
    res.status(429).json({ error: 'Too many bookings in a short time. Please wait a few minutes and try again.' });
    return;
  }
  // One open ride per passenger, checked here and not only in the app (the website books too).
  await expireStaleRides(token, 'passenger_id', user.id);
  const { data: openRide, error: openError } = await userClient(token)
    .from('rides')
    .select('id')
    .eq('passenger_id', user.id)
    .in('status', OPEN_RIDE_STATUSES)
    .limit(1)
    .maybeSingle();
  if (openError) {
    res.status(503).json({ error: tableSaveError('rides', openError.message, openError.code) });
    return;
  }
  if (openRide) {
    res.status(409).json({ error: 'You already have a ride in progress. Finish or cancel it before booking another.', rideId: openRide.id });
    return;
  }
  // Never trust a fare sent by the app; price the trip here.
  const quote = await quoteBetween(
    { latitude: pickup.lat, longitude: pickup.lng },
    { latitude: drop.lat, longitude: drop.lng },
  );
  const rideType = readRideType(req.body?.rideType);
  const seats = readSeats(req.body?.seats, rideType);
  const listFare = priceFor(quote.distanceKm, rideType, seats);
  const free = await firstRideFree(token, user.id);
  const meta = user.user_metadata ?? {};
  const name = cleanText(meta.name) || 'Passenger';
  const phone = cleanText(meta.phone);
  const row = {
    passenger_id: user.id,
    passenger_name: name,
    passenger_phone: phone,
    pickup: pickup.name,
    pickup_area: pickup.area,
    pickup_lat: pickup.lat,
    pickup_lng: pickup.lng,
    dropoff: drop.name,
    drop_area: drop.area,
    drop_lat: drop.lat,
    drop_lng: drop.lng,
    fare: free ? 0 : listFare,
    ...(free ? { promo: FIRST_RIDE_PROMO, list_fare: listFare } : null),
    distance_km: quote.distanceKm,
    minutes: quote.minutes,
    ride_type: rideType,
    seats,
    status: 'requested',
    otp: String(Math.floor(1000 + Math.random() * 9000)),
  };
  const { data, error } = await userClient(token).from('rides').insert(row).select(rideCols() as typeof baseRideColumns).single();
  if (error || !data) {
    if (error && isMissingColumn(error.code)) {
      console.error('rides.ride_type / rides.seats are missing. Run backend/sql/ride-sharing.sql in the Supabase SQL editor.');
    }
    res.status(503).json({ error: tableSaveError('rides', error?.message ?? '', error?.code) });
    return;
  }
  res.status(201).json({ ride: toRide(data) });
});

// A ride that is still open 24 hours after booking (nobody accepted it, the driver accepted but
// never picked up, or the trip was never marked complete) is closed automatically, so it stops
// showing as the active ride on both the passenger and the service provider screens.
const RIDE_EXPIRY_MS = 24 * 60 * 60 * 1000;
const OPEN_RIDE_STATUSES = ['requested', 'accepted', 'arriving', 'ongoing'];
const DRIVER_OPEN_STATUSES = ['accepted', 'arriving', 'ongoing'];

type SeatUse = { rideType: RideType; seats: number };

// Why a driver with these open trips cannot take this ride, or null if they can.
function capacityProblem(ride: SeatUse, open: SeatUse[]) {
  if (open.length === 0) return null;
  if (open.some((trip) => trip.rideType === 'private')) {
    return 'You are on a private ride. Finish it before accepting another.';
  }
  if (ride.rideType === 'private') return 'A private ride needs an empty e-rickshaw. Finish your current trips first.';
  const used = open.reduce((sum, trip) => sum + trip.seats, 0);
  if (used + ride.seats > VEHICLE_SEATS) {
    const free = Math.max(0, VEHICLE_SEATS - used);
    return free === 0
      ? 'Your e-rickshaw is full. Drop a passenger before accepting more.'
      : `Only ${free} seat${free === 1 ? '' : 's'} free. This booking needs ${ride.seats}.`;
  }
  return null;
}

// Messages raised by the rides_driver_capacity trigger (backend/sql/ride-sharing.sql).
function capacityError(message: string) {
  if (message.includes('DRIVER_BUSY')) return 'Finish your current trip before accepting this ride.';
  if (message.includes('SHARING_FULL')) return 'Not enough free seats in your e-rickshaw for this booking.';
  return null;
}

function isMissingColumn(code?: string) {
  return code === '42703' || code === 'PGRST204';
}
const EXPIRED_RIDE_REASON = 'Closed automatically: the ride was not completed within 24 hours.';

function rideExpiryCutoff() {
  return new Date(Date.now() - RIDE_EXPIRY_MS).toISOString();
}

async function expireStaleRides(token: string, column: 'passenger_id' | 'driver_id', userId: string) {
  const now = new Date().toISOString();
  const close = (withReason: boolean) =>
    userClient(token)
      .from('rides')
      .update({
        status: 'cancelled',
        cancelled_at: now,
        updated_at: now,
        ...(withReason ? { cancel_reason: EXPIRED_RIDE_REASON, cancelled_by: 'system' } : null),
      })
      .eq(column, userId)
      .in('status', OPEN_RIDE_STATUSES)
      .lt('created_at', rideExpiryCutoff());
  try {
    let { error } = await close(true);
    if (error && (error.code === '42703' || error.code === 'PGRST204')) {
      ({ error } = await close(false));
    }
    if (error) console.warn(`Could not close stale rides: ${error.message}`);
  } catch (error) {
    console.warn('Could not close stale rides.', error);
  }
}

app.get('/rides/open', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (!isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const { data, error } = await userClient(token)
    .from('rides')
    .select(rideCols() as typeof baseRideColumns)
    .eq('status', 'requested')
    .gte('created_at', rideExpiryCutoff())
    .order('created_at', { ascending: true });
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  res.json({ rides: (data ?? []).map((row) => toRide(row, false)) });
});

app.get('/rides/mine', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  if (!user || !token) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const column = isDriver(user) ? 'driver_id' : 'passenger_id';
  await expireStaleRides(token, column, user.id);
  const { data, error } = await userClient(token)
    .from('rides')
    .select(rideCols() as typeof baseRideColumns)
    .eq(column, user.id)
    .order('created_at', { ascending: false })
    .limit(50);
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  res.json({ rides: (data ?? []).map((row) => toRide(row, !isDriver(user))) });
});

// Live tracking for the passenger: where the driver is, how far, and how long until pickup
// (or until drop once the ride has started). The app polls this every few seconds.
//
// Google Routes is called only when the driver has moved > 250 m or 90 s have passed since the
// last call for that ride; in between, the ETA is scaled by the remaining straight-line
// distance, so it keeps counting down smoothly without extra billing.
type EtaSnapshot = {
  target: 'pickup' | 'drop';
  from: LatLng;
  straightMeters: number;
  route: RoadRoute | null;
  at: number;
};
const etaCache = new Map<string, EtaSnapshot>();
const etaRefreshMs = 90_000;
const etaRefreshMeters = 250;
const arrivedMeters = 60;
// Straight-line fallback: roads are ~1.35x longer; an e-rickshaw averages ~15 km/h in town.
const fallbackRoadFactor = 1.35;
const fallbackMetersPerMinute = 250;

app.get('/rides/:id/driver-location', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    res.status(400).json({ error: 'Ride not found.' });
    return;
  }
  const client = userClient(token);
  const { data: ride, error: rideError } = await client
    .from('rides')
    .select('id, passenger_id, status, ride_type, pickup_lat, pickup_lng, drop_lat, drop_lng')
    .eq('id', id)
    .maybeSingle();
  if (rideError) {
    res.status(503).json({ error: tableSaveError('rides', rideError.message, rideError.code) });
    return;
  }
  if (!ride || ride.passenger_id !== user.id) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  const status = String(ride.status);
  if (!['accepted', 'arriving', 'ongoing'].includes(status)) {
    etaCache.delete(id);
    res.json({ tracking: null });
    return;
  }

  const [{ data: rows, error }, coRiders] = await Promise.all([
    client.rpc('ride_driver_location', { p_ride_id: id }),
    readRideType(ride.ride_type) === 'sharing' ? countCoRiders(client, id) : Promise.resolve(null),
  ]);
  if (error) {
    console.warn(`ride_driver_location failed: ${error.code ?? ''} ${error.message}`);
    res.status(503).json({ error: 'Live location is not available right now.' });
    return;
  }
  const fix = (Array.isArray(rows) ? rows[0] : null) as
    | { lat: number; lng: number; heading: number | null; updated_at: string }
    | null;
  if (!fix) {
    // Driver app closed / no GPS in the last 2 minutes.
    res.json({ tracking: { status, driver: null, coRiders } });
    return;
  }

  const target: 'pickup' | 'drop' = status === 'ongoing' ? 'drop' : 'pickup';
  const goal: LatLng =
    target === 'drop'
      ? { latitude: Number(ride.drop_lat), longitude: Number(ride.drop_lng) }
      : { latitude: Number(ride.pickup_lat), longitude: Number(ride.pickup_lng) };
  const here: LatLng = { latitude: fix.lat, longitude: fix.lng };
  const straightMeters = metersBetween(here, goal);

  let snapshot = etaCache.get(id);
  const stale =
    !snapshot ||
    snapshot.target !== target ||
    Date.now() - snapshot.at > etaRefreshMs ||
    metersBetween(snapshot.from, here) > etaRefreshMeters;
  if (stale && straightMeters > arrivedMeters) {
    snapshot = { target, from: here, straightMeters, route: await roadRoute(here, goal), at: Date.now() };
    if (etaCache.size > 2000) etaCache.clear();
    etaCache.set(id, snapshot);
  }

  let meters: number;
  let minutes: number;
  let polyline = '';
  if (straightMeters <= arrivedMeters) {
    meters = Math.round(straightMeters);
    minutes = 0;
  } else if (snapshot?.route && snapshot.target === target) {
    // Scale the last road route by how much closer the driver is now.
    const ratio = snapshot.straightMeters > 0 ? Math.min(1.2, straightMeters / snapshot.straightMeters) : 1;
    meters = Math.round(snapshot.route.meters * ratio);
    minutes = Math.max(1, Math.round(((snapshot.route.seconds * ratio) / 60) * rickshawSlowdown));
    polyline = snapshot.route.polyline;
  } else {
    meters = Math.round(straightMeters * fallbackRoadFactor);
    minutes = Math.max(1, Math.round(meters / fallbackMetersPerMinute));
  }

  res.json({
    tracking: {
      status,
      target,
      driver: { lat: fix.lat, lng: fix.lng, heading: fix.heading, updatedAt: fix.updated_at },
      meters,
      minutes,
      polyline,
      source: snapshot?.route ? 'route' : 'estimate',
      coRiders,
    },
  });
});

// Seats taken by other passengers in the same e-rickshaw (sharing rides only). Null if the
// ride_co_riders function from backend/sql/ride-sharing.sql is not installed yet.
async function countCoRiders(client: SupabaseClient, rideId: string): Promise<number | null> {
  try {
    const { data, error } = await client.rpc('ride_co_riders', { p_ride_id: rideId });
    if (error) return null;
    const count = Number(data);
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

// Passenger switches a booking between Sharing and Private while it still waits for a driver
// (e.g. no sharing e-rickshaw is coming, or they want to save money). The fare is re-priced here.
app.post('/rides/:id/ride-type', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    res.status(400).json({ error: 'Ride not found.' });
    return;
  }
  if (isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const rideType = readRideType(req.body?.rideType);
  const seats = readSeats(req.body?.seats, rideType);
  const client = userClient(token);
  const { data: current, error: readError } = await client
    .from('rides')
    .select((promoColumns === true ? 'id, distance_km, status, promo' : 'id, distance_km, status') as 'id, distance_km, status')
    .eq('id', id)
    .eq('passenger_id', user.id)
    .maybeSingle();
  if (readError) {
    res.status(503).json({ error: tableSaveError('rides', readError.message, readError.code) });
    return;
  }
  if (!current) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  if (current.status !== 'requested') {
    res.status(409).json({ error: 'A driver has already accepted this ride, so the ride type cannot change now.' });
    return;
  }
  const { data, error } = await client
    .from('rides')
    .update({
      ride_type: rideType,
      seats,
      // A free first ride stays free; only the amount MTUK pays the captain changes.
      ...((current as { promo?: string | null }).promo === FIRST_RIDE_PROMO
        ? { fare: 0, list_fare: priceFor(Number(current.distance_km), rideType, seats) }
        : { fare: priceFor(Number(current.distance_km), rideType, seats) }),
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .eq('passenger_id', user.id)
    .eq('status', 'requested')
    .is('driver_id', null)
    .select(rideCols() as typeof baseRideColumns)
    .maybeSingle();
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  if (!data) {
    res.status(409).json({ error: 'A driver has just accepted this ride, so the ride type cannot change now.' });
    return;
  }
  res.json({ ride: toRide(data, true) });
});

app.get('/rides/:id', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string') {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const { data, error } = await userClient(token)
    .from('rides')
    .select(rideCols() as typeof baseRideColumns)
    .eq('id', id)
    .maybeSingle();
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  if (!data) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  // RLS lets every signed-in user read rides that are still 'requested' (so drivers can see
  // open requests). Only the passenger, the assigned driver, or a driver looking at an open
  // request may read a ride here, and only the passenger ever gets the OTP.
  const isOwner = data.passenger_id === user.id;
  const isAssignedDriver = Boolean(data.driver_id) && data.driver_id === user.id;
  const isOpenRequestForDriver = isDriver(user) && data.status === 'requested';
  if (!isOwner && !isAssignedDriver && !isOpenRequestForDriver) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  res.json({ ride: toRide(data, isOwner) });
});

app.post('/rides/:id/accept', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string') {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (!isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const { data: provider } = await userClient(token)
    .from('providers')
    .select('name, phone, vehicle_number, vehicle_model, verification_status')
    .eq('id', user.id)
    .maybeSingle();
  if (!provider || provider.verification_status !== 'approved') {
    res.status(403).json({
      error: 'Your documents are still under review. You can pick up rides after MTUK verifies your partner account.',
    });
    return;
  }
  const metadata = user.user_metadata ?? {};
  const driverName = cleanText(provider?.name) || cleanText(metadata.name) || 'Service provider';
  const driverPhone = cleanText(provider?.phone) || cleanText(metadata.phone);
  const vehicleNumber = cleanText(provider?.vehicle_number) || cleanText(metadata.vehicle_number);
  const vehicleModel = cleanText(provider?.vehicle_model) || cleanText(metadata.vehicle_model) || 'E-Rickshaw';
  if (!vehicleNumber) {
    res.status(400).json({ error: 'Add your vehicle number before accepting rides.' });
    return;
  }
  // Friendly check first; the rides_driver_capacity trigger enforces the same rules atomically.
  const client = userClient(token);
  const [{ data: target }, { data: openTrips, error: openError }] = await Promise.all([
    client.from('rides').select('id, ride_type, seats').eq('id', id).maybeSingle(),
    client
      .from('rides')
      .select('id, ride_type, seats')
      .eq('driver_id', user.id)
      .in('status', DRIVER_OPEN_STATUSES)
      .gte('created_at', rideExpiryCutoff()),
  ]);
  if (openError) {
    res.status(503).json({ error: tableSaveError('rides', openError.message, openError.code) });
    return;
  }
  if (target) {
    const busy = capacityProblem(
      { rideType: readRideType(target.ride_type), seats: Number(target.seats) || 1 },
      (openTrips ?? [])
        .filter((trip) => trip.id !== id)
        .map((trip) => ({ rideType: readRideType(trip.ride_type), seats: Number(trip.seats) || 1 })),
    );
    if (busy) {
      res.status(409).json({ error: busy });
      return;
    }
  }
  const now = new Date().toISOString();
  const { data, error } = await client
    .from('rides')
    .update({
      driver_id: user.id,
      driver_name: driverName,
      driver_phone: driverPhone,
      vehicle_number: vehicleNumber,
      vehicle_model: vehicleModel,
      status: 'accepted',
      accepted_at: now,
      updated_at: now,
    })
    .eq('id', id)
    .eq('status', 'requested')
    .gte('created_at', rideExpiryCutoff())
    .is('driver_id', null)
    .select(rideCols() as typeof baseRideColumns)
    .maybeSingle();
  if (error) {
    const capacity = capacityError(error.message);
    if (capacity) {
      res.status(409).json({ error: capacity });
      return;
    }
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  if (!data) {
    res.status(409).json({ error: 'This request is no longer available.' });
    return;
  }
  res.json({ ride: toRide(data, false) });
});

app.patch('/rides/:id/status', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string') {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (!isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const { data: current, error: readError } = await userClient(token)
    .from('rides')
    .select('id, status, otp')
    .eq('id', id)
    .eq('driver_id', user.id)
    .maybeSingle();
  if (readError) {
    res.status(503).json({ error: tableSaveError('rides', readError.message, readError.code) });
    return;
  }
  if (!current) {
    res.status(404).json({ error: 'Ride not found.' });
    return;
  }
  const transitions: Record<string, string> = {
    accepted: 'arriving',
    arriving: 'ongoing',
    ongoing: 'completed',
  };
  const nextStatus = transitions[current.status];
  if (!nextStatus) {
    res.status(409).json({ error: 'This ride cannot be updated.' });
    return;
  }
  if (nextStatus === 'ongoing' && cleanText(req.body?.otp) !== current.otp) {
    res.status(400).json({ error: 'The trip OTP is incorrect.' });
    return;
  }
  const now = new Date().toISOString();
  const timestampColumn =
    nextStatus === 'arriving' ? 'arrived_at' : nextStatus === 'ongoing' ? 'started_at' : 'completed_at';
  const { data, error } = await userClient(token)
    .from('rides')
    .update({ status: nextStatus, [timestampColumn]: now, updated_at: now })
    .eq('id', id)
    .eq('driver_id', user.id)
    .eq('status', current.status)
    .select(rideCols() as typeof baseRideColumns)
    .maybeSingle();
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  if (!data) {
    res.status(409).json({ error: 'The ride changed. Refresh and try again.' });
    return;
  }
  res.json({ ride: toRide(data, false) });
});

app.post('/rides/:id/cancel', requireUser, async (req: AuthedRequest, res) => {
  const user = req.authUser;
  const token = req.accessToken;
  const id = req.params.id;
  if (!user || !token || typeof id !== 'string') {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  if (isDriver(user)) {
    res.status(403).json({ error: 'You are not authorized.' });
    return;
  }
  const now = new Date().toISOString();
  // Why the passenger cancelled (chosen option and/or typed text). Optional for older app builds.
  const reason = cleanText(req.body?.reason).replace(/\s+/g, ' ').slice(0, 300);
  const cancel = (withReason: boolean) =>
    userClient(token)
      .from('rides')
      .update({
        status: 'cancelled',
        cancelled_at: now,
        updated_at: now,
        ...(withReason ? { cancel_reason: reason || null, cancelled_by: 'passenger' } : null),
      })
      .eq('id', id)
      .eq('passenger_id', user.id)
      .in('status', ['requested', 'accepted'])
      .select(rideCols() as typeof baseRideColumns)
      .maybeSingle();
  let { data, error } = await cancel(true);
  if (error && (error.code === '42703' || error.code === 'PGRST204')) {
    // cancel_reason / cancelled_by columns not added yet: still cancel, without the reason.
    console.error('rides.cancel_reason is missing. Run backend/sql/rides.sql in the Supabase SQL editor.');
    ({ data, error } = await cancel(false));
  }
  if (error) {
    res.status(503).json({ error: tableSaveError('rides', error.message, error.code) });
    return;
  }
  if (!data) {
    res.status(409).json({ error: 'This ride can no longer be cancelled.' });
    return;
  }
  res.json({ ride: toRide(data, true) });
});

const baseRideColumns =
  'id, passenger_id, passenger_name, passenger_phone, driver_id, driver_name, driver_phone, vehicle_number, vehicle_model, pickup, pickup_area, pickup_lat, pickup_lng, dropoff, drop_area, drop_lat, drop_lng, fare, distance_km, minutes, ride_type, seats, status, otp, created_at, accepted_at, arrived_at, started_at, completed_at, cancelled_at, updated_at';
// Typed as the base list for supabase-js; at runtime it may also carry promo, list_fare.
function rideCols(): string {
  return promoColumns === true ? `${baseRideColumns}, promo, list_fare` : baseRideColumns;
}

function readNumber(value: unknown) {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function readStop(body: unknown, key: 'pickup' | 'drop') {
  if (!body || typeof body !== 'object') return null;
  const record = body as Record<string, unknown>;
  const name = cleanText(record[key]);
  const area = cleanText(record[`${key}Area`]);
  const point = readLatLng(record[`${key}Lat`], record[`${key}Lng`]);
  if (!name || !point) return null;
  return { name: name.slice(0, 120), area: area.slice(0, 200), lat: point.latitude, lng: point.longitude };
}

function toRide(row: Record<string, unknown>, includeOtp = true) {
  return {
    id: row.id,
    passengerId: row.passenger_id,
    passengerName: row.passenger_name,
    passengerPhone: row.passenger_phone,
    driverId: row.driver_id,
    driverName: row.driver_name,
    driverPhone: row.driver_phone,
    vehicleNumber: row.vehicle_number,
    vehicleModel: row.vehicle_model,
    pickup: row.pickup,
    pickupArea: row.pickup_area,
    pickupLat: row.pickup_lat,
    pickupLng: row.pickup_lng,
    drop: row.dropoff,
    dropArea: row.drop_area,
    dropLat: row.drop_lat,
    dropLng: row.drop_lng,
    fare: row.fare,
    // First ride free: fare is 0, listFare is the normal price MTUK pays the captain.
    promo: typeof row.promo === 'string' && row.promo ? row.promo : undefined,
    listFare: typeof row.list_fare === 'number' ? row.list_fare : undefined,
    distanceKm: Number(row.distance_km),
    minutes: row.minutes,
    rideType: readRideType(row.ride_type),
    seats: Number(row.seats) || 1,
    status: row.status,
    otp: includeOtp ? row.otp : '',
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    arrivedAt: row.arrived_at,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    cancelledAt: row.cancelled_at,
    updatedAt: row.updated_at,
  };
}

app.listen(port, '0.0.0.0', () => {
  const missing = [
    supabaseUrl ? null : 'SUPABASE_URL',
    supabasePublishableKey ? null : 'SUPABASE_PUBLISHABLE_KEY',
  ].filter((name) => name !== null);

  console.log(`API listening on 0.0.0.0:${port}`);
  if (missing.length > 0) {
    console.warn(`Supabase is not configured. Missing: ${missing.join(', ')}`);
  } else {
    console.log('Supabase URL and publishable key are set. Profiles use public.passengers and public.providers.');
  }
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    console.log('SUPABASE_SERVICE_ROLE_KEY is present on the server only.');
  }
  console.log(
    googleMapsServerKey
      ? 'GOOGLE_MAPS_API_KEY is set (Places + Routes).'
      : 'Google Maps is not configured. Missing: GOOGLE_MAPS_API_KEY (quotes fall back to straight-line estimates).',
  );
});
