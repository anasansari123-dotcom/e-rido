import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { tr } from './i18n';
import { supabase } from '../utils/supabase';

// While an approved driver is online, send their GPS position so the MTUK desk and traffic
// police can see the e-rickshaw on the live traffic map, and the passenger can watch it approach.
//
// Two sources feed the same throttled sender:
// - watchPositionAsync: while the driver app is on screen.
// - a background location task with an Android foreground-service notification, the whole time the
//   captain is online (Rapido-style "You are online" notification). It keeps working after the app
//   is swiped away, which matters for ride alerts when the app is closed:
//     * the server picks captains for a push by their last position (updated in the last 2 hours,
//       within ~8 km), so a captain whose app was closed long ago or who drove elsewhere would
//       silently stop getting requests;
//     * phones that kill closed apps (Xiaomi, Vivo, Oppo, Realme...) leave an app with a running
//       foreground service alone, so the push message is delivered and shown.
//   Online without a trip it sends a light update (every ~30 s); during a trip it follows closely,
//   e.g. while the driver navigates in Google Maps. It needs only "While using the app" permission,
//   because the service is started while the app is open.
const SEND_EVERY_MS = 5_000; // at most one write per 5 s while moving, so the map glides smoothly
const HEARTBEAT_MS = 60_000; // re-send while parked so the marker does not go stale
const MIN_MOVE_METERS = 8;
const TRIP_TASK = 'mtuk-driver-trip-location';
type ServiceMode = 'online' | 'trip';
// Which settings the running service was started with (null: not started by this process).
let serviceMode: ServiceMode | null = null;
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

async function startBackgroundUpdates(mode: ServiceMode) {
  const running = await Location.hasStartedLocationUpdatesAsync(TRIP_TASK);
  if (running && serviceMode === mode) return;
  // Settings cannot change on a running service: restart it (also after an app restart, when the
  // mode it was started with is unknown).
  if (running) await Location.stopLocationUpdatesAsync(TRIP_TASK);
  const trip = mode === 'trip';
  await Location.startLocationUpdatesAsync(TRIP_TASK, {
    accuracy: trip ? Location.Accuracy.High : Location.Accuracy.Balanced,
    timeInterval: trip ? 4_000 : 30_000,
    // 0 while waiting, so a parked captain still checks in and stays "fresh" for ride requests.
    distanceInterval: trip ? 5 : 0,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.AutomotiveNavigation,
    showsBackgroundLocationIndicator: true,
    foregroundService: trip
      ? {
          notificationTitle: tr('Trip in progress'),
          notificationBody: tr('Sharing your live location with the passenger.'),
          notificationColor: '#00A84F',
          // Keep running after the captain swipes the app away, until they go offline.
          killServiceOnDestroy: false,
        }
      : {
          notificationTitle: tr('🟢 You are online · Ride requests ON'),
          notificationBody: tr('New rides will ring even when the app is closed. Go offline in the app to stop.'),
          notificationColor: '#00A84F',
          // Keep running after the captain swipes the app away, until they go offline.
          killServiceOnDestroy: false,
        },
  });
  serviceMode = mode;
}

async function stopTripUpdates() {
  if (!backgroundCapable) return;
  serviceMode = null;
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

  // Online (and during a trip): keep sending in the background, also with the app closed.
  const mode: ServiceMode | null = active && backgroundCapable ? (onTrip ? 'trip' : 'online') : null;
  useEffect(() => {
    if (!mode) {
      // Also stops a service left running from an earlier session that went offline.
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
        await startBackgroundUpdates(mode);
        started = true;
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
      // Switching online <-> trip restarts it with the new settings in the next run of this effect;
      // going offline stops it there (mode null) and in the effect above (goOffline).
    };
  }, [mode]);
}
