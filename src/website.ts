import { Alert, Linking } from 'react-native';

// Public MTUK website (the Next.js site). Driver / partner sign-ups happen there, not in the app.
const WEBSITE_URL = (process.env.EXPO_PUBLIC_WEBSITE_URL || 'https://www.mtuk.in').trim().replace(/\/+$/, '');

export const PARTNER_URL = WEBSITE_URL ? `${WEBSITE_URL}/partner` : '';

// Public live-tracking page for a shared trip (see the admin site's /track/[token] page).
export function trackUrl(token: string) {
  return WEBSITE_URL ? `${WEBSITE_URL}/track/${token}` : '';
}

export async function openBecomePartner() {
  if (!PARTNER_URL) {
    Alert.alert('Not available', 'The partner sign-up link is not set up yet. Please try again later.');
    return;
  }
  try {
    await Linking.openURL(PARTNER_URL);
  } catch {
    Alert.alert('Could not open the website', `Please visit ${PARTNER_URL} in your browser.`);
  }
}

// MTUK support, same as the website footer (mtuk-nagar-ride-admin/src/lib/site.ts).
export const SUPPORT = {
  phone: '+918979869805',
  phoneLabel: '+91 89798 69805',
  email: 'mtukride@gmail.com',
  whatsapp: `https://wa.me/918979869805?text=${encodeURIComponent('Hi MTUK Nagar Ride, I have a question.')}`,
};

export function websiteUrl(path: string) {
  return WEBSITE_URL ? `${WEBSITE_URL}${path}` : '';
}

export async function openLink(url: string) {
  if (!url) return;
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('Could not open the link', url);
  }
}
