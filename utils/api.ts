import { supabase } from './supabase';
import type { Place, RideType } from '../src/types';

const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '') ?? '';

export type ApiFailure = {
  ok: false;
  error: string;
  status?: number;
};

export type ApiSuccess<T> = {
  ok: true;
  status: number;
  data: T;
};

export type ApiResult<T> = ApiSuccess<T> | ApiFailure;

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  auth?: boolean;
};

// Render's free plan can take ~50 s to wake up, so allow a generous wait before giving up.
const REQUEST_TIMEOUT_MS = 60_000;
export const NO_INTERNET_MESSAGE = 'No internet connection. Check your mobile data or Wi-Fi and try again.';
export const SLOW_SERVER_MESSAGE = 'The server is taking too long to respond. Check your internet and try again.';

const RESUME_RETRY_MS = 1_500;

function wait(milliseconds: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, milliseconds));
}

async function accessToken() {
  try {
    const { data, error } = await supabase.auth.getSession();
    return error ? null : (data.session?.access_token ?? null);
  } catch {
    return null;
  }
}

export function getApiBaseUrl() {
  return apiUrl;
}

export async function apiRequest<T>(path: string, options: RequestOptions = {}): Promise<ApiResult<T>> {
  if (!apiUrl) {
    return { ok: false, error: 'EXPO_PUBLIC_API_URL is not set.' };
  }

  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  if (options.auth) {
    let token = await accessToken();
    if (!token) {
      // Just back from the background: the expired token's refresh can fail while the phone's
      // network is still waking up. Give it one more chance before asking to sign in.
      await wait(RESUME_RETRY_MS);
      token = await accessToken();
    }
    if (!token) {
      return { ok: false, status: 401, error: 'Sign in required.' };
    }
    headers.Authorization = `Bearer ${token}`;
  }

  const route = path.startsWith('/') ? path : `/${path}`;
  const method = options.method ?? 'GET';
  let response: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const send = () =>
    fetch(`${apiUrl}${route}`, {
      method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal,
    });
  try {
    try {
      response = await send();
    } catch (error) {
      // Reads are safe to repeat: retry once if the network was not ready yet (common right after
      // the app comes back). Writes are never repeated, so a booking cannot be made twice.
      if (method !== 'GET' || controller.signal.aborted) throw error;
      await wait(RESUME_RETRY_MS);
      response = await send();
    }
  } catch (error) {
    clearTimeout(timer);
    const timedOut = error instanceof Error && error.name === 'AbortError';
    return { ok: false, error: timedOut ? SLOW_SERVER_MESSAGE : NO_INTERNET_MESSAGE };
  }

  let payload: unknown = null;
  let text = '';
  try {
    text = await response.text();
  } catch {
    clearTimeout(timer);
    return { ok: false, status: response.status, error: NO_INTERNET_MESSAGE };
  }
  clearTimeout(timer);
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const fallback = response.status === 401
      ? 'Your session has expired. Please sign in again.'
      : response.status === 403
        ? 'You are not allowed to do this.'
        : response.status === 429
          ? 'Too many requests. Please wait a moment and try again.'
          : response.status >= 500
            ? 'The server is busy right now. Please try again in a moment.'
            : 'Something went wrong. Please try again.';
    // Render/proxy error pages are HTML, not JSON: never show their raw text.
    if (payload === null) return { ok: false, status: response.status, error: fallback };
    return { ok: false, status: response.status, error: messageFromPayload(payload, fallback) };
  }

  return { ok: true, status: response.status, data: payload as T };
}

export function checkApiHealth() {
  return apiRequest<{ status: string }>('/health');
}

export type PlaceSuggestion = {
  id: string;
  placeId: string;
  name: string;
  area: string;
};

