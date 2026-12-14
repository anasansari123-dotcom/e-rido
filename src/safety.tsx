import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Modal, Platform, Pressable, ScrollView, Share, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fareLabel, formatPhone, normalizePhone } from './data';
import { tr, useLang } from './i18n';
import { colors, shadow } from './theme';
import type { Ride } from './types';
import { AppText, Button, Field, Surface } from './ui';
import { trackUrl } from './website';
import { supabase } from '../utils/supabase';

// Safety tools for both apps:
// - SOS sheet: alerts the MTUK desk (admin panel, with location), calls 112 / 108 / 1091, SMSes
//   the emergency contact, calls the MTUK helpline, or shares the location through any app.
// - Share trip: sends a live tracking link (/track/<token> on the website) plus the driver,
//   e-rickshaw number and route to family.
// - Emergency contact: saved only on this phone.
//
// Calls, SMS and sharing never wait for the server: if the MTUK alert or the live link fails
// (no internet), the rest still works and the message carries the current location instead.

export type EmergencyContact = { name: string; phone: string };

const CONTACT_KEY = 'eride.emergencyContact';
const HELPLINE = (process.env.EXPO_PUBLIC_HELPLINE_PHONE ?? '').trim();

export function useEmergencyContact() {
  const [contact, setContact] = useState<EmergencyContact | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(CONTACT_KEY)
      .then((raw) => {
        const saved = raw ? (JSON.parse(raw) as Partial<EmergencyContact>) : null;
        if (saved?.name && saved.phone) setContact({ name: saved.name, phone: saved.phone });
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  const save = useCallback(async (next: EmergencyContact) => {
    setContact(next);
    await AsyncStorage.setItem(CONTACT_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const remove = useCallback(async () => {
    setContact(null);
    await AsyncStorage.removeItem(CONTACT_KEY).catch(() => {});
  }, []);

  return { contact, loaded, save, remove };
}

type Point = { lat: number; lng: number };

// Quick position for an emergency: a recent cached fix first, then a short live fix.
async function quickPosition(): Promise<Point | null> {
  try {
    let permission = await Location.getForegroundPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) return null;
    const recent = await Location.getLastKnownPositionAsync({ maxAge: 60_000 }).catch(() => null);
    if (recent) return { lat: recent.coords.latitude, lng: recent.coords.longitude };
    const fix = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8000)),
    ]);
    if (fix) return { lat: fix.coords.latitude, lng: fix.coords.longitude };
    const older = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60_000 }).catch(() => null);
    return older ? { lat: older.coords.latitude, lng: older.coords.longitude } : null;
  } catch {
    return null;
  }
}

// Supabase calls here must never block an emergency action for long.
function withTimeout<T>(request: PromiseLike<T>, ms: number): Promise<T | null> {
  return Promise.race([Promise.resolve(request), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]).catch(
    () => null,
  );
}

// Live tracking link for this ride, or '' when it cannot be made (offline, website not set).
async function liveLink(rideId: string): Promise<string> {
  const result = await withTimeout(supabase.rpc('create_ride_share', { p_ride_id: rideId }), 8000);
  const token = result && !result.error && typeof result.data === 'string' ? result.data : '';
  return token ? trackUrl(token) : '';
}

// Sends the SOS to the MTUK admin desk. Pressing again updates the same alert's location.
async function alertMtuk(rideId: string, point: Point | null): Promise<boolean> {
  const result = await withTimeout(
    supabase.rpc('raise_sos', { p_ride_id: rideId, p_lat: point?.lat ?? null, p_lng: point?.lng ?? null }),
    10000,
  );
  return Boolean(result && !result.error);
}

function mapsLink(point: Point) {
  return `https://maps.google.com/?q=${point.lat.toFixed(6)},${point.lng.toFixed(6)}`;
}

export type SafetyRole = 'passenger' | 'driver';

