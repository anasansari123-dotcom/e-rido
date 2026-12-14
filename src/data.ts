import { dateLocale, tr } from './i18n';
import { colors } from './theme';
import type { Place, Ride, RideStatus, RideType } from './types';

export const rideSteps: { status: RideStatus; title: string; body: string }[] = [
  { status: 'requested', title: 'Request sent', body: 'Looking for a nearby e-rickshaw.' },
  { status: 'accepted', title: 'Driver on the way', body: 'They are heading to your pickup.' },
  { status: 'arriving', title: 'Driver has arrived', body: 'Meet them and share the OTP.' },
  { status: 'ongoing', title: 'Ride started', body: 'The fare stays the same until you drop.' },
];

export const statusMeta: Record<RideStatus, { label: string; bg: string; fg: string }> = {
  requested: { label: 'Finding driver', bg: colors.goldSoft, fg: colors.goldDark },
  accepted: { label: 'On the way', bg: colors.mint, fg: colors.greenDark },
  arriving: { label: 'Arrived', bg: colors.mint, fg: colors.greenDark },
  ongoing: { label: 'On ride', bg: colors.mint, fg: colors.greenDark },
  completed: { label: 'Completed', bg: '#EEF2EF', fg: colors.inkSoft },
  cancelled: { label: 'Cancelled', bg: colors.dangerSoft, fg: colors.danger },
};

const PASSENGER_OPEN = new Set<RideStatus>(['requested', 'accepted', 'arriving', 'ongoing']);
const DRIVER_OPEN = new Set<RideStatus>(['accepted', 'arriving', 'ongoing']);

export function isPassengerOpen(status: RideStatus) {
  return PASSENGER_OPEN.has(status);
}

export function isDriverOpen(status: RideStatus) {
  return DRIVER_OPEN.has(status);
}

// A ride that never finished (accepted but never picked up, never accepted, or never marked
// complete) stops counting as active 24 hours after it was booked. The server closes it too;
// this keeps the app clean on cached data and before the server catches up.
export const RIDE_EXPIRY_MS = 24 * 60 * 60 * 1000;

export function isRideExpired(ride: { status: RideStatus; createdAt: string }, now = Date.now()) {
  if (!PASSENGER_OPEN.has(ride.status)) return false;
  const created = new Date(ride.createdAt).getTime();
  return Number.isFinite(created) && now - created >= RIDE_EXPIRY_MS;
}

export function expireStaleRides<T extends { status: RideStatus; createdAt: string; cancelledAt?: string }>(
  rides: T[],
  now = Date.now(),
): T[] {
  let changed = false;
  const next = rides.map((ride) => {
    if (!isRideExpired(ride, now)) return ride;
    changed = true;
    return { ...ride, status: 'cancelled' as RideStatus, cancelledAt: ride.cancelledAt ?? new Date(now).toISOString() };
  });
  return changed ? next : rides;
}

export function normalizePhone(input: string) {
  let digits = input.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits;
}

