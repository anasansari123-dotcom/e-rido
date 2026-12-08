import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.EXPO_PUBLIC_SUPABASE_KEY;

export const supabaseConfigError =
  supabaseUrl && supabaseKey
    ? null
    : 'MTUK Nagar Ride is not set up correctly. Please update the app or try again later.';

export const supabase = createClient(supabaseUrl ?? 'https://example.supabase.co', supabaseKey ?? 'missing-publishable-key', {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Timers pause while the app is in the background, so the 1-hour login token can expire there.
// Refresh it as soon as the app is back on screen, before screens start loading (Supabase's
// recommended setup for React Native).
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });
}