// The text that goes to family / helpers. Written in the app's language.
function tripMessage(ride: Ride, role: SafetyRole, point: Point | null, sos: boolean, link = '') {
  const lines = [
    sos
      ? role === 'driver'
        ? tr('SOS! I need help. I am an MTUK e-rickshaw captain on a trip.')
        : tr('SOS! I need help. I am on an MTUK e-rickshaw ride.')
      : role === 'driver'
        ? tr('I am on an MTUK e-rickshaw trip.')
        : tr('I am on an MTUK e-rickshaw ride.'),
  ];
  if (link) lines.push(tr('Live tracking: {link}', { link }));
  lines.push(point ? tr('My location now: {link}', { link: mapsLink(point) }) : tr('Location not available.'));
  if (role === 'passenger') {
    if (ride.driverName) lines.push(tr('Driver: {name}', { name: ride.driverName }));
    if (ride.vehicleNumber) lines.push(tr('E-rickshaw number: {plate}', { plate: ride.vehicleNumber }));
    if (ride.driverPhone) lines.push(tr('Driver phone: {phone}', { phone: formatPhone(ride.driverPhone) }));
  } else {
    lines.push(tr('Passenger: {name}', { name: ride.passengerName }));
  }
  lines.push(tr('From: {place}', { place: ride.pickup }), tr('To: {place}', { place: ride.drop }));
  if (!sos) lines.push(tr('Fare: {a}', { a: fareLabel(ride) }));
  lines.push(tr('Sent from MTUK Nagar Ride'));
  return lines.join('\n');
}

function dial(number: string) {
  Linking.openURL(`tel:${number.replace(/[^\d+]/g, '')}`).catch(() => {});
}

function sendSms(phone: string, body: string) {
  // Android takes "?body=", iOS takes "&body=".
  const separator = Platform.OS === 'ios' ? '&' : '?';
  return Linking.openURL(`sms:${phone.replace(/[^\d+]/g, '')}${separator}body=${encodeURIComponent(body)}`);
}

