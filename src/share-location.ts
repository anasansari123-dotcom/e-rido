import * as Location from 'expo-location';
import { useEffect, useRef } from 'react';

import { supabase } from '../utils/supabase';

// While an approved driver is online, send their GPS position so the MTUK desk and traffic
// police can see the e-rickshaw on the live traffic map. Foreground only: when the app is
// closed or in the background nothing is sent, and the website hides positions older than
// 10 minutes.
const SEND_EVERY_MS = 5_000; // at most one write per 5 s while moving, so the map glides smoothly
const HEARTBEAT_MS = 60_000; // re-send while parked so the marker does not go stale
const MIN_MOVE_METERS = 8;

type Fix = { lat: number; lng: number; heading: number | null; speed: number | null; accuracy: number | null };

function metersBetween(a: Fix, b: Fix) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

async function send(fix: Fix) {
  await supabase.rpc('driver_update_location', {
    p_lat: fix.lat,
    p_lng: fix.lng,
    p_heading: fix.heading,
    p_speed: fix.speed,
    p_accuracy: fix.accuracy,
  });
}

export async function goOffline(): Promise<void> {
  try {
    await supabase.rpc('driver_go_offline');
  } catch {
    // Positions older than 10 minutes are hidden anyway.
  }
}

export function useShareDriverLocation(active: boolean) {
  const latest = useRef<Fix | null>(null);
  const lastSent = useRef<{ fix: Fix; at: number } | null>(null);

  useEffect(() => {
    if (!active) return;
    let alive = true;
    let subscription: Location.LocationSubscription | null = null;

    const maybeSend = (force: boolean) => {
      const fix = latest.current;
      if (!fix) return;
      const now = Date.now();
      const previous = lastSent.current;
      const due =
        force ||
        !previous ||
        (now - previous.at >= SEND_EVERY_MS && metersBetween(previous.fix, fix) >= MIN_MOVE_METERS) ||
        now - previous.at >= HEARTBEAT_MS;
      if (!due) return;
      lastSent.current = { fix, at: now };
      send(fix).catch(() => {
        // Let the next fix retry.
        lastSent.current = previous;
      });
    };

    (async () => {
      const permission = await Location.getForegroundPermissionsAsync();
      if (!alive || permission.status !== 'granted') return;
      subscription = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 3_000, distanceInterval: 5 },
        (position) => {
          latest.current = {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            heading: position.coords.heading ?? null,
            speed: position.coords.speed ?? null,
            accuracy: position.coords.accuracy ?? null,
          };
          maybeSend(false);
        },
      );
      if (!alive) subscription.remove();
    })().catch(() => {});

    const heartbeat = setInterval(() => maybeSend(false), HEARTBEAT_MS / 2);

    return () => {
      alive = false;
      clearInterval(heartbeat);
      subscription?.remove();
      lastSent.current = null;
      goOffline();
    };
  }, [active]);
}
