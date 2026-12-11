import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { useRouter } from 'expo-router';

import { supabase } from '../utils/supabase';
import { isCaptainApp } from './app-variant';
import { colors } from './theme';
import { AppText } from './ui';
import { openBecomePartner } from './website';

export type PartnerApplicationStatus = {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  note: string;
  created_at: string;
  reviewed_at: string | null;
  messages: { id: number; body: string; created_at: string }[];
};

// Reads the signed-in driver's latest website application (status, rejection reason,
// messages from the admin). Returns null when no application exists for this account.
async function fetchPartnerApplication() {
  const { data, error } = await supabase.rpc('my_partner_application');
  // If the KYC SQL is not installed yet the card falls back to "complete your KYC".
  return error ? null : ((data as PartnerApplicationStatus | null) ?? null);
}

export function usePartnerApplication(enabled: boolean) {
  const [data, setData] = useState<PartnerApplicationStatus | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    fetchPartnerApplication().then((result) => {
      if (!alive) return;
      setData(result);
      setLoaded(true);
    });
    return () => {
      alive = false;
    };
  }, [enabled]);

  const reload = useCallback(async () => {
    const result = await fetchPartnerApplication();
    setData(result);
    setLoaded(true);
  }, []);

  return { application: data, loaded, reload };
}

function shortDate(value: string) {
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export function PartnerStatusCard({ application, loaded }: { application: PartnerApplicationStatus | null; loaded: boolean }) {
  const router = useRouter();
  if (!loaded) return null;

  const meta = !application
    ? {
        icon: 'document-text-outline' as const,
        tone: colors.navy,
        bg: colors.blueSoft,
        title: 'Complete your partner KYC',
        body: isCaptainApp
          ? 'Fill the partner form and take a live photo. Pickup unlocks after admin approval.'
          : 'Submit Aadhaar, PAN, licence, RC and a live photo on the MTUK website. Pickup unlocks after admin approval.',
        action: 'Open partner form',
      }
    : application.status === 'rejected'
      ? {
          icon: 'close-circle-outline' as const,
          tone: colors.danger,
          bg: colors.dangerSoft,
          title: 'Application not approved',
          body: application.note || 'Your documents could not be verified.',
          action: 'Apply again',
        }
      : application.status === 'pending'
        ? {
            icon: 'time-outline' as const,
            tone: colors.goldDark,
            bg: colors.goldSoft,
            title: 'Documents in review',
            body: `Submitted ${shortDate(application.created_at)}. MTUK usually verifies within 24–48 hours.`,
            action: null,
          }
        : {
            icon: 'checkmark-circle-outline' as const,
            tone: colors.green,
            bg: colors.mint,
            title: 'Approved',
            body: 'Pull down to refresh and go online.',
            action: null,
          };

  return (
    <View style={{ backgroundColor: meta.bg, borderRadius: 18, padding: 14, marginBottom: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
        <Ionicons name={meta.icon} size={22} color={meta.tone} />
        <View style={{ flex: 1 }}>
          <AppText weight="extra" color={meta.tone}>
            {meta.title}
          </AppText>
          <AppText size={13} color={colors.inkSoft} style={{ marginTop: 3 }}>
            {meta.body}
          </AppText>
        </View>
      </View>

      {application && application.messages.length > 0 ? (
        <View style={{ backgroundColor: colors.white, borderRadius: 14, padding: 12, gap: 10 }}>
          <AppText size={12} weight="bold" color={colors.muted}>
            MESSAGES FROM MTUK
          </AppText>
          {application.messages.slice(0, 3).map((message) => (
            <View key={message.id}>
              <AppText size={14}>{message.body}</AppText>
              <AppText size={11} color={colors.muted} style={{ marginTop: 2 }}>
                {shortDate(message.created_at)}
              </AppText>
            </View>
          ))}
        </View>
      ) : null}

      {meta.action ? (
        <Pressable
          accessibilityRole="button"
          // Captain app: fill the form inside the app. Combined app: website, as before.
          onPress={isCaptainApp ? () => router.push('/partner-apply') : openBecomePartner}
          style={({ pressed }) => ({
            alignSelf: 'flex-start',
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: meta.tone,
            borderRadius: 999,
            paddingHorizontal: 14,
            paddingVertical: 8,
            opacity: pressed ? 0.85 : 1,
          })}
        >
          <AppText size={13} weight="bold" color="#FFFFFF">
            {meta.action}
          </AppText>
          <Ionicons name={isCaptainApp ? 'chevron-forward' : 'open-outline'} size={14} color="#FFFFFF" />
        </Pressable>
      ) : null}
    </View>
  );
}
