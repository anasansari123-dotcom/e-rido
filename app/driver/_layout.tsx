import { Redirect, Stack } from 'expo-router';

import { useShareDriverLocation } from '../../src/share-location';
import { useStore } from '../../src/store';
import { colors } from '../../src/theme';

export default function DriverLayout() {
  const { user, ready, online } = useStore();
  // Live traffic map: only approved drivers, only while online.
  useShareDriverLocation(Boolean(ready && user?.role === 'driver' && user.verified && online));
  if (!ready) return null;
  if (!user) return <Redirect href="/welcome" />;
  if (user.role !== 'driver') return <Redirect href="/passenger" />;

  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.paper } }} />;
}