export type RouteQuote = {
  distanceKm: number;
  minutes: number;
  fare: number;
  // The signed-in passenger's next booking is free (first ride).
  firstRideFree?: boolean;
  polyline: string;
  source: 'route' | 'estimate';
  // Sent by servers with Private/Sharing; older servers send only `fare` (1-seat sharing).
  fares?: { sharing: number; private: number };
  seats?: { vehicle: number; maxSharing: number };
};

// One token per search session: Google bills the typed autocomplete requests as a single
// free session when it ends with getPlaceDetails using the same token.
export function newPlacesSession() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (char) => {
    const random = Math.floor(Math.random() * 16);
    return (char === 'x' ? random : (random & 0x3) | 0x8).toString(16);
  });
}

export function searchRealPlaces(query: string, session: string, near?: { lat: number; lng: number }) {
  const params = new URLSearchParams({ query, session });
  if (near) {
    params.set('lat', String(near.lat));
    params.set('lng', String(near.lng));
  }
  return apiRequest<{ suggestions: PlaceSuggestion[] }>(`/maps/places?${params.toString()}`, { auth: true });
}

export async function getPlaceDetails(suggestion: PlaceSuggestion, session: string): Promise<ApiResult<Place>> {
  const result = await apiRequest<{ place: { id: string; area: string; lat: number; lng: number } }>(
    `/maps/places/${encodeURIComponent(suggestion.placeId)}?session=${encodeURIComponent(session)}`,
    { auth: true },
  );
  if (!result.ok) return result;
  const { place } = result.data;
  return {
    ok: true,
    status: result.status,
    data: { id: place.id, name: suggestion.name, area: suggestion.area || place.area, lat: place.lat, lng: place.lng },
  };
}

// GPS point -> readable name (e.g. "Sector 18" / "Noida, Uttar Pradesh") from the server.
export function reverseGeocode(near: { lat: number; lng: number }) {
  const params = new URLSearchParams({ lat: near.lat.toFixed(5), lng: near.lng.toFixed(5) });
  return apiRequest<{ place: { name: string; area: string } }>(`/maps/reverse?${params.toString()}`, { auth: true });
}

export type NearbyPlace = Place & { kind: string };

// Popular places around the passenger's GPS position (server caches them per ~1 km area).
export function getNearbyPlaces(near: { lat: number; lng: number }) {
  const params = new URLSearchParams({ lat: near.lat.toFixed(5), lng: near.lng.toFixed(5) });
  return apiRequest<{ places: NearbyPlace[] }>(`/maps/nearby?${params.toString()}`, { auth: true });
}

// Older servers do not have this route: treat as "no offer".
export function getMyPromos() {
  return apiRequest<{ firstRideFree: boolean }>('/promos/me', { auth: true });
}

export function getRouteQuote(pickup: Place, drop: Place) {
  return apiRequest<{ quote: RouteQuote }>('/maps/quote', {
    method: 'POST',
    auth: true,
    body: { pickupLat: pickup.lat, pickupLng: pickup.lng, dropLat: drop.lat, dropLng: drop.lng },
  });
}

export type PassengerProfile = {
  id: string;
  name: string;
  phone: string;
  email: string;
};

export function savePassenger(passenger: { name: string; phone: string; email: string }) {
  return apiRequest<{ passenger: PassengerProfile }>('/passengers/me', {
    method: 'PUT',
    auth: true,
    body: {
      name: passenger.name,
      phone: passenger.phone,
      email: passenger.email,
    },
  });
}

export type ProviderProfile = {
  id: string;
  name: string;
  phone: string;
  email: string;
  vehicle_number: string;
  vehicle_model: string;
  verification_status?: string;
};

export function getProvider() {
  return apiRequest<{ provider: ProviderProfile | null }>('/providers/me', { auth: true });
}

