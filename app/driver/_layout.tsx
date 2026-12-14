import { Redirect, Stack } from 'expo-router';

import { roleAllowed } from '../../src/app-variant';
import { LocationDisclosureScreen, useLocationDisclosure } from '../../src/location-disclosure';
import { RideRequestAlert } from '../../src/ride-request-alert';
import { useShareDriverLocation } from '../../src/share-location';
import { useStore } from '../../src/store';
import { colors } from '../../src/theme';

export default function DriverLayout() {
  const { user, ready, online, activeDriverRide, logout } = useStore();
  // Google Play prominent disclosure: nothing reads or shares location until the captain agrees.
  const disclosure = useLocationDisclosure();
  // Live traffic map + passenger tracking: approved drivers, while online or on an active trip
  // (the passenger watches the e-rickshaw approach even if the driver switched "offline").
  // During a trip it keeps sending in the background, e.g. while the driver uses Google Maps.
  // Never from the passenger-only build.
  useShareDriverLocation(
    Boolean(
      ready &&
        disclosure.accepted &&
        roleAllowed('driver') &&
        user?.role === 'driver' &&
        user.verified &&
        (online || activeDriverRide),
    ),
    Boolean(activeDriverRide),
  );
  if (!ready || disclosure.accepted === null) return null;
  if (!user) return <Redirect href="/welcome" />;
  if (!roleAllowed(user.role)) return <Redirect href="/wrong-app" />;
  if (user.role !== 'driver') return <Redirect href="/passenger" />;
  // Shown before any driver screen mounts, so it comes before the location permission prompt.
  if (!disclosure.accepted) return <LocationDisclosureScreen onAccept={disclosure.accept} onLogout={logout} />;

  return (
    <>
      <Stack
        screenOptions={{ headerShown: false, animation: 'slide_from_right', contentStyle: { backgroundColor: colors.paper } }}
      />
      {/* Full-screen-style request popup with vibration, on every driver screen. */}
      {user.verified ? <RideRequestAlert /> : null}
    </>
  );
}
