import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import { useCallback, useEffect, useState } from 'react';
import { AppState, Linking, Platform, Pressable, View } from 'react-native';

import { useLang } from './i18n';
import { RIDE_REQUEST_CHANNEL_ID } from './push-notifications';
import { colors } from './theme';
import { AppText, Button, Surface } from './ui';

// "Will ride alerts reach me when the app is closed?" checklist for the Captain home screen.
// Most missed alerts are caused by the phone, not the server:
//   - notifications (or just the "New ride requests" channel) switched off,
//   - location not allowed, so the "online" service cannot run,
//   - battery saver / "Auto-start" killing the app (Xiaomi, Vivo, Oppo, Realme, OnePlus, Samsung).
// The battery part cannot be read without extra native code, so the captain ticks it themselves.

const BATTERY_DONE_KEY = 'eride.alerts.batteryDone';
const isAndroid = Platform.OS === 'android';

type Checks = { notifications: boolean; channel: boolean; location: boolean };

async function readChecks(): Promise<Checks> {
  const [permission, location, channel] = await Promise.all([
    Notifications.getPermissionsAsync(),
    Location.getForegroundPermissionsAsync(),
    isAndroid ? Notifications.getNotificationChannelAsync(RIDE_REQUEST_CHANNEL_ID).catch(() => null) : null,
  ]);
  return {
    notifications: permission.granted,
    // Not created yet (first launch) counts as fine: the app creates it right after sign-in.
    channel: !channel || channel.importance >= Notifications.AndroidImportance.HIGH,
    location: location.status === 'granted',
  };
}

function brandTip(): string {
  const brand = String((Platform.constants as { Brand?: string; Manufacturer?: string }).Manufacturer ?? '').toLowerCase();
  if (/xiaomi|redmi|poco/.test(brand)) return 'Xiaomi / Redmi / Poco: App info > Autostart ON, and Battery saver > No restrictions.';
  if (/vivo|iqoo/.test(brand)) return 'Vivo / iQOO: Settings > Battery > Background power consumption > Allow, and Autostart ON.';
  if (/oppo|realme|oneplus/.test(brand)) return 'Oppo / Realme / OnePlus: App info > Battery > Allow background activity, and Auto launch ON.';
  if (/samsung/.test(brand)) return 'Samsung: App info > Battery > Unrestricted. Also remove the app from "Sleeping apps".';
  return 'App info > Battery > Unrestricted (or "Don\'t optimise"). If your phone has Autostart, turn it ON.';
}

async function openBatterySettings() {
  try {
    await Linking.sendIntent('android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS');
  } catch {
    await Linking.openSettings().catch(() => {});
  }
}

export async function sendTestRideAlert() {
  await Notifications.scheduleNotificationAsync({
    content: {
      title: '🔔 Test · 👥 2 PASSENGERS · SHARING · ₹20 (Cash)',
      body: '2 सवारी · शेयरिंग राइड\nThis is a test. If you see and hear this with the app closed, ride alerts will reach you.',
      sound: 'ride_request.wav',
      data: { kind: 'test' },
    },
    trigger: {
      type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL,
      seconds: 10,
      channelId: RIDE_REQUEST_CHANNEL_ID,
    },
  });
}

function Row({ ok, label, action, onPress }: { ok: boolean; label: string; action?: string; onPress?: () => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
      <Ionicons name={ok ? 'checkmark-circle' : 'alert-circle'} size={22} color={ok ? colors.green : colors.danger} />
      <AppText style={{ flex: 1 }} weight={ok ? 'regular' : 'semibold'}>
        {label}
      </AppText>
      {!ok && action && onPress ? (
        <Pressable accessibilityRole="button" onPress={onPress} hitSlop={8}>
          <AppText color={colors.navy} weight="bold">
            {action}
          </AppText>
        </Pressable>
      ) : null}
    </View>
  );
}

export function AlertReadinessCard() {
  const { t } = useLang();
  const [checks, setChecks] = useState<Checks | null>(null);
  const [batteryDone, setBatteryDone] = useState(true);
  const [open, setOpen] = useState(false);
  const [testSent, setTestSent] = useState(false);

  const refresh = useCallback(() => {
    readChecks().then(setChecks).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    AsyncStorage.getItem(BATTERY_DONE_KEY)
      .then((value) => setBatteryDone(value === '1'))
      .catch(() => {});
    // Coming back from the phone's settings screen.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  if (Platform.OS === 'web' || !checks) return null;
  const battery = !isAndroid || batteryDone;
  const allGood = checks.notifications && checks.channel && checks.location && battery;
  const expanded = open || !allGood;

  const fixNotifications = async () => {
    const result = await Notifications.requestPermissionsAsync().catch(() => null);
    if (!result?.granted) await Linking.openSettings().catch(() => {});
    refresh();
  };
  const fixLocation = async () => {
    const result = await Location.requestForegroundPermissionsAsync().catch(() => null);
    if (!result?.granted) await Linking.openSettings().catch(() => {});
    refresh();
  };
  const markBatteryDone = () => {
    setBatteryDone(true);
    void AsyncStorage.setItem(BATTERY_DONE_KEY, '1');
  };
  const test = () => {
    sendTestRideAlert()
      .then(() => setTestSent(true))
      .catch(() => {});
  };

  return (
    <Surface style={{ marginTop: 16, borderWidth: allGood ? 0 : 2, borderColor: colors.danger }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen((value) => !value)}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Ionicons
            name={allGood ? 'notifications' : 'notifications-off'}
            size={22}
            color={allGood ? colors.green : colors.danger}
          />
          <View style={{ flex: 1 }}>
            <AppText weight="extra" size={16}>
              {allGood ? 'Ride alerts are ready' : 'Ride alerts may not reach you'}
            </AppText>
            <AppText size={13} color={colors.muted}>
              {allGood
                ? 'Alerts will ring even when the app is closed.'
                : 'Fix the red items so new rides ring even when the app is closed.'}
            </AppText>
          </View>
          <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </View>
      </Pressable>

      {expanded ? (
        <View style={{ marginTop: 8 }}>
          <Row ok={checks.notifications} label="Notifications allowed" action="Allow" onPress={fixNotifications} />
          {isAndroid ? (
            <Row
              ok={checks.channel}
              label={'"New ride requests" sound ON'}
              action="Open"
              onPress={() => void Linking.openSettings()}
            />
          ) : null}
          <Row ok={checks.location} label="Location allowed" action="Allow" onPress={fixLocation} />
          {isAndroid ? (
            <>
              <Row
                ok={battery}
                label="Battery: no restriction for this app"
                action="Open"
                onPress={() => void openBatterySettings()}
              />
              {!battery ? (
                <View style={{ backgroundColor: colors.blueSoft, borderRadius: 12, padding: 12, marginTop: 4, gap: 10 }}>
                  <AppText size={13}>{t(brandTip())}</AppText>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Button label="Open settings" variant="secondary" onPress={() => void Linking.openSettings()} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button label="Done" onPress={markBatteryDone} />
                    </View>
                  </View>
                </View>
              ) : null}
            </>
          ) : null}
          <View style={{ marginTop: 10 }}>
            <Button
              label={testSent ? 'Test sent · close the app now' : 'Send a test alert (in 10 s)'}
              variant="ghost"
              disabled={!checks.notifications}
              onPress={test}
            />
          </View>
        </View>
      ) : null}
    </Surface>
  );
}
