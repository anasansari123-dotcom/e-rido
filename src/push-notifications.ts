import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { type Href, useRouter } from 'expo-router';
import * as TaskManager from 'expo-task-manager';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { supabase } from '../utils/supabase';
import type { Role } from './types';

// Ride alerts are sent by the database (see backend/sql/push-notifications.sql) through the
// Expo Push Service, so they arrive even when the app is closed. This module only:
//   - asks for permission and creates the Android "rides" channel,
//   - registers this phone's Expo push token for the signed-in account,
//   - opens the right screen when a notification is tapped,
//   - adds Accept / Reject buttons to "New ride request" alerts (category below).

const CHANNEL_ID = 'rides';
// Must match the categoryId the database sends with ride requests.
const REQUEST_CATEGORY = 'ride_request';
const ACCEPT_ACTION = 'accept';
const REJECT_ACTION = 'reject';
const ACTION_TASK = 'mtuk-notification-action';
const pushSupported = Platform.OS === 'android' || Platform.OS === 'ios';

let registeredToken: string | null = null;

function isResponse(payload: unknown): payload is Notifications.NotificationResponse {
  return Boolean(payload && typeof payload === 'object' && 'actionIdentifier' in payload);
}

// Android does not remove a notification when one of its buttons is pressed.
function dismiss(response: Notifications.NotificationResponse) {
  return Notifications.dismissNotificationAsync(response.notification.request.identifier).catch(() => {});
}

if (pushSupported) {
  // "Reject" does not open the app: when the app is in the background or closed, Android
  // delivers that button press to this task instead of the in-app listener.
  TaskManager.defineTask<unknown>(ACTION_TASK, async ({ data }) => {
    if (isResponse(data) && data.actionIdentifier === REJECT_ACTION) await dismiss(data);
  });
}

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

async function ensureRequestActions() {
  await Notifications.setNotificationCategoryAsync(REQUEST_CATEGORY, [
    { identifier: ACCEPT_ACTION, buttonTitle: 'Accept', options: { opensAppToForeground: true } },
    { identifier: REJECT_ACTION, buttonTitle: 'Reject', options: { opensAppToForeground: false, isDestructive: true } },
  ]);
  if (!(await TaskManager.isTaskRegisteredAsync(ACTION_TASK))) {
    await Notifications.registerTaskAsync(ACTION_TASK);
  }
}

async function registerThisDevice() {
  await ensureChannel();
  // Before any ride request arrives, so its buttons show even when the app is closed.
  await ensureRequestActions().catch(() => {});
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
// `onReject` hides a request the driver rejected from the notification.
export function usePushNotifications(
  userId: string | null,
  role: Role | null,
  ready: boolean,
  onReject?: (rideId: string) => void,
) {
  const router = useRouter();
  const rejectRef = useRef(onReject);
  useEffect(() => {
    rejectRef.current = onReject;
  }, [onReject]);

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
      if (!response) return;
      const data = (response.notification.request.content.data ?? {}) as PushData;
      const action = response.actionIdentifier;
      if (action === ACCEPT_ACTION || action === REJECT_ACTION) void dismiss(response);
      // Ignore a tap meant for the other role (e.g. the phone switched accounts).
      if (data.for !== role) return;
      if (action === REJECT_ACTION) {
        if (data.rideId) rejectRef.current?.(data.rideId);
        return;
      }
      if (action === ACCEPT_ACTION) {
        // The requests screen accepts it, and says "no longer available" if another driver was faster.
        if (data.rideId) router.push({ pathname: '/driver/requests', params: { accept: data.rideId } });
        return;
      }
      if (action !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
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
