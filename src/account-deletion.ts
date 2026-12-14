import { Alert, Platform } from 'react-native';

import { tr } from './i18n';
import { openLink, SUPPORT } from './website';
import { supabase } from '../utils/supabase';

// In-app account deletion (required by Google Play for apps with sign-up).
// Sends a deletion request to MTUK (request_account_deletion, backend/sql/account-deletion.sql),
// then signs the user out. If that function is not set up yet, it opens a ready-made email instead.
async function sendRequest(email: string | undefined, onDone: () => void) {
  const { error } = await supabase.rpc('request_account_deletion', { p_reason: null });
  if (!error) {
    Alert.alert(
      tr('Deletion requested'),
      tr('Your account and personal data will be deleted within 30 days. You have been logged out.'),
    );
    onDone();
    return;
  }
  const subject = encodeURIComponent('Delete my account');
  const body = encodeURIComponent(
    `Please delete my MTUK account and its personal data.\n\nRegistered email: ${email ?? ''}\n`,
  );
  await openLink(`mailto:${SUPPORT.email}?subject=${subject}&body=${body}`);
}

export function confirmDeleteAccount(email: string | undefined, onDone: () => void) {
  const title = tr('Delete your account?');
  const message = tr(
    'Your profile, ride history and personal data will be permanently deleted within 30 days. Some ride and payment records may be kept where the law requires it. This cannot be undone.',
  );
  const run = () => {
    void sendRequest(email, onDone).catch(() => {
      Alert.alert(tr('Something went wrong'), tr('Please try again, or email us at') + ` ${SUPPORT.email}`);
    });
  };
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${message}`)) run();
    return;
  }
  Alert.alert(title, message, [
    { text: tr('Cancel'), style: 'cancel' },
    { text: tr('Delete account'), style: 'destructive', onPress: run },
  ]);
}
