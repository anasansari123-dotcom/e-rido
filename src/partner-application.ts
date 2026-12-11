import { NO_INTERNET_MESSAGE } from '../utils/api';
import { supabase } from '../utils/supabase';

// In-app version of the website's partner (captain) application
// (mtuk-nagar-ride-admin/src/lib/public-actions.ts -> submitPartnerApplication). It uses the same
// Supabase functions, storage bucket and file names, so the application lands in the same admin
// "Partners" list, where the admin verifies and approves it. Nothing on the server changes.

export type PickedFile = { uri: string; mimeType: string; size: number | null };

export type PartnerForm = {
  name: string;
  phone: string;
  email: string;
  password: string;
  address: string;
  city: string;
  pincode: string;
  aadhaarNumber: string;
  licenseNumber: string;
  licenseExpiry: string; // DD/MM/YYYY as typed
  vehicleNumber: string;
  vehicleModel: string;
  message: string;
  consent: boolean;
  selfie: PickedFile | null; // required, camera only
  idDoc: PickedFile | null; // Aadhaar front, optional
  aadhaarBack: PickedFile | null; // optional
  license: PickedFile | null; // optional
  photo: PickedFile | null; // vehicle photo, optional
};

export type FieldErrors = Partial<Record<keyof PartnerForm, string>>;

const MAX_BYTES = 5 * 1024 * 1024;
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const BUCKET = 'partner-documents';

export function phoneDigits(value: string) {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function todayIso() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// "31/12/2030" -> "2030-12-31", or null when it is not a real date.
export function parseExpiry(value: string): string | null {
  const match = value.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
  if (!match) return null;
  const [, d, m, y] = match;
  const day = Number(d);
  const month = Number(m);
  const year = Number(y);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

// Same rules as the website form (zod schema in public-actions.ts).
export function validatePartnerForm(form: PartnerForm, needsPassword: boolean): FieldErrors {
  const errors: FieldErrors = {};
  if (form.name.trim().length < 2) errors.name = 'Enter your full name.';
  if (!/^[6-9]\d{9}$/.test(phoneDigits(form.phone))) errors.phone = 'Enter a valid 10-digit mobile number.';
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim())) errors.email = 'Enter a valid email address.';
  if (needsPassword && form.password.length < 6) errors.password = 'Use at least 6 characters.';
  if (form.address.trim().length < 10) errors.address = 'Enter your full address.';
  if (form.city.trim().length < 2) errors.city = 'Enter the city or nagar you drive in.';
  if (!/^[1-9]\d{5}$/.test(form.pincode.replace(/\D/g, ''))) errors.pincode = 'Enter a valid 6-digit pincode.';
  if (!/^[2-9]\d{11}$/.test(form.aadhaarNumber.replace(/\D/g, ''))) {
    errors.aadhaarNumber = 'Enter a valid 12-digit Aadhaar number.';
  }
  if (form.licenseNumber.trim().length < 4) errors.licenseNumber = 'Enter your driving licence number.';
  const expiry = parseExpiry(form.licenseExpiry);
  if (!expiry) errors.licenseExpiry = 'Enter the date as DD/MM/YYYY.';
  else if (expiry < todayIso()) errors.licenseExpiry = 'Your driving licence has expired. Renew it before applying.';
  if (form.vehicleNumber.trim().length < 4) errors.vehicleNumber = 'Enter the vehicle registration number.';
  if (form.vehicleModel.trim().length < 2) errors.vehicleModel = 'Enter the vehicle model.';
  if (!form.selfie) errors.selfie = 'Take a live photo with your camera.';
  if (!form.consent) errors.consent = 'Confirm that your documents are genuine.';
  return errors;
}

export function checkPickedFile(file: PickedFile, label: string): string | null {
  if (file.size !== null && file.size > MAX_BYTES) return `${label} must be under 5 MB. Take the photo again.`;
  if (!IMAGE_TYPES.has(file.mimeType)) return `${label} must be a JPG, PNG or WebP photo.`;
  return null;
}

function extensionFor(mimeType: string) {
  if (mimeType === 'image/png') return 'png';
  if (mimeType === 'image/webp') return 'webp';
  return 'jpg';
}

function friendlyError(message: string | undefined, fallback: string) {
  if (!message) return fallback;
  if (/network request failed|failed to fetch|fetch failed/i.test(message)) return NO_INTERNET_MESSAGE;
  return message;
}

