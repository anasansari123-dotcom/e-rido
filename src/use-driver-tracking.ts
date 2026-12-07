import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { decodePolyline } from './polyline';
import type { RideStatus } from './types';
import { type DriverTracking, getDriverTracking } from '../utils/api';

const POLL_MS = 5_000;
const LIVE_STATUSES: RideStatus[] = ['accepted', 'arriving', 'ongoing'];

// Polls the driver's live position while the passenger's ride is active and the app is open.
export function useDriverTracking(rideId: string | undefined, status: RideStatus | undefined) {
  // Tagged with the ride + stage it belongs to, so an old answer is never shown for a new stage.
  const [result, setResult] = useState<{ key: string; tracking: DriverTracking | null } | null>(null);
  const live = Boolean(rideId && status && LIVE_STATUSES.includes(status));
  const key = `${rideId}:${status}`;

  useEffect(() => {
    if (!live || !rideId) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let foreground = AppState.currentState === 'active';

    const poll = async () => {
      clearTimeout(timer);
      if (stopped || !foreground) return;
      const response = await getDriverTracking(rideId);
      if (stopped) return;
      // Keep the last good position on a network blip instead of blanking the map.
      setResult((previous) =>
        response.ok
          ? { key, tracking: response.data.tracking }
          : previous?.key === key
            ? previous
            : { key, tracking: null },
      );
      timer = setTimeout(poll, POLL_MS);
    };

    void poll();
    const subscription = AppState.addEventListener('change', (state) => {
      const wasForeground = foreground;
      foreground = state === 'active';
      if (foreground && !wasForeground) void poll();
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      subscription.remove();
    };
    // Re-subscribe when the ride moves to a new stage (pickup -> drop).
  }, [live, rideId, key]);

  const current = live && result?.key === key ? result : null;
  const tracking = current?.tracking ?? null;
  const polyline = tracking?.polyline ?? '';
  const route = useMemo(() => (polyline ? decodePolyline(polyline) : []), [polyline]);

  return { tracking, route, loaded: Boolean(current) };
}

export function formatDistance(meters: number) {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(meters < 10_000 ? 1 : 0)} km`;
}

export function formatArrival(minutes: number) {
  const at = new Date(Date.now() + minutes * 60_000);
  return at.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
}
