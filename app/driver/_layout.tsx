import { Redirect, Stack } from 'expo-router';

import { useShareDriverLocation } from '../../src/share-location';
import { useStore } from '../../src/store';
import { colors } from '../../src/theme';

export default function DriverLayout() {
  const { user, ready, online, activeDriverRide } = useStore();
  // Live traffic map + passenger tracking: approved drivers, while online or on an active trip
  // (the passenger watches the e-rickshaw approach even if the driver switched "offline").
  // During a trip it keeps sending in the background, e.g. while the driver uses Google Maps.
  useShareDriverLocation(
    Boolean(ready && user?.role === 'driver' && user.verified && (online || activeDriverRide)),
    Boolean(activeDriverRide),
  );
  if (!ready) return null;
  if (!user) return <Redirect href="/welcome" />;
  if (user.role !== 'driver') return <Redirect href="/passenger" />;

  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.paper } }} />;
}
