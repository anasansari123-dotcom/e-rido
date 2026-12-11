import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';

import {
  checkPickedFile,
  submitPartnerApplication,
  validatePartnerForm,
  type FieldErrors,
  type PartnerForm,
  type PickedFile,
} from '../src/partner-application';
import { useStore } from '../src/store';
import { colors } from '../src/theme';
import { AppText, Banner, Button, Field, Page, ScreenHeader, Surface } from '../src/ui';

type PhotoKey = 'selfie' | 'idDoc' | 'aadhaarBack' | 'license' | 'photo';

// Compressed so a phone camera photo stays well under the 5 MB bucket limit.
const PICK_OPTIONS: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6 };

function toPicked(asset: ImagePicker.ImagePickerAsset): PickedFile {
  return { uri: asset.uri, mimeType: asset.mimeType ?? 'image/jpeg', size: asset.fileSize ?? null };
}

function SectionTitle({ step, title, body, color }: { step: string; title: string; body?: string; color: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', marginTop: 8, marginBottom: 12 }}>
      <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: color, alignItems: 'center', justifyContent: 'center' }}>
        <AppText weight="extra" color="#FFFFFF" size={14}>
          {step}
        </AppText>
      </View>
      <View style={{ flex: 1 }}>
        <AppText size={17} weight="extra">
          {title}
        </AppText>
        {body ? (
          <AppText size={12} color={colors.muted} style={{ marginTop: 2 }}>
            {body}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

function PhotoSlot({
  label,
  hint,
  file,
  error,
  cameraOnly,
  onPick,
  onClear,
}: {
  label: string;
  hint?: string;
  file: PickedFile | null;
  error?: string;
  cameraOnly?: boolean;
  onPick: (source: 'camera' | 'gallery') => void;
  onClear: () => void;
}) {
  return (
    <View
      style={{
        backgroundColor: colors.white,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: error ? colors.danger : colors.line,
        padding: 12,
        marginBottom: 12,
      }}
    >
      <AppText size={13} weight="semibold" color={colors.inkSoft}>
        {label}
      </AppText>
      {hint ? (
        <AppText size={12} color={colors.muted} style={{ marginTop: 2 }}>
          {hint}
        </AppText>
      ) : null}
      {file ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 10 }}>
          <Image source={{ uri: file.uri }} style={{ width: 72, height: 72, borderRadius: 12, backgroundColor: colors.paper }} />
          <View style={{ flex: 1, gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="checkmark-circle" size={16} color={colors.green} />
              <AppText size={13} weight="bold" color={colors.green}>
                Added
              </AppText>
            </View>
            {cameraOnly ? (
              <Pressable accessibilityRole="button" onPress={() => onPick('camera')} hitSlop={6}>
                <AppText size={13} weight="bold" color={colors.navy}>
                  Retake
                </AppText>
              </Pressable>
            ) : (
              <Pressable accessibilityRole="button" onPress={onClear} hitSlop={6}>
                <AppText size={13} weight="bold" color={colors.danger}>
                  Remove and choose again
                </AppText>
              </Pressable>
            )}
          </View>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => onPick('camera')}
            style={({ pressed }) => ({
              flex: 1,
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              backgroundColor: colors.mint,
              borderRadius: 12,
              paddingVertical: 10,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <Ionicons name="camera-outline" size={18} color={colors.green} />
            <AppText size={13} weight="bold" color={colors.green}>
              {cameraOnly ? 'Take live photo' : 'Camera'}
            </AppText>
          </Pressable>
          {cameraOnly ? null : (
            <Pressable
              accessibilityRole="button"
              onPress={() => onPick('gallery')}
              style={({ pressed }) => ({
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                backgroundColor: colors.blueSoft,
                borderRadius: 12,
                paddingVertical: 10,
                opacity: pressed ? 0.85 : 1,
              })}
            >
              <Ionicons name="images-outline" size={18} color={colors.navy} />
              <AppText size={13} weight="bold" color={colors.navy}>
                Gallery
              </AppText>
            </Pressable>
          )}
        </View>
      )}
      {error ? (
        <AppText size={12} color={colors.danger} style={{ marginTop: 8 }}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

export default function PartnerApplyScreen() {
  const router = useRouter();
  const { user } = useStore();
  // A signed-in captain (completing KYC from home) already has an app login.
  const signedIn = Boolean(user && user.role === 'driver');

  const [form, setForm] = useState<PartnerForm>(() => ({
    name: signedIn ? (user?.name ?? '') : '',
    phone: signedIn ? (user?.phone ?? '') : '',
    email: signedIn ? (user?.email ?? '') : '',
    password: '',
    address: '',
    city: '',
    pincode: '',
    aadhaarNumber: '',
    licenseNumber: '',
    licenseExpiry: '',
    vehicleNumber: signedIn ? (user?.vehicleNumber ?? '') : '',
    vehicleModel: signedIn ? (user?.vehicleModel || 'E-Rickshaw') : 'E-Rickshaw',
    message: '',
    consent: false,
    selfie: null,
    idDoc: null,
    aadhaarBack: null,
    license: null,
    photo: null,
  }));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<{ accountCreated: boolean } | null>(null);

  function set<K extends keyof PartnerForm>(key: K, value: PartnerForm[K]) {
    setForm((current) => ({ ...current, [key]: value }));
    setErrors((current) => (current[key] ? { ...current, [key]: undefined } : current));
  }

  async function pick(key: PhotoKey, label: string, source: 'camera' | 'gallery') {
    try {
      if (source === 'camera') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          Alert.alert('Camera permission needed', 'Allow camera access in your phone settings to take the photo.');
          return;
        }
      }
      const result =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({
              ...PICK_OPTIONS,
              cameraType: key === 'selfie' ? ImagePicker.CameraType.front : ImagePicker.CameraType.back,
            })
          : await ImagePicker.launchImageLibraryAsync(PICK_OPTIONS);
      if (result.canceled || !result.assets?.[0]) return;
      const file = toPicked(result.assets[0]);
      const problem = checkPickedFile(file, label);
      if (problem) {
        setErrors((current) => ({ ...current, [key]: problem }));
        return;
      }
      set(key, file);
    } catch {
      Alert.alert('Could not open the camera', 'Please try again.');
    }
  }

  async function submit() {
    const found = validatePartnerForm(form, !signedIn);
    setErrors(found);
    const first = Object.values(found).find(Boolean);
    if (first) {
      setFormError(first);
      Alert.alert('Check the form', first);
      return;
    }
    setFormError('');
    setSubmitting(true);
    const result = await submitPartnerApplication(form, signedIn);
    setSubmitting(false);
    if (!result.ok) {
      setFormError(result.error);
      Alert.alert('Could not submit', result.error);
      return;
    }
    setDone({ accountCreated: result.accountCreated });
  }

  if (done) {
    return (
      <Page bottomInset>
        <View style={{ alignItems: 'center', marginTop: 48, gap: 14 }}>
          <View style={{ width: 80, height: 80, borderRadius: 26, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="checkmark-circle" size={46} color={colors.green} />
          </View>
          <AppText size={22} weight="extra" center>
            Application submitted
          </AppText>
          <AppText center color={colors.muted}>
            MTUK will verify your details and live photo, usually within 24–48 hours. Pickup unlocks after approval.
          </AppText>
          {signedIn ? null : (
            <AppText center size={13} color={colors.inkSoft}>
              {done.accountCreated
                ? `Sign in with ${form.email.trim().toLowerCase()} and the password you just set to see your status.`
                : 'If you already had an MTUK account with this email, sign in with your old password.'}
            </AppText>
          )}
        </View>
        <View style={{ marginTop: 28 }}>
          {signedIn ? (
            <Button label="Back to home" onPress={() => router.replace('/driver')} />
          ) : (
            <Button label="Go to sign in" onPress={() => router.replace({ pathname: '/login', params: { role: 'driver' } })} />
          )}
        </View>
      </Page>
    );
  }

  return (
    <Page bottomInset>
      <ScreenHeader
        title="Become a captain"
        subtitle="Fill your details. MTUK verifies them before you can take rides."
        fallback={signedIn ? '/driver' : '/welcome'}
      />
      {formError ? <Banner message={formError} /> : null}

      <SectionTitle step="1" title="Personal details" color={colors.green} />
      <Field label="Full name (as on Aadhaar)" value={form.name} onChangeText={(v) => set('name', v)} placeholder="Ravi Kumar" autoCapitalize="words" error={errors.name} />
      <Field label="Mobile number" value={form.phone} onChangeText={(v) => set('phone', v)} placeholder="98765 43210" keyboardType="phone-pad" prefix="+91" maxLength={14} error={errors.phone} />
      <Field label="Email" value={form.email} onChangeText={(v) => set('email', v)} placeholder="you@email.com" keyboardType="email-address" error={errors.email} />
      <Field label="Full address" value={form.address} onChangeText={(v) => set('address', v)} placeholder="House no., street, area, landmark" autoCapitalize="sentences" maxLength={300} error={errors.address} />
      <Field label="City / nagar" value={form.city} onChangeText={(v) => set('city', v)} placeholder="Which nagar do you drive in?" autoCapitalize="words" error={errors.city} />
      <Field label="Pincode" value={form.pincode} onChangeText={(v) => set('pincode', v.replace(/\D/g, '').slice(0, 6))} placeholder="110001" keyboardType="number-pad" maxLength={6} error={errors.pincode} />

      {signedIn ? null : (
        <>
          <SectionTitle step="2" title="App password" body="After approval, sign in to MTUK Captain with this email and password." color={colors.blue} />
          <Field label="Create app password" value={form.password} onChangeText={(v) => set('password', v)} placeholder="At least 6 characters" secure error={errors.password} />
        </>
      )}

      <SectionTitle step={signedIn ? '2' : '3'} title="Aadhaar card" body="Card photos are optional but speed up verification. Keep all four corners visible." color={colors.navy} />
      <Field
        label="Aadhaar number (only the last 4 digits are stored)"
        value={form.aadhaarNumber}
        onChangeText={(v) => set('aadhaarNumber', v.replace(/[^\d ]/g, '').slice(0, 14))}
        placeholder="1234 5678 9012"
        keyboardType="number-pad"
        maxLength={14}
        error={errors.aadhaarNumber}
      />
      <PhotoSlot label="Aadhaar card – front (optional)" file={form.idDoc} error={errors.idDoc} onPick={(s) => pick('idDoc', 'Aadhaar front', s)} onClear={() => set('idDoc', null)} />
      <PhotoSlot label="Aadhaar card – back (optional)" file={form.aadhaarBack} error={errors.aadhaarBack} onPick={(s) => pick('aadhaarBack', 'Aadhaar back', s)} onClear={() => set('aadhaarBack', null)} />

      <SectionTitle step={signedIn ? '3' : '4'} title="Licence and e-rickshaw" color={colors.gold} />
      <Field label="Driving licence number" value={form.licenseNumber} onChangeText={(v) => set('licenseNumber', v)} placeholder="UP14 20190012345" autoCapitalize="characters" error={errors.licenseNumber} />
      <Field label="Licence valid till (DD/MM/YYYY)" value={form.licenseExpiry} onChangeText={(v) => set('licenseExpiry', v.replace(/[^\d/]/g, '').slice(0, 10))} placeholder="31/12/2030" keyboardType="numbers-and-punctuation" maxLength={10} error={errors.licenseExpiry} />
      <Field label="Vehicle registration number" value={form.vehicleNumber} onChangeText={(v) => set('vehicleNumber', v)} placeholder="UP14 ER 4821" autoCapitalize="characters" error={errors.vehicleNumber} />
      <Field label="Vehicle model" value={form.vehicleModel} onChangeText={(v) => set('vehicleModel', v)} placeholder="E-Rickshaw" autoCapitalize="words" error={errors.vehicleModel} />
      <PhotoSlot label="Driving licence photo (optional)" file={form.license} error={errors.license} onPick={(s) => pick('license', 'Driving licence', s)} onClear={() => set('license', null)} />
      <PhotoSlot label="Vehicle photo (optional)" hint="Full e-rickshaw with the number plate visible." file={form.photo} error={errors.photo} onPick={(s) => pick('photo', 'Vehicle photo', s)} onClear={() => set('photo', null)} />

      <SectionTitle step={signedIn ? '4' : '5'} title="Live photo (required)" body="Take a selfie now with the front camera. The admin uses it to verify you. Gallery photos are not accepted." color={colors.green} />
      <PhotoSlot label="Your live selfie" file={form.selfie} error={errors.selfie} cameraOnly onPick={() => pick('selfie', 'Live photo', 'camera')} onClear={() => set('selfie', null)} />

      <Field label="Anything we should know? (optional)" value={form.message} onChangeText={(v) => set('message', v)} placeholder="Shift timing, another vehicle, preferred stand" autoCapitalize="sentences" maxLength={500} />

      <Surface style={{ marginBottom: 16 }}>
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: form.consent }}
          onPress={() => set('consent', !form.consent)}
          style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}
        >
          <Ionicons
            name={form.consent ? 'checkbox' : 'square-outline'}
            size={22}
            color={errors.consent ? colors.danger : form.consent ? colors.green : colors.muted}
          />
          <AppText size={13} color={colors.inkSoft} style={{ flex: 1 }}>
            I confirm that the details and documents are mine and genuine. I agree that MTUK Nagar Ride may verify them for onboarding. False documents lead to permanent rejection.
          </AppText>
        </Pressable>
      </Surface>

      <Button label={submitting ? 'Uploading documents…' : 'Submit for verification'} onPress={submit} loading={submitting} disabled={submitting} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12 }}>
        <Ionicons name="lock-closed-outline" size={13} color={colors.muted} />
        <AppText size={12} color={colors.muted}>
          Documents are stored privately and seen only by MTUK admins.
        </AppText>
      </View>
    </Page>
  );
}