// Red SOS button + "Share trip" button, shown on the live trip screens of both apps.
export function SafetyBar({ ride, role }: { ride: Ride; role: SafetyRole }) {
  const { t } = useLang();
  const [sosOpen, setSosOpen] = useState(false);
  const [sharing, setSharing] = useState(false);

  async function shareTrip() {
    if (sharing) return;
    setSharing(true);
    const [point, link] = await Promise.all([quickPosition(), liveLink(ride.id)]);
    setSharing(false);
    Share.share({ message: tripMessage(ride, role, point, false, link) }).catch(() => {});
  }

  return (
    <Surface style={{ marginBottom: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Ionicons name="shield-checkmark" size={18} color={colors.green} />
        <AppText weight="bold" style={{ flex: 1 }}>
          Safety tools
        </AppText>
      </View>
      <AppText size={12} color={colors.muted}>
        Share your trip with family. In danger, press SOS.
      </AppText>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Emergency help')}
          onPress={() => setSosOpen(true)}
          style={({ pressed }) => ({
            flex: 1,
            height: 52,
            borderRadius: 16,
            backgroundColor: colors.danger,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <Ionicons name="warning" size={20} color="#FFFFFF" />
          <AppText size={17} weight="extra" color="#FFFFFF">
            SOS
          </AppText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => void shareTrip()}
          disabled={sharing}
          style={({ pressed }) => ({
            flex: 1.4,
            height: 52,
            borderRadius: 16,
            borderWidth: 1.5,
            borderColor: colors.green,
            backgroundColor: colors.mint,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
            opacity: pressed || sharing ? 0.8 : 1,
          })}
        >
          {sharing ? (
            <ActivityIndicator size="small" color={colors.greenDark} />
          ) : (
            <Ionicons name="share-social" size={18} color={colors.greenDark} />
          )}
          <AppText weight="bold" color={colors.greenDark}>
            Share trip
          </AppText>
        </Pressable>
      </View>
      {/* Mounted fresh on every open, so a contact saved in Profile meanwhile shows up. */}
      {sosOpen ? <SosSheet visible onClose={() => setSosOpen(false)} ride={ride} role={role} /> : null}
    </Surface>
  );
}

function SosSheet({
  visible,
  onClose,
  ride,
  role,
}: {
  visible: boolean;
  onClose: () => void;
  ride: Ride;
  role: SafetyRole;
}) {
  const { t } = useLang();
  const insets = useSafeAreaInsets();
  const { contact, save } = useEmergencyContact();
  const [point, setPoint] = useState<Point | null>(null);
  // The sheet mounts fresh on every open, so these start clean each time.
  const [locating, setLocating] = useState(true);
  const [link, setLink] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState('');
  const [desk, setDesk] = useState<'idle' | 'sending' | 'sent' | 'failed'>('idle');

  // Start getting the location and the live link as soon as the sheet opens, so messages are
  // ready to send.
  useEffect(() => {
    if (!visible) return;
    let active = true;
    quickPosition().then((value) => {
      if (!active) return;
      setPoint(value);
      setLocating(false);
    });
    liveLink(ride.id).then((value) => {
      if (active) setLink(value);
    });
    return () => {
      active = false;
    };
  }, [visible, ride.id]);

  const message = tripMessage(ride, role, point, true, link);

  // Every emergency action also alerts the MTUK desk (once; the server merges repeats).
  async function notifyDesk() {
    if (desk === 'sending' || desk === 'sent') return;
    setDesk('sending');
    const here = point ?? (await quickPosition());
    setDesk((await alertMtuk(ride.id, here)) ? 'sent' : 'failed');
  }

  function emergency(action: () => void) {
    action();
    void notifyDesk();
  }

  async function smsContact() {
    if (!contact) return;
    try {
      await sendSms(contact.phone, message);
    } catch {
      setError(t('Could not open SMS.'));
    }
  }

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: colors.paper,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            maxHeight: '92%',
            ...shadow,
          }}
        >
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 20, paddingBottom: Math.max(insets.bottom, 16) + 8, gap: 10 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
              <View
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: 22,
                  backgroundColor: colors.dangerSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="warning" size={22} color={colors.danger} />
              </View>
              <AppText size={22} weight="extra" style={{ flex: 1 }}>
                Emergency help
              </AppText>
            </View>
            <AppText size={13} color={colors.inkSoft}>
              Stay calm. Choose what you need. Your location is added to every message.
            </AppText>
            {locating ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <ActivityIndicator size="small" color={colors.green} />
                <AppText size={12} color={colors.muted}>
                  Getting your location…
                </AppText>
              </View>
            ) : null}
            {error ? (
              <AppText size={13} weight="bold" color={colors.danger}>
                {error}
              </AppText>
            ) : null}

            {desk === 'sent' ? (
              <View
                accessibilityLiveRegion="polite"
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.mint, borderRadius: 14, padding: 12 }}
              >
                <Ionicons name="checkmark-circle" size={22} color={colors.green} />
                <AppText size={13} weight="bold" color={colors.greenDark} style={{ flex: 1 }}>
                  MTUK team has your SOS and location. Stay on the line if you call.
                </AppText>
              </View>
            ) : (
              <SosOption
                icon="megaphone"
                tone="danger"
                title={desk === 'sending' ? t('Alerting MTUK team…') : t('Alert MTUK team')}
                detail={desk === 'failed' ? t('Could not reach MTUK. Check internet and tap again.') : t('They see your location on their screen right away')}
                onPress={() => void notifyDesk()}
              />
            )}

            <SosOption icon="call" tone="danger" title={t('Call Police (112)')} onPress={() => emergency(() => dial('112'))} />

            {contact ? (
              <>
                <SosOption
                  icon="chatbubble-ellipses"
                  tone="danger"
                  title={t('Send SOS to {name}', { name: contact.name })}
                  detail={t('SMS with your live location')}
                  onPress={() => emergency(() => void smsContact())}
                />
                <SosOption
                  icon="call-outline"
                  title={t('Call {name}', { name: contact.name })}
                  detail={formatPhone(contact.phone)}
                  onPress={() => emergency(() => dial(contact.phone))}
                />
              </>
            ) : adding ? (
              <ContactForm
                onSave={async (next) => {
                  await save(next);
                  setAdding(false);
                }}
                onCancel={() => setAdding(false)}
              />
            ) : (
              <SosOption
                icon="person-add"
                title={t('Add an emergency contact')}
                detail={t('Family or a friend who gets your SOS')}
                onPress={() => setAdding(true)}
              />
            )}

            <SosOption
              icon="share-social"
              title={t('Share location on WhatsApp / SMS')}
              detail={t('Pick any app or person')}
              onPress={() => emergency(() => void Share.share({ message }).catch(() => {}))}
            />
            {HELPLINE ? (
              <SosOption icon="headset" title={t('Call MTUK helpline')} detail={HELPLINE} onPress={() => emergency(() => dial(HELPLINE))} />
            ) : null}
            <SosOption icon="medkit" title={t('Ambulance (108)')} onPress={() => emergency(() => dial('108'))} />
            <SosOption icon="woman" title={t('Women helpline (1091)')} onPress={() => emergency(() => dial('1091'))} />

            <View style={{ marginTop: 4 }}>
              <Button label="Close" variant="secondary" onPress={onClose} />
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function SosOption({
  icon,
  title,
  detail,
  tone,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  detail?: string;
  tone?: 'danger';
  onPress: () => void;
}) {
  const danger = tone === 'danger';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 60,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: danger ? colors.danger : colors.line,
        backgroundColor: danger ? colors.dangerSoft : colors.white,
        paddingHorizontal: 14,
        paddingVertical: 10,
        opacity: pressed ? 0.8 : 1,
      })}
    >
      <Ionicons name={icon} size={22} color={danger ? colors.danger : colors.navy} />
      <View style={{ flex: 1 }}>
        <AppText weight="bold" color={danger ? colors.danger : colors.ink}>
          {title}
        </AppText>
        {detail ? (
          <AppText size={12} color={colors.muted}>
            {detail}
          </AppText>
        ) : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={danger ? colors.danger : colors.muted} />
    </Pressable>
  );
}

