import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import type { Place } from './types';
import { reverseGeocode } from '../utils/api';

// House numbers ("12", "B-45"), "Unnamed Road" and plus codes (7JWV+2F) are not real place names.
function isWeakName(text: string | null | undefined): boolean {
  const value = text?.trim() ?? '';
  return (
    !value ||
    /^[A-Z]?[\d\s,\-/#.]+[A-Z]?$/i.test(value) ||
    /unnamed road/i.test(value) ||
    /\b[23456789CFGHJMPQRVWX]{4,8}\+[23456789CFGHJMPQRVWX]{0,3}\b/.test(value)
  );
}

function addressParts(address: Location.LocationGeocodedAddress | undefined) {
  if (!address) return { name: 'Current location', area: 'GPS location' };
  const name =
    [address.name, address.district, address.street, address.city].find((part) => !isWeakName(part)) ??
    'Current location';
  const area =
    [address.district, address.city, address.subregion, address.region]
      .filter((part, index, all): part is string => Boolean(part) && all.indexOf(part) === index)
      .join(', ') || 'GPS location';
  return { name, area };
}

async function withTimeout<T>(request: Promise<T>, milliseconds: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Location request timed out')), milliseconds);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// After the phone has been idle, a fresh high-accuracy GPS fix can take well over 20 s (cold GPS,
// indoors). Use the phone's recent cached fix instantly when there is one, then fall back from
// high to balanced accuracy, and only as a last resort to an older cached fix.
async function bestPosition(): Promise<Location.LocationObject> {
  const recent = await Location.getLastKnownPositionAsync({ maxAge: 2 * 60_000, requiredAccuracy: 100 }).catch(
    () => null,
  );
  if (recent) return recent;
  try {
    return await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 15_000);
  } catch {
    // Try a network/Wi-Fi based fix below.
  }
  try {
    return await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), 15_000);
  } catch {
    // Last resort below.
  }
  const older = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000, requiredAccuracy: 300 }).catch(
    () => null,
  );
  if (older) return older;
  throw new Error('No GPS fix');
}

export function useCurrentLocation(auto = false) {
  const [place, setPlace] = useState<Place | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [canAskAgain, setCanAskAgain] = useState(true);
  const inFlight = useRef(false);

  const locate = useCallback(async () => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setLoading(true);
    setError('');
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      setCanAskAgain(permission.canAskAgain);
      if (permission.status !== 'granted') {
        setPlace(null);
        setError(permission.canAskAgain
          ? 'Location permission is needed to set your pickup. Tap "Allow location" to try again.'
          : 'Location permission is blocked. Open app settings and allow Location.');
        return null;
      }
      if (!(await Location.hasServicesEnabledAsync())) {
        // Android: show the system "Turn on location" popup instead of only an error.
        if (Platform.OS === 'android') {
          try {
            await Location.enableNetworkProviderAsync();
          } catch {
            // The user tapped "No thanks".
          }
        }
        if (!(await Location.hasServicesEnabledAsync())) {
          setPlace(null);
          setError('Location (GPS) is off. Turn it on to set your pickup automatically.');
          return null;
        }
      }

      const position = await bestPosition();
      // Google (via our server) gives proper locality/landmark names; the phone's own geocoder
      // often returns only a house number, "Unnamed Road" or a plus code, so it is the fallback.
      let label: { name: string; area: string } | null = null;
      try {
        const result = await withTimeout(
          reverseGeocode({ lat: position.coords.latitude, lng: position.coords.longitude }),
          8000,
        );
        if (result.ok && !isWeakName(result.data.place.name)) {
          label = { name: result.data.place.name, area: result.data.place.area || 'GPS location' };
        }
      } catch {
        // Fall back to the device geocoder below.
      }
      if (!label) {
        let address: Location.LocationGeocodedAddress | undefined;
        if (Platform.OS !== 'web') {
          try {
            [address] = await withTimeout(Location.reverseGeocodeAsync(position.coords), 5000);
          } catch {
            address = undefined;
          }
        }
        label = addressParts(address);
      }
      const current: Place = {
        id: 'current-location',
        name: label.name,
        area: label.area,
        lat: position.coords.latitude,
        lng: position.coords.longitude,
      };
      setPlace(current);
      return current;
    } catch {
      setPlace(null);
      setError('Could not get your GPS location. Move to an open area and tap "Try again".');
      return null;
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!auto) return;
    const timer = setTimeout(() => {
      void locate();
    }, 0);
    return () => clearTimeout(timer);
  }, [auto, locate]);

  // Coming back from Settings (or the GPS toggle) retries automatically.
  const placeRef = useRef(place);
  useEffect(() => {
    placeRef.current = place;
  }, [place]);
  useEffect(() => {
    if (!auto || Platform.OS === 'web') return;
    const subscription = AppState.addEventListener('change', (status) => {
      if (status === 'active' && !placeRef.current) void locate();
    });
    return () => subscription.remove();
  }, [auto, locate]);

  return { place, loading, error, canAskAgain, locate };
}
