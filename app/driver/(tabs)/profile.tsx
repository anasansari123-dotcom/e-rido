import Constants from 'expo-constants';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';

import { confirmDeleteAccount } from '../../../src/account-deletion';
import { captainEarning, formatPhone, inr } from '../../../src/data';
import { LanguageCard } from '../../../src/language-picker';
import { useProfilePhoto } from '../../../src/profile-photo';
import { FeedbackSheet, MyRatingCard, useDriverRating } from '../../../src/ratings';
import { MenuGroup, MenuRow, ProfileChecklist, ProfileFooter, ProfileHero, QuickActions } from '../../../src/profile-ui';
import { EmergencyContactCard, useEmergencyContact } from '../../../src/safety';
import { useStore } from '../../../src/store';
import { confirmAction, Page } from '../../../src/ui';
import { openLink, SUPPORT, websiteUrl } from '../../../src/website';

// WhatsApp the MTUK team with the captain's current details already filled in.
function detailsChangeLink(user: { name: string; phone: string; email: string; vehicleNumber?: string }) {
  const text = [
    'Hi MTUK team, I want to change my MTUK Captain details.',
    '',
    `Name: ${user.name}`,
    `Mobile: ${user.phone || '-'}`,
    `Email: ${user.email}`,
    `Vehicle: ${user.vehicleNumber || '-'}`,
    '',
    'Change: ',
  ].join('\n');
  return `https://wa.me/${SUPPORT.phone.replace(/\D/g, '')}?text=${encodeURIComponent(text)}`;
}

export default function DriverProfile() {
  const router = useRouter();
  const { user, logout, online, driverRides } = useStore();
  const photo = useProfilePhoto(user?.id);
  const emergency = useEmergencyContact();
  const { summary: rating } = useDriverRating(null);
  const [feedback, setFeedback] = useState(false);

  const stats = useMemo(() => {
    const done = driverRides.filter((ride) => ride.status === 'completed');
    const earned = done.reduce((sum, ride) => sum + captainEarning(ride), 0);
    return [
      { value: String(done.length), label: 'Trips' },
      { value: inr(earned), label: 'Earned' },
      rating && rating.count > 0
        ? { value: `★ ${rating.average.toFixed(1)}`, label: 'Rating' }
        : { value: online ? 'Online' : 'Offline', label: 'Status' },
    ];
  }, [driverRides, online, rating]);

  if (!user) return null;

  const confirmLogout = () => confirmAction('Log out?', 'You will stop getting ride requests on this phone.', 'Log out', logout);
  const changeDetails = () => openLink(detailsChangeLink(user));

  return (
    <Page>
      <ProfileHero
        name={user.name}
        photo={photo}
        badge={user.verified ? '✓ Verified captain' : 'Documents under review'}
        badgeTone={user.verified ? 'green' : 'gold'}
        lines={[user.phone ? formatPhone(user.phone) : 'Mobile number not added', user.email]}
        stats={stats}
      />

      <QuickActions
        actions={[
          { icon: 'wallet-outline', label: 'Earnings', tone: 'green', onPress: () => router.push('/driver/earnings') },
          { icon: 'notifications-outline', label: 'Requests', tone: 'gold', onPress: () => router.push('/driver/requests') },
          { icon: 'logo-whatsapp', label: 'Help', tone: 'green', onPress: () => openLink(SUPPORT.whatsapp) },
        ]}
      />

      <ProfileChecklist
        title="Get ready for rides"
        items={[
          {
            label: 'Documents verified',
            detail: 'The MTUK team is reviewing your application.',
            done: Boolean(user.verified),
            onPress: () => openLink(SUPPORT.whatsapp),
          },
          { label: 'Mobile number', detail: 'Passengers call you on it.', done: Boolean(user.phone), onPress: changeDetails },
          { label: 'Vehicle number', done: Boolean(user.vehicleNumber), onPress: changeDetails },
          {
            label: 'Emergency contact',
            detail: 'Add it below. They get your SOS with your location.',
            done: !emergency.loaded || Boolean(emergency.contact),
          },
        ]}
      />

      <MenuGroup title="VEHICLE">
        <MenuRow icon="car-outline" tone="gold" label={user.vehicleNumber ?? 'Number not added'} detail={user.vehicleModel ?? 'E-Rickshaw'} />
        <MenuRow
          icon={user.verified ? 'shield-checkmark-outline' : 'hourglass-outline'}
          tone={user.verified ? 'green' : 'gold'}
          label="Documents"
          detail={user.verified ? 'Verified by MTUK' : 'Pending review by the MTUK team'}
        />
        <MenuRow icon="wallet-outline" tone="green" label="Earnings" detail="Today, this week and all trips" onPress={() => router.push('/driver/earnings')} />
        <MenuRow icon="create-outline" label="Change my details" detail="Name, phone or vehicle: send to MTUK on WhatsApp" onPress={changeDetails} last />
      </MenuGroup>

      <MyRatingCard />

      <EmergencyContactCard state={emergency} />
      <LanguageCard />

      <MenuGroup title="HELP & SUPPORT">
        <MenuRow icon="call-outline" tone="green" label="Call MTUK" detail={SUPPORT.phoneLabel} onPress={() => openLink(`tel:${SUPPORT.phone}`)} />
        <MenuRow icon="logo-whatsapp" tone="green" label="Chat on WhatsApp" onPress={() => openLink(SUPPORT.whatsapp)} />
        <MenuRow icon="mail-outline" label="Email us" detail={SUPPORT.email} onPress={() => openLink(`mailto:${SUPPORT.email}`)} />
        <MenuRow icon="chatbox-ellipses-outline" tone="gold" label="Send feedback" detail="Ideas, problems or praise for the app" onPress={() => setFeedback(true)} />
        <MenuRow icon="help-circle-outline" label="FAQ" onPress={() => openLink(websiteUrl('/#faq'))} last />
      </MenuGroup>

      <MenuGroup title="MORE">
        <MenuRow icon="information-circle-outline" label="About Us" detail="M-TUK Innovations · Mission · Founders" onPress={() => router.push('/about')} last />
      </MenuGroup>

      <MenuGroup title="LEGAL & PRIVACY">
        <MenuRow icon="document-text-outline" label="Terms for partners" onPress={() => openLink(websiteUrl('/terms#drivers'))} />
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

      <FeedbackSheet visible={feedback} onClose={() => setFeedback(false)} />

      <ProfileFooter appLabel="MTUK Captain" version={Constants.expoConfig?.version ?? '1.0.0'} onLogout={confirmLogout} />
    </Page>
  );
}