function ContactForm({
  initial,
  onSave,
  onCancel,
}: {
  initial?: EmergencyContact | null;
  onSave: (contact: EmergencyContact) => void | Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useLang();
  const [name, setName] = useState(initial?.name ?? '');
  const [phone, setPhone] = useState(initial ? normalizePhone(initial.phone) : '');
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});

  function submit() {
    const next: typeof errors = {};
    if (name.trim().length < 2) next.name = t('Enter a name.');
    if (normalizePhone(phone).length !== 10) next.phone = t('Enter a 10-digit mobile number.');
    setErrors(next);
    if (next.name || next.phone) return;
    void onSave({ name: name.trim(), phone: `+91${normalizePhone(phone)}` });
  }

  return (
    <View style={{ backgroundColor: colors.white, borderRadius: 16, borderWidth: 1, borderColor: colors.line, padding: 14 }}>
      <Field
        label="Name"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Papa, Ammi, Bhai"
        autoCapitalize="words"
        error={errors.name}
      />
      <Field
        label="Mobile number"
        value={phone}
        onChangeText={setPhone}
        placeholder="98765 43210"
        keyboardType="phone-pad"
        prefix="+91"
        maxLength={14}
        error={errors.phone}
      />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {onCancel ? (
          <View style={{ flex: 1 }}>
            <Button label="Cancel" variant="secondary" onPress={onCancel} />
          </View>
        ) : null}
        <View style={{ flex: 1.4 }}>
          <Button label="Save" onPress={submit} />
        </View>
      </View>
    </View>
  );
}

// Profile card (both apps): add, change or remove the emergency contact.
// Pass `state` to share one emergency-contact state with other cards on the same screen.
export function EmergencyContactCard({ state }: { state?: ReturnType<typeof useEmergencyContact> } = {}) {
  const own = useEmergencyContact();
  const { contact, loaded, save, remove } = state ?? own;
  const [editing, setEditing] = useState(false);
  if (!loaded) return null;

  return (
    <View style={{ marginBottom: 12 }}>
      <AppText size={12} weight="bold" color={colors.muted} style={{ letterSpacing: 0.8, marginBottom: 10 }}>
        EMERGENCY CONTACT
      </AppText>
      {editing || !contact ? (
        editing ? (
          <ContactForm
            initial={contact}
            onSave={async (next) => {
              await save(next);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => setEditing(true)}
            style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}
          >
            <Surface style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
              <View
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 14,
                  backgroundColor: colors.dangerSoft,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Ionicons name="person-add" size={20} color={colors.danger} />
              </View>
              <View style={{ flex: 1 }}>
                <AppText weight="bold">Add an emergency contact</AppText>
                <AppText size={12} color={colors.muted}>
                  This person gets your SOS message with your location. Kept only on this phone.
                </AppText>
              </View>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Surface>
          </Pressable>
        )
      ) : (
        <Surface style={{ gap: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Ionicons name="shield-checkmark" size={22} color={colors.green} />
            <View style={{ flex: 1 }}>
              <AppText weight="bold">{contact.name}</AppText>
              <AppText size={13} color={colors.muted}>
                {formatPhone(contact.phone)}
              </AppText>
            </View>
          </View>
          <AppText size={12} color={colors.muted}>
            This person gets your SOS message with your location. Kept only on this phone.
          </AppText>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Button label="Remove" variant="danger" onPress={() => void remove()} />
            </View>
            <View style={{ flex: 1 }}>
              <Button label="Edit" variant="secondary" onPress={() => setEditing(true)} />
            </View>
          </View>
        </Surface>
      )}
    </View>
  );
}
