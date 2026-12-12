import { View } from 'react-native';

import { formatPhone } from '../../../src/data';
import { LanguageCard } from '../../../src/language-picker';
import { useProfilePhoto } from '../../../src/profile-photo';
import { EmergencyContactCard } from '../../../src/safety';
import { useStore } from '../../../src/store';
import { colors } from '../../../src/theme';
import { AboutLink, AppText, Avatar, KeyValue, Page, SessionActions, Surface } from '../../../src/ui';

export default function DriverProfile() {
  const { user, logout, online } = useStore();
  const photo = useProfilePhoto(user?.id);
  if (!user) return null;

  return (
    <Page>
      <View style={{ alignItems: 'center', marginBottom: 18 }}>
        <Avatar name={user.name} size={96} uri={photo} />
        <AppText size={24} weight="extra" style={{ marginTop: 12 }}>
          {[user.name]}
        </AppText>
        <View style={{ marginTop: 8, backgroundColor: colors.goldSoft, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
          <AppText size={12} weight="bold" color={colors.goldDark}>
            Service provider
          </AppText>
        </View>
      </View>

      <Surface style={{ marginBottom: 12 }}>
        <KeyValue label="Phone" value={user.phone ? formatPhone(user.phone) : 'Not added'} />
        <KeyValue label="Email" value={user.email} />
        <KeyValue label="Status" value={online ? 'Online' : 'Offline'} />
      </Surface>

      <AppText size={12} weight="bold" color={colors.muted} style={{ letterSpacing: 0.8, marginBottom: 10 }}>
        VEHICLE
      </AppText>
      <Surface style={{ marginBottom: 12 }}>
        <KeyValue label="Number" value={user.vehicleNumber ?? 'Not added'} />
        <KeyValue label="Model" value={user.vehicleModel ?? 'E-Rickshaw'} />
        <KeyValue label="Documents" value={user.verified ? 'Verified' : 'Pending review'} />
      </Surface>

      <EmergencyContactCard />
      <LanguageCard />
      <AboutLink />
      <SessionActions onLogout={logout} />
    </Page>
  );
}
