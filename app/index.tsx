import { Redirect } from 'expo-router';

import { roleAllowed } from '../src/app-variant';
import { useStore } from '../src/store';

export default function Index() {
  const { user, ready } = useStore();
  if (!ready) return null;
  if (!user) return <Redirect href="/welcome" />;
  if (!roleAllowed(user.role)) return <Redirect href="/wrong-app" />;
  return <Redirect href={user.role === 'driver' ? '/driver' : '/passenger'} />;
}
