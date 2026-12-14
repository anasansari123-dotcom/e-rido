import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Share } from 'react-native';

import { confirmDeleteAccount } from '../../../src/account-deletion';
import { formatPhone, inr } from '../../../src/data';
import { LanguageCard } from '../../../src/language-picker';
import { FeedbackSheet } from '../../../src/ratings';
import {
  EditProfileSheet,
  MenuGroup,
  MenuRow,
  ProfileChecklist,
  ProfileFooter,
  ProfileHero,
  QuickActions,
} from '../../../src/profile-ui';
import { EmergencyContactCard, useEmergencyContact } from '../../../src/safety';
import { useStore } from '../../../src/store';
import { confirmAction, Page } from '../../../src/ui';
import { openBecomePartner, openLink, SUPPORT, websiteUrl } from '../../../src/website';

function shareApp() {
  Share.share({ message: `Book an e-rickshaw in your nagar with MTUK Nagar Ride: ${websiteUrl('/') || 'www.mtuk.in'}` }).catch(() => {});
}

export default function PassengerProfile() {
  const router = useRouter();
  const { user, logout, passengerRides, updateProfile } = useStore();
  // One shared state, so the checklist ticks as soon as the contact is saved in the card below.
  const emergency = useEmergencyContact();
  const [editing, setEditing] = useState(false);
  const [feedback, setFeedback] = useState(false);

  const stats = useMemo(() => {
    const done = passengerRides.filter((ride) => ride.status === 'completed');
    const spent = done.reduce((sum, ride) => sum + (Number(ride.fare) || 0), 0);
    const km = done.reduce((sum, ride) => sum + (Number(ride.distanceKm) || 0), 0);
    return [
      { value: String(done.length), label: 'Rides' },
      { value: inr(spent), label: 'Spent' },
      { value: `${Math.round(km)} km`, label: 'Travelled' },
    ];
  }, [passengerRides]);

  if (!user) return null;

  const confirmLogout = () => confirmAction('Log out?', 'You can sign in again any time with your email.', 'Log out', logout);

  return (
    <Page>
      <ProfileHero
        name={user.name}
        badge="Passenger"
        lines={[user.phone ? formatPhone(user.phone) : 'Mobile number not added', user.email]}
        stats={stats}
        onEdit={() => setEditing(true)}
      />

      <QuickActions
        actions={[
          { icon: 'time-outline', label: 'My rides', onPress: () => router.push('/passenger/rides') },
          { icon: 'logo-whatsapp', label: 'Help', tone: 'green', onPress: () => openLink(SUPPORT.whatsapp) },
          { icon: 'share-social-outline', label: 'Share app', tone: 'gold', onPress: shareApp },
        ]}
      />

      <ProfileChecklist
        items={[
          { label: 'Your name', done: user.name.trim().length >= 2, onPress: () => setEditing(true) },
          {
            label: 'Mobile number',
            detail: 'Drivers call this number at the pickup.',
            done: Boolean(user.phone),
            onPress: () => setEditing(true),
          },
          {
            label: 'Emergency contact',
            detail: 'Add it below. They get your SOS with your location.',
            done: !emergency.loaded || Boolean(emergency.contact),
          },
        ]}
      />

      <MenuGroup title="ACCOUNT">
        <MenuRow icon="person-outline" label="Edit profile" detail="Name and mobile number" onPress={() => setEditing(true)} />
        <MenuRow icon="time-outline" label="My rides" detail={`${passengerRides.length} bookings`} onPress={() => router.push('/passenger/rides')} />
        <MenuRow icon="cash-outline" tone="green" label="Payment" detail="Cash to the driver at the drop" last />
      </MenuGroup>

      <EmergencyContactCard state={emergency} />
      <LanguageCard />

      <MenuGroup title="HELP & SUPPORT">
        <MenuRow icon="call-outline" tone="green" label="Call support" detail={SUPPORT.phoneLabel} onPress={() => openLink(`tel:${SUPPORT.phone}`)} />
        <MenuRow icon="logo-whatsapp" tone="green" label="Chat on WhatsApp" onPress={() => openLink(SUPPORT.whatsapp)} />
        <MenuRow icon="mail-outline" label="Email us" detail={SUPPORT.email} onPress={() => openLink(`mailto:${SUPPORT.email}`)} />
        <MenuRow icon="chatbox-ellipses-outline" tone="gold" label="Send feedback" detail="Ideas, problems or praise for the app" onPress={() => setFeedback(true)} />
        <MenuRow icon="help-circle-outline" label="FAQ" onPress={() => openLink(websiteUrl('/#faq'))} last />
      </MenuGroup>

      <MenuGroup title="MORE">
        <MenuRow icon="information-circle-outline" label="About Us" detail="M-TUK Innovations · Mission · Founders" onPress={() => router.push('/about')} />
        <MenuRow icon="car-outline" tone="gold" label="Drive with MTUK" detail="Become a driver partner" onPress={openBecomePartner} />
        <MenuRow icon="share-social-outline" label="Share MTUK with friends" onPress={shareApp} last />
      </MenuGroup>

      <MenuGroup title="LEGAL & PRIVACY">
        <MenuRow icon="document-text-outline" label="Terms & Conditions" onPress={() => openLink(websiteUrl('/terms'))} />
        <MenuRow icon="shield-checkmark-outline" label="Privacy Policy" onPress={() => openLink(websiteUrl('/privacy'))} />
        <MenuRow
          icon="trash-outline"
          tone="red"
          label="Delete my account"
          detail="Permanently remove your account and data"
          onPress={() => confirmDeleteAccount(user.email, logout)}
          last
        />
      </MenuGroup>

      <ProfileFooter appLabel="MTUK Nagar Ride" version={Constants.expoConfig?.version ?? '1.0.0'} onLogout={confirmLogout} />

      <FeedbackSheet visible={feedback} onClose={() => setFeedback(false)} />

      <EditProfileSheet
        visible={editing}
        initialName={user.name}
        initialPhone={user.phone}
        onClose={() => setEditing(false)}
        onSave={updateProfile}
      />
    </Page>
  );
}