export type BookedRide = {
  id: string;
  passengerId?: string;
  passengerName: string;
  passengerPhone: string;
  driverId?: string;
  driverName?: string;
  driverPhone?: string;
  vehicleNumber?: string;
  vehicleModel?: string;
  pickup: string;
  pickupArea: string;
  pickupLat: number;
  pickupLng: number;
  drop: string;
  dropArea: string;
  dropLat: number;
  dropLng: number;
  fare: number;
  promo?: string;
  listFare?: number;
  distanceKm: number;
  minutes: number;
  rideType?: RideType;
  seats?: number;
  status: string;
  otp: string;
  createdAt: string;
  acceptedAt?: string;
  arrivedAt?: string;
  startedAt?: string;
  completedAt?: string;
  cancelledAt?: string;
  updatedAt?: string;
};

export function createRide(input: {
  pickup: string;
  pickupArea: string;
  pickupLat: number;
  pickupLng: number;
  drop: string;
  dropArea: string;
  dropLat: number;
  dropLng: number;
  rideType: RideType;
  seats: number;
}) {
  // The server prices the ride from the route; the app never sends a fare.
  return apiRequest<{ ride: BookedRide }>('/rides', {
    method: 'POST',
    auth: true,
    body: input,
  });
}

export function listOpenRides() {
  return apiRequest<{ rides: BookedRide[] }>('/rides/open', { auth: true });
}

export function listMyRides() {
  return apiRequest<{ rides: BookedRide[] }>('/rides/mine', { auth: true });
}

export function getRide(id: string) {
  return apiRequest<{ ride: BookedRide }>(`/rides/${id}`, { auth: true });
}

export type DriverTracking = {
  status: string;
  target?: 'pickup' | 'drop';
  // null when the driver's phone has not sent GPS in the last 2 minutes.
  driver: { lat: number; lng: number; heading: number | null; updatedAt: string } | null;
  meters?: number;
  minutes?: number;
  polyline?: string;
  source?: 'route' | 'estimate';
  // Sharing rides: seats taken by other passengers in the same e-rickshaw (null if unknown).
  coRiders?: number | null;
};

// Passenger only: live driver position + distance/ETA to pickup (or to drop once riding).
export function getDriverTracking(id: string) {
  return apiRequest<{ tracking: DriverTracking | null }>(`/rides/${encodeURIComponent(id)}/driver-location`, {
    auth: true,
  });
}

export function acceptOpenRide(id: string) {
  return apiRequest<{ ride: BookedRide }>(`/rides/${id}/accept`, { method: 'POST', auth: true });
}

export function advanceServerRide(id: string, otp?: string) {
  return apiRequest<{ ride: BookedRide }>(`/rides/${id}/status`, {
    method: 'PATCH',
    auth: true,
    body: otp ? { otp } : {},
  });
}

// Passenger only, while the ride still waits for a driver: Sharing <-> Private (server re-prices it).
export function changeServerRideType(id: string, rideType: RideType, seats: number) {
  return apiRequest<{ ride: BookedRide }>(`/rides/${encodeURIComponent(id)}/ride-type`, {
    method: 'POST',
    auth: true,
    body: { rideType, seats },
  });
}

export function cancelServerRide(id: string, reason = '') {
  return apiRequest<{ ride: BookedRide }>(`/rides/${id}/cancel`, {
    method: 'POST',
    auth: true,
    body: { reason },
  });
}

export function saveProvider(provider: {
  name: string;
  phone: string;
  email: string;
  vehicleNumber: string;
  vehicleModel?: string;
}) {
  return apiRequest<{ provider: ProviderProfile }>('/providers/me', {
    method: 'PUT',
    auth: true,
    body: {
      name: provider.name,
      phone: provider.phone,
      email: provider.email,
      vehicleNumber: provider.vehicleNumber,
      vehicleModel: provider.vehicleModel ?? 'E-Rickshaw',
    },
  });
}

function messageFromPayload(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== 'object' || !('error' in payload)) return fallback;
  const error = (payload as { error?: unknown }).error;
  return typeof error === 'string' && error.trim() ? error : fallback;
}