export function formatPhone(phone: string) {
  const digits = normalizePhone(phone);
  if (digits.length !== 10) return phone;
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

export function inr(value: number) {
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

// First ride free (set by the server on a passenger's first booking).
export const FIRST_RIDE_PROMO = 'first_ride_free';

export function isFreeRide(ride: Pick<Ride, 'promo'>) {
  return ride.promo === FIRST_RIDE_PROMO;
}

// What the passenger pays: "FREE" or "₹15".
export function fareLabel(ride: Pick<Ride, 'promo' | 'fare'>) {
  return isFreeRide(ride) ? tr('FREE') : inr(ride.fare);
}

// What the captain earns: "FREE · MTUK pays ₹15" or "₹15".
export function captainFareLabel(ride: Pick<Ride, 'promo' | 'fare' | 'listFare'>) {
  return isFreeRide(ride) ? tr('FREE · MTUK pays {a}', { a: inr(ride.listFare ?? 0) }) : inr(ride.fare);
}

// Money the captain gets for a ride: cash from the passenger, or MTUK's payment for a free ride.
export function captainEarning(ride: Pick<Ride, 'promo' | 'fare' | 'listFare'>) {
  return isFreeRide(ride) ? Number(ride.listFare) || 0 : Number(ride.fare) || 0;
}

export function greeting(date = new Date()) {
  const hour = date.getHours();
  if (hour < 12) return tr('Good morning');
  if (hour < 17) return tr('Good afternoon');
  return tr('Good evening');
}

export function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || name;
}

export function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

export function firstParam(value?: string | string[]) {
  return Array.isArray(value) ? value[0] : value;
}

export function formatWhen(iso: string) {
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  if (diff >= 0 && diff < 60_000) return tr('Just now');
  if (diff >= 0 && diff < 3_600_000) return tr('{n} min ago', { n: Math.floor(diff / 60_000) });

  const time = date.toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return tr('Today, {time}', { time });
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return tr('Yesterday, {time}', { time });
  return `${date.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })}, ${time}`;
}

// Straight-line distance in km between two coordinates.
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function quoteBetween(pickup: Place, drop: Place) {
  const raw = kmBetween(pickup, drop);
  const distanceKm = Math.round(Math.max(raw, 0.8) * 10) / 10;
  const minutes = Math.max(6, Math.round(distanceKm * 4 + 3));
  return { distanceKm, minutes, fare: fareForDistance(distanceKm) };
}

// Slab fare, same as the backend (backend/src/index.ts fareFor):
//   up to 3 km -> ₹10, 3–5 km -> ₹15, above 5 km -> ₹15 + ₹5 for every started km after 5.
export const fareSlabs = { shortKm: 3, shortFare: 10, midKm: 5, midFare: 15, extraPerKm: 5 };

export function fareForDistance(distanceKm: number) {
  if (distanceKm <= fareSlabs.shortKm) return fareSlabs.shortFare;
  if (distanceKm <= fareSlabs.midKm) return fareSlabs.midFare;
  return fareSlabs.midFare + Math.ceil(distanceKm - fareSlabs.midKm - 1e-9) * fareSlabs.extraPerKm;
}

// Private and Sharing rides. Same rules as the backend (fareFor / priceFor / capacityProblem in
// backend/src/index.ts) and the rides_driver_capacity trigger in backend/sql/ride-sharing.sql.
export const VEHICLE_SEATS = 4;
// Sharing: 1-4 seats per booking. Private: always one passenger (the whole e-rickshaw).
export const MAX_SHARING_SEATS = 4;
export const PRIVATE_FARE_MULTIPLIER = 4;

export function rideFare(distanceKm: number, rideType: RideType, seats = 1) {
  const perSeat = fareForDistance(distanceKm);
  return rideType === 'private' ? perSeat * PRIVATE_FARE_MULTIPLIER : perSeat * Math.max(1, seats);
}

export function isSharingRide(ride: Pick<Ride, 'rideType'>) {
  return ride.rideType === 'sharing';
}

// How many passengers a booking is for: the seats of a sharing ride, always 1 for private.
export function passengerCount(ride: Pick<Ride, 'rideType' | 'seats'>) {
  return ride.rideType === 'sharing' ? Math.max(1, ride.seats ?? 1) : 1;
}

// "Private" / "Sharing · 2 seats". Empty for rides from before ride types existed.
export function rideTypeLabel(ride: Pick<Ride, 'rideType' | 'seats'>) {
  if (ride.rideType === 'private') return tr('Private');
  if (ride.rideType === 'sharing') {
    const seats = ride.seats ?? 1;
    return tr(seats === 1 ? 'Sharing · {n} seat' : 'Sharing · {n} seats', { n: seats });
  }
  return '';
}

// Seats a booking takes in the e-rickshaw. A private ride (or one from before ride types)
// fills the whole vehicle.
function seatsTaken(ride: Pick<Ride, 'rideType' | 'seats'>) {
  return ride.rideType === 'sharing' ? Math.max(1, ride.seats ?? 1) : VEHICLE_SEATS;
}

export type DriverCapacity = {
  // Open trips right now (accepted / arriving / ongoing).
  trips: number;
  seatsUsed: number;
  seatsFree: number;
  // True while on a private trip: nothing else can be accepted.
  locked: boolean;
};

export function driverCapacity(activeRides: Pick<Ride, 'rideType' | 'seats'>[]): DriverCapacity {
  const locked = activeRides.some((ride) => !isSharingRide(ride));
  const seatsUsed = activeRides.reduce((sum, ride) => sum + seatsTaken(ride), 0);
  return {
    trips: activeRides.length,
    seatsUsed: Math.min(VEHICLE_SEATS, seatsUsed),
    seatsFree: locked ? 0 : Math.max(0, VEHICLE_SEATS - seatsUsed),
    locked,
  };
}

// Can a driver with these open trips accept this request?
export function canDriverAccept(ride: Pick<Ride, 'rideType' | 'seats'>, activeRides: Pick<Ride, 'rideType' | 'seats'>[]) {
  if (activeRides.length === 0) return true;
  const capacity = driverCapacity(activeRides);
  return !capacity.locked && isSharingRide(ride) && seatsTaken(ride) <= capacity.seatsFree;
}

// ---- Sharing: route match and stop order --------------------------------------------------

type Point = { lat: number; lng: number };

// Compass bearing in degrees (0 = north) from a to b.
function bearing(a: Point, b: Point) {
  const toRad = (value: number) => (value * Math.PI) / 180;
  const y = Math.sin(toRad(b.lng - a.lng)) * Math.cos(toRad(b.lat));
  const x =
    Math.cos(toRad(a.lat)) * Math.sin(toRad(b.lat)) -
    Math.sin(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.cos(toRad(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function angleBetween(a: number, b: number) {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

function pickupPoint(ride: Ride): Point | null {
  return ride.pickupLat !== undefined && ride.pickupLng !== undefined ? { lat: ride.pickupLat, lng: ride.pickupLng } : null;
}

function dropPoint(ride: Ride): Point | null {
  return ride.dropLat !== undefined && ride.dropLng !== undefined ? { lat: ride.dropLat, lng: ride.dropLng } : null;
}

// A sharing request is "on the route" when its pickup is close to the e-rickshaw and it goes the
// same way as the passengers already on board. Off-route requests are still listed, but they do
// not ring the alarm in the middle of a trip.
export const SHARING_PICKUP_KM = 2;
const SHARING_MAX_ANGLE = 60;

export type RouteFit = { onRoute: boolean; pickupKm: number | null };

export function sharingRouteFit(request: Ride, activeRides: Ride[], here: Point | null): RouteFit {
  const pickup = pickupPoint(request);
  const pickupKm = here && pickup ? kmBetween(here, pickup) : null;
  if (activeRides.length === 0) return { onRoute: true, pickupKm };
  const drop = dropPoint(request);
  if (!pickup || !drop || !here) return { onRoute: false, pickupKm };
  // Where the trip is heading: the farthest drop of the passengers already accepted.
  const drops = activeRides.map(dropPoint).filter((point): point is Point => point !== null);
  if (drops.length === 0) return { onRoute: pickupKm !== null && pickupKm <= SHARING_PICKUP_KM, pickupKm };
  const farthest = drops.reduce((best, point) => (kmBetween(here, point) > kmBetween(here, best) ? point : best));
  const sameWay = angleBetween(bearing(here, farthest), bearing(pickup, drop)) <= SHARING_MAX_ANGLE;
  return { onRoute: pickupKm !== null && pickupKm <= SHARING_PICKUP_KM && sameWay, pickupKm };
}

export type TripStop = { ride: Ride; kind: 'pickup' | 'drop'; name: string; km: number | null };

// The driver's open stops (pick up the ones not yet on board, drop the ones riding), nearest first.
export function nextStops(activeRides: Ride[], here: Point | null): TripStop[] {
  const stops: TripStop[] = activeRides.map((ride) => {
    const kind = ride.status === 'ongoing' ? 'drop' : 'pickup';
    const point = kind === 'drop' ? dropPoint(ride) : pickupPoint(ride);
    return { ride, kind, name: kind === 'drop' ? ride.drop : ride.pickup, km: here && point ? kmBetween(here, point) : null };
  });
  return stops.sort((a, b) => (a.km ?? Number.MAX_VALUE) - (b.km ?? Number.MAX_VALUE));
}

export function distanceLabel(km: number) {
  return km < 1 ? `${Math.max(50, Math.round((km * 1000) / 50) * 50)} m` : `${km.toFixed(1)} km`;
}

export function passengerHeadline(status: RideStatus) {
  switch (status) {
    case 'requested':
      return 'Finding your e-rickshaw';
    case 'accepted':
      return 'Your driver is on the way';
    case 'arriving':
      return 'Your driver has arrived';
    case 'ongoing':
      return 'You are on the ride';
    case 'completed':
      return 'Ride completed';
    case 'cancelled':
      return 'Ride cancelled';
  }
}

export function driverHeadline(status: RideStatus) {
  switch (status) {
    case 'accepted':
      return 'Head to the pickup';
    case 'arriving':
      return 'Waiting at the pickup';
    case 'ongoing':
      return 'Ride in progress';
    case 'completed':
      return 'Trip completed';
    case 'cancelled':
      return 'Trip cancelled';
    default:
      return 'New request';
  }
}

export function driverActionLabel(status: RideStatus) {
  if (status === 'accepted') return 'I have arrived';
  if (status === 'arriving') return 'Start ride';
  if (status === 'ongoing') return 'Complete ride';
  return null;
}
