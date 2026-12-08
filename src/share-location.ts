import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { supabase } from '../utils/supabase';

// While an approved driver is online, send their GPS position so the MTUK desk and traffic
// police can see the e-rickshaw on the live traffic map, and the passenger can watch it approach.
//
// Two sources feed the same throttled sender:
// - watchPositionAsync: while the driver app is on screen (online, no trip).
// - a background location task with an Android foreground-service notification: during an active
//   trip, so the position keeps flowing when the driver switches to Google Maps for navigation.
//   This needs only "While using the app" permission, because the service is started while the
//   app is open. Outside a trip nothing is sent in the background; the website hides positions
//   older than 10 minutes.
const SEND_EVERY_MS = 5_000; // at most one write per 5 s while moving, so the map glides smoothly
const HEARTBEAT_MS = 60_000; // re-send while parked so the marker does not go stale
const MIN_MOVE_METERS = 8;
const TRIP_TASK = 'mtuk-driver-trip-location';
const backgroundCapable = Platform.OS === 'android' || Platform.OS === 'ios';

type Fix = { lat: number; lng: number; heading: number | null; speed: number | null; accuracy: number | null };

// Module-level so the screen watcher and the background task share one throttle.
let latest: Fix | null = null;
let lastSent: { fix: Fix; at: number } | null = null;

function metersBetween(a: Fix, b: Fix) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function toFix(position: Location.LocationObject): Fix {
  return {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    heading: position.coords.heading ?? null,
    speed: position.coords.speed ?? null,
    accuracy: position.coords.accuracy ?? null,
  };
}

async function send(fix: Fix) {
  const { error } = await supabase.rpc('driver_update_location', {
    p_lat: fix.lat,
    p_lng: fix.lng,
    p_heading: fix.heading,
    p_speed: fix.speed,
    p_accuracy: fix.accuracy,
  });
  if (error) throw error;
}

async function maybeSend(force: boolean) {
  const fix = latest;
  if (!fix) return;
  const now = Date.now();
  const previous = lastSent;
  const due =
    force ||
    !previous ||
    (now - previous.at >= SEND_EVERY_MS && metersBetween(previous.fix, fix) >= MIN_MOVE_METERS) ||
    now - previous.at >= HEARTBEAT_MS;
  if (!due) return;
  lastSent = { fix, at: now };
  try {
    await send(fix);
  } catch {
    // Let the next fix retry.
    if (lastSent?.fix === fix) lastSent = previous;
  }
}

function record(position: Location.LocationObject) {
  latest = toFix(position);
  return maybeSend(false);
}

// Must be defined at module scope so it also exists when the OS wakes the app for the task.
if (backgroundCapable) {
  TaskManager.defineTask<{ locations?: Location.LocationObject[] }>(TRIP_TASK, async ({ data, error }) => {
    const locations = data?.locations;
    if (error || !locations?.length) return;
    await record(locations[locations.length - 1]);
  });
}

async function startTripUpdates() {
  if (await Location.hasStartedLocationUpdatesAsync(TRIP_TASK)) return;
  await Location.startLocationUpdatesAsync(TRIP_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: 4_000,
    distanceInterval: 5,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: {
      notificationTitle: 'Trip in progress',
      notificationBody: 'Sharing your live location with the passenger.',
      notificationColor: '#00A84F',
    },
  });
}

async function stopTripUpdates() {
  if (!backgroundCapable) return;
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TRIP_TASK)) {
      await Location.stopLocationUpdatesAsync(TRIP_TASK);
    }
  } catch {
    // Already stopped.
  }
}

export async function goOffline(): Promise<void> {
  await stopTripUpdates();
  try {
    await supabase.rpc('driver_go_offline');
  } catch {
    // Positions older than 10 minutes are hidden anyway.
  }
}

export function useShareDriverLocation(active: boolean, onTrip: boolean) {
  // On screen: follow the driver while the app is open.
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let subscription: Location.LocationSubscription | null = null;

    (async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!alive || permission.status !== 'granted') return;
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 3_000, distanceInterval: 5 },
        (position) => void record(position),
      );
      if (!alive) subscription.remove();
    })().catch(() => {});

    const heartbeat = setInterval(() => void maybeSend(false), HEARTBEAT_MS / 2);

    return () => {
      alive = false;
      clearInterval(heartbeat);
      subscription?.remove();
      lastSent = null;
      latest = null;
      void goOffline();
    };
  }, [active]);

  // Active trip: keep sending while the driver navigates in Google Maps or the screen is off.
  const trip = active && onTrip && backgroundCapable;
  useEffect(() => {
    if (!trip) {
      // Also stops a service left running from a trip that ended while the app was closed.
      void stopTripUpdates();
      return;
    }
    let alive = true;
    let started = false;

    const tryStart = async () => {
      if (started || AppState.currentState !== 'active') return;
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!alive || permission.status !== 'granted') return;
        await startTripUpdates();
        started = true;
        if (!alive) await stopTripUpdates();
      } catch {
        // Android only allows starting the service from the foreground: retry when the driver is back.
      }
    };

    void tryStart();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void tryStart();
    });
    return () => {
      alive = false;
      subscription.remove();
      void stopTripUpdates();
    };
  }, [trip]);
}
