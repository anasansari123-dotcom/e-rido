import { Redirect, Stack } from 'expo-router';

import { roleAllowed } from '../../src/app-variant';
import { useStore } from '../../src/store';
import { colors } from '../../src/theme';

export default function AuthLayout() {
  const { user, ready } = useStore();
  if (!ready) return null;
  if (user && !roleAllowed(user.role)) return <Redirect href="/wrong-app" />;
  if (user) return <Redirect href={user.role === 'driver' ? '/driver' : '/passenger'} />;

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        animation: 'slide_from_right',
        contentStyle: { backgroundColor: colors.paper },
      }}
    />
  );
}
