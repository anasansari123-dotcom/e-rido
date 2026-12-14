import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

import { firstName } from './data';
import { useLang } from './i18n';
import { colors, shadow } from './theme';
import { AppText, Button } from './ui';
import { getMyPromos } from '../utils/api';

// "First ride free" offer. The server decides (GET /promos/me): true only while the passenger has
// no completed or open ride and the backend gives the ride for free. Older servers answer 404,
// which counts as "no offer", so the app never promises something the server will not do.
const shownKey = (userId: string) => `eride.welcomeOffer.shown.${userId}`;

export function useFirstRideOffer(userId: string | undefined, rideCount: number) {
  const [free, setFree] = useState(false);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    getMyPromos()
      .then((result) => {
        if (alive) setFree(result.ok && result.data.firstRideFree === true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // Re-check when the passenger's ride list changes (first ride booked or cancelled).
  }, [userId, rideCount]);
  return free;
}

// Shown once per account, the first time a new passenger opens the app with the offer active.
export function useWelcomeOffer(userId: string | undefined, offerActive: boolean) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!userId || !offerActive) return;
    let alive = true;
    AsyncStorage.getItem(shownKey(userId))
      .then((value) => {
        if (alive && value !== '1') setVisible(true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, offerActive]);

  const close = () => {
    setVisible(false);
    if (userId) AsyncStorage.setItem(shownKey(userId), '1').catch(() => {});
  };
  return { visible, close };
}

function Perk({ icon, text }: { icon: React.ComponentProps<typeof Ionicons>['name']; text: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 30, height: 30, borderRadius: 10, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={16} color={colors.green} />
      </View>
      <AppText size={14} color={colors.inkSoft} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

const CONFETTI = [
  { left: '12%', color: colors.gold, size: 8, delay: 0 },
  { left: '28%', color: colors.green, size: 6, delay: 180 },
  { left: '46%', color: '#079BE5', size: 7, delay: 90 },
  { left: '64%', color: colors.gold, size: 6, delay: 260 },
  { left: '80%', color: colors.green, size: 8, delay: 140 },
] as const;

function ConfettiDot({ left, color, size, delay }: (typeof CONFETTI)[number]) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.set(
      withDelay(
        delay,
        withRepeat(
          withTiming(1, { duration: 2200, easing: Easing.inOut(Easing.quad), reduceMotion: ReduceMotion.System }),
          -1,
          true,
        ),
      ),
    );
  }, [delay, y]);
  const style = useAnimatedStyle(() => ({
    transform: [{ translateY: y.value * 18 }, { rotate: `${y.value * 90}deg` }],
    opacity: 0.5 + y.value * 0.5,
  }));
  return (
    <Animated.View
      style={[{ position: 'absolute', top: 14, left, width: size, height: size, borderRadius: 2, backgroundColor: color }, style]}
    />
  );
}

export function WelcomeOfferModal({
  visible,
  name,
  onBook,
  onClose,
}: {
  visible: boolean;
  name: string;
  onBook: () => void;
  onClose: () => void;
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      {visible ? <WelcomeBody name={name} onBook={onBook} onClose={onClose} /> : null}
    </Modal>
  );
}

function WelcomeBody({ name, onBook, onClose }: { name: string; onBook: () => void; onClose: () => void }) {
  const { t } = useLang();
  const pop = useSharedValue(0);
  const gift = useSharedValue(0);
  useEffect(() => {
    pop.set(withSpring(1, { damping: 14, stiffness: 160, reduceMotion: ReduceMotion.System }));
    gift.set(
      withDelay(
        350,
        withRepeat(
          withSequence(
            withTiming(-6, { duration: 500, reduceMotion: ReduceMotion.System }),
            withTiming(0, { duration: 500, reduceMotion: ReduceMotion.System }),
          ),
          -1,
          false,
        ),
      ),
    );
  }, [gift, pop]);
  const cardStyle = useAnimatedStyle(() => ({ opacity: pop.value, transform: [{ scale: 0.85 + pop.value * 0.15 }] }));
  const giftStyle = useAnimatedStyle(() => ({ transform: [{ translateY: gift.value }, { rotate: `${gift.value * -1.5}deg` }] }));

  return (
    <View style={{ flex: 1, backgroundColor: 'rgba(4,45,88,0.55)', alignItems: 'center', justifyContent: 'center', padding: 22 }}>
      <Animated.View
        style={[
          { width: '100%', maxWidth: 380, backgroundColor: colors.white, borderRadius: 28, overflow: 'hidden' },
          shadow,
          cardStyle,
        ]}
      >
        <View style={{ backgroundColor: colors.navy, paddingTop: 26, paddingBottom: 22, alignItems: 'center' }}>
          {CONFETTI.map((dot) => (
            <ConfettiDot key={dot.left} {...dot} />
          ))}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
            onPress={onClose}
            hitSlop={8}
            style={{ position: 'absolute', top: 12, right: 12, width: 32, height: 32, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="close" size={18} color="#FFFFFF" />
          </Pressable>
          <Animated.View
            style={[
              { width: 78, height: 78, borderRadius: 39, backgroundColor: colors.gold, alignItems: 'center', justifyContent: 'center' },
              giftStyle,
            ]}
          >
            <Ionicons name="gift" size={40} color={colors.navyDark} />
          </Animated.View>
          <AppText size={14} weight="semibold" color="rgba(255,255,255,0.8)" style={{ marginTop: 14 }}>
            {t('Welcome to MTUK, {name}!', { name: firstName(name) || name })}
          </AppText>
          <AppText size={26} weight="extra" color="#FFFFFF" style={{ marginTop: 4, textAlign: 'center' }}>
            Your first ride is FREE
          </AppText>
        </View>

        <View style={{ padding: 20, gap: 12 }}>
          <Perk icon="cash-outline" text="Pay ₹0 on your first booking. MTUK pays the driver." />
          <Perk icon="people-outline" text="Works for Sharing and Private rides." />
          <Perk icon="shield-checkmark-outline" text="Verified drivers and an OTP check on every ride." />
          <View style={{ marginTop: 6, gap: 10 }}>
            <Button label="Book my free ride" onPress={onBook} />
            <Button label="Maybe later" variant="ghost" onPress={onClose} />
          </View>
        </View>
      </Animated.View>
    </View>
  );
}