async function uploadFile(path: string, file: PickedFile) {
  const response = await fetch(file.uri);
  const body = await response.arrayBuffer();
  if (body.byteLength > MAX_BYTES) throw new Error('A photo is larger than 5 MB. Take it again.');
  const { error } = await supabase.storage.from(BUCKET).upload(path, body, {
    contentType: file.mimeType,
    upsert: false,
  });
  if (error) throw new Error(error.message);
}

export type SubmitResult = { ok: true; accountCreated: boolean } | { ok: false; error: string };

// signedIn: a captain who already has an app account (e.g. completing KYC from the home screen).
// The application is then linked to that account and no new account is created.
export async function submitPartnerApplication(form: PartnerForm, signedIn: boolean): Promise<SubmitResult> {
  const email = form.email.trim().toLowerCase();
  const phone = phoneDigits(form.phone);
  const vehicleNumber = form.vehicleNumber.trim().toUpperCase();
  const vehicleModel = form.vehicleModel.trim();
  const selfie = form.selfie;
  if (!selfie) return { ok: false, error: 'Take a live photo with your camera.' };

  try {
    // 1. Save the application (same checks as the website, done again on the server).
    const { data: applicationId, error: insertError } = await supabase.rpc('submit_partner_kyc', {
      p_name: form.name.trim(),
      p_phone: phone,
      p_email: email,
      p_city: form.city.trim(),
      p_address: form.address.trim(),
      p_pincode: form.pincode.replace(/\D/g, ''),
      p_dob: null,
      p_aadhaar_last4: form.aadhaarNumber.replace(/\D/g, '').slice(-4),
      p_pan_number: '',
      p_vehicle_number: vehicleNumber,
      p_vehicle_model: vehicleModel,
      p_license_number: form.licenseNumber.trim().toUpperCase(),
      p_license_expiry: parseExpiry(form.licenseExpiry),
      p_message: form.message.trim(),
    });
    if (insertError || !applicationId) {
      return { ok: false, error: friendlyError(insertError?.message, 'Could not submit the application.') };
    }

    // 2. Upload the photos into the application's private folder.
    const id = String(applicationId);
    const paths = { license: '', photo: '', id: '', aadhaar_back: '', selfie: `${id}/selfie.${extensionFor(selfie.mimeType)}` };
    const uploads: { path: string; file: PickedFile }[] = [{ path: paths.selfie, file: selfie }];
    const optional = [
      ['id', form.idDoc],
      ['aadhaar_back', form.aadhaarBack],
      ['license', form.license],
      ['photo', form.photo],
    ] as const;
    for (const [name, file] of optional) {
      if (!file) continue;
      const path = `${id}/${name}.${extensionFor(file.mimeType)}`;
      paths[name] = path;
      uploads.push({ path, file });
    }
    for (const item of uploads) {
      try {
        await uploadFile(item.path, item.file);
      } catch (error) {
        const message = error instanceof Error ? error.message : '';
        return {
          ok: false,
          error: /network/i.test(message)
            ? NO_INTERNET_MESSAGE
            : 'Your details were saved, but a photo did not upload. Please contact MTUK or try again with a different email.',
        };
      }
    }

    // 3. Attach the uploaded files to the application.
    const { error: attachError } = await supabase.rpc('attach_partner_kyc_documents', {
      p_id: id,
      p_license_path: paths.license,
      p_rc_path: '',
      p_photo_path: paths.photo,
      p_id_path: paths.id,
      p_aadhaar_back_path: paths.aadhaar_back,
      p_pan_path: '',
      p_selfie_path: paths.selfie,
    });
    if (attachError) {
      return { ok: false, error: friendlyError(attachError.message, 'Could not attach your documents.') };
    }

    if (signedIn) return { ok: true, accountCreated: false };

    // 4. Create the captain's app login, like the website does. Pickup stays locked until the
    //    admin approves the application.
    const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
      email,
      password: form.password,
      options: {
        data: {
          name: form.name.trim(),
          phone,
          role: 'driver',
          vehicle_number: vehicleNumber,
          vehicle_model: vehicleModel,
        },
      },
    });
    if (signUpError || !signUpData.user) return { ok: true, accountCreated: false };
    if (signUpData.session) {
      await supabase.from('providers').upsert(
        {
          id: signUpData.user.id,
          name: form.name.trim(),
          phone,
          email,
          vehicle_number: vehicleNumber,
          vehicle_model: vehicleModel,
        },
        { onConflict: 'id' },
      );
      // The captain signs in from the login screen; do not leave a half-known session behind.
      await supabase.auth.signOut().catch(() => {});
    }
    return { ok: true, accountCreated: true };
  } catch (error) {
    return { ok: false, error: friendlyError(error instanceof Error ? error.message : undefined, 'Something went wrong. Try again.') };
  }
}
