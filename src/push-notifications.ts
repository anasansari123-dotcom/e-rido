import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { type Href, useRouter } from 'expo-router';
import { useEffect } from 'react';
import { Platform } from 'react-native';

import { supabase } from '../utils/supabase';
import type { Role } from './types';

// Ride alerts are sent by the database (see backend/sql/push-notifications.sql) through the
// Expo Push Service, so they arrive even when the app is closed. This module only:
//   - asks for permission and creates the Android "rides" channel,
//   - registers this phone's Expo push token for the signed-in account,
//   - opens the right screen when a notification is tapped.

const CHANNEL_ID = 'rides';
const pushSupported = Platform.OS === 'android' || Platform.OS === 'ios';

let registeredToken: string | null = null;

if (pushSupported) {
  // While the app is open, still show the banner (the screen also updates by itself).
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  // Must exist before Android 13 shows the permission prompt, and before any push arrives.
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Ride updates',
    description: 'New ride requests, driver arrival, trip start and completion.',
    importance: Notifications.AndroidImportance.MAX,
    sound: 'default',
    vibrationPattern: [0, 300, 200, 300],
    lightColor: '#00A84F',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

function projectId(): string | undefined {
  const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId;
  return fromExtra ?? Constants.easConfig?.projectId;
}

async function saveToken(token: string) {
  const { error } = await supabase.rpc('register_push_token', { p_token: token, p_platform: Platform.OS });
  if (!error) registeredToken = token;
}

async function registerThisDevice() {
  await ensureChannel();
  let permission = await Notifications.getPermissionsAsync();
  if (!permission.granted && permission.canAskAgain) {
    permission = await Notifications.requestPermissionsAsync();
  }
  if (!permission.granted) return;
  const id = projectId();
  if (!id) return;
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId: id });
  if (token) await saveToken(token);
}

// Call before signing out, while the session can still delete its own token.
export async function unregisterPushToken() {
  const token = registeredToken;
  registeredToken = null;
  if (!token) return;
  try {
    await supabase.rpc('unregister_push_token', { p_token: token });
  } catch {
    // The server forgets unused tokens after 60 days anyway.
  }
}

type PushData = { rideId?: string; for?: Role; kind?: string };

function screenFor(data: PushData): Href | null {
  if (data.for === 'driver') {
    if (data.kind === 'request') return '/driver/requests';
    return data.rideId ? { pathname: '/driver/trip', params: { id: data.rideId } } : '/driver';
  }
  if (data.for === 'passenger') {
    return data.rideId ? { pathname: '/passenger/tracking', params: { id: data.rideId } } : '/passenger';
  }
  return null;
}

// Mount once inside the signed-in app. `userId` changes re-register for the new account.
export function usePushNotifications(userId: string | null, role: Role | null, ready: boolean) {
  const router = useRouter();

  useEffect(() => {
    if (!pushSupported || !userId) return;
    registerThisDevice().catch(() => {
      // Emulator without Google Play, no FCM config in this build, or offline: try next launch.
    });
    // Token rotated by the OS: send the new one to the server.
    const subscription = Notifications.addPushTokenListener(() => {
      registerThisDevice().catch(() => {});
    });
    return () => subscription.remove();
  }, [userId]);

  useEffect(() => {
    if (!pushSupported || !ready || !userId || !role) return;
    const open = (response: Notifications.NotificationResponse | null) => {
      if (!response || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const data = (response.notification.request.content.data ?? {}) as PushData;
      // Ignore a tap meant for the other role (e.g. the phone switched accounts).
      if (data.for !== role) return;
      const target = screenFor(data);
      if (target) router.push(target);
    };

    // App was opened by tapping a notification while it was closed.
    Notifications.getLastNotificationResponseAsync()
      .then((response) => {
        open(response);
        if (response) return Notifications.clearLastNotificationResponseAsync();
      })
      .catch(() => {});

    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [ready, role, router, userId]);
}
