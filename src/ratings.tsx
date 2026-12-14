import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, TextInput, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSequence, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { isCaptainApp } from './app-variant';
import { useLang } from './i18n';
import { colors, font } from './theme';
import type { Ride } from './types';
import { AppText, Banner, Button, Surface } from './ui';
import { supabase } from '../utils/supabase';

// Ratings (passenger -> captain) and app feedback. Server side: backend/sql/first-ride-and-ratings.sql.
// If that SQL is not run yet, every rating UI hides itself instead of showing errors.

function isMissing(error: { code?: string; message?: string } | null) {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    /does not exist|could not find/i.test(error.message ?? '')
  );
}

function readableError(error: { message?: string } | null, fallback: string) {
  const text = error?.message ?? '';
  if (/stars|completed|not found|few words|too many/i.test(text)) return text;
  return fallback;
}

// --- Passenger: which of my rides are rated ------------------------------------------------------

type RatedMap = Record<string, number>;
// Per signed-in account: another person logging in on the same phone must not see these.
const ratedCache: { map: RatedMap | null; available: boolean; userId: string | null } = { map: null, available: true, userId: null };
const listeners = new Set<() => void>();

async function loadRated() {
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id ?? null;
  const { data, error } = await supabase.from('ride_ratings').select('ride_id, stars').limit(500);
  if (error) {
    if (isMissing(error)) ratedCache.available = false;
    return;
  }
  const map: RatedMap = {};
  for (const row of data ?? []) map[String(row.ride_id)] = Number(row.stars);
  ratedCache.map = map;
  ratedCache.userId = userId;
  ratedCache.available = true;
  listeners.forEach((notify) => notify());
}

export function useRatedRides(enabled = true) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const notify = () => setTick((value) => value + 1);
    listeners.add(notify);
    void supabase.auth.getSession().then(({ data }) => {
      const userId = data.session?.user.id ?? null;
      if (!ratedCache.map || ratedCache.userId !== userId) {
        ratedCache.map = null;
        void loadRated().catch(() => {});
      }
    });
    return () => {
      listeners.delete(notify);
    };
  }, [enabled]);
  return { rated: ratedCache.map, available: ratedCache.available };
}

export async function rateRide(rideId: string, stars: number, tags: string[], comment: string) {
  const { error } = await supabase.rpc('rate_ride', {
    p_ride_id: rideId,
    p_stars: stars,
    p_tags: tags,
    p_comment: comment.trim() || null,
  });
  if (error) return { ok: false as const, error: readableError(error, 'Could not send your rating. Please try again.') };
  ratedCache.map = { ...(ratedCache.map ?? {}), [rideId]: stars };
  listeners.forEach((notify) => notify());
  return { ok: true as const };
}

// --- Captain rating -------------------------------------------------------------------------------

export type RatingSummary = {
  average: number;
  count: number;
  breakdown?: Record<string, number>;
  topTags?: { tag: string; count: number }[];
  recent?: { stars: number; tags: string[]; comment: string | null; at: string }[];
};

export function useDriverRating(driverId: string | undefined | null) {
  const [summary, setSummary] = useState<RatingSummary | null>(null);
  useEffect(() => {
    // undefined: not known yet. null: the signed-in captain's own rating.
    if (driverId === undefined) return;
    let alive = true;
    void Promise.resolve(supabase.rpc('driver_rating_summary', { p_driver_id: driverId }))
      .then(({ data, error }) => {
        if (alive && !error && data) setSummary(data as RatingSummary);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [driverId]);
  return { summary };
}

// "★ 4.8 (23)" chip; hidden until a captain has ratings.
export function RatingChip({ summary, light = false }: { summary: RatingSummary | null; light?: boolean }) {
  if (!summary || summary.count === 0) return null;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 3,
        alignSelf: 'flex-start',
        backgroundColor: light ? 'rgba(255,255,255,0.16)' : colors.goldSoft,
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 2,
      }}
    >
      <Ionicons name="star" size={12} color={colors.gold} />
      <AppText size={12} weight="bold" color={light ? '#FFFFFF' : colors.goldDark}>
        {[`${summary.average.toFixed(1)} (${summary.count})`]}
      </AppText>
    </View>
  );
}

// --- Stars ---------------------------------------------------------------------------------------

function Star({ filled, size, onPress, label }: { filled: boolean; size: number; onPress?: () => void; label: string }) {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={label}
      disabled={!onPress}
      hitSlop={4}
      onPress={() => {
        scale.set(
          withSequence(
            withSpring(1.3, { damping: 8, stiffness: 400, reduceMotion: ReduceMotion.System }),
            withSpring(1, { damping: 10, stiffness: 260, reduceMotion: ReduceMotion.System }),
          ),
        );
        onPress?.();
      }}
    >
      <Animated.View style={style}>
        <Ionicons name={filled ? 'star' : 'star-outline'} size={size} color={filled ? colors.gold : '#B8C6D3'} />
      </Animated.View>
    </Pressable>
  );
}

export function StarRow({ value, onChange, size = 36 }: { value: number; onChange?: (stars: number) => void; size?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: size > 24 ? 10 : 2, justifyContent: 'center' }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} filled={n <= value} size={size} label={`${n} star`} onPress={onChange ? () => onChange(n) : undefined} />
      ))}
    </View>
  );
}

const GOOD_TAGS = ['Safe driving', 'Polite', 'On time', 'Clean e-rickshaw', 'Knew the route', 'Helpful'];
const BAD_TAGS = ['Late pickup', 'Rash driving', 'Rude behaviour', 'Asked extra money', 'Dirty e-rickshaw', 'Wrong route'];
const STAR_WORDS = ['', 'Very bad', 'Bad', 'Okay', 'Good', 'Excellent!'];

// --- Passenger: rate a completed ride --------------------------------------------------------------

export function RateRideCard({ ride, initialStars = 0 }: { ride: Ride; initialStars?: number }) {
  const { t } = useLang();
  const { rated, available } = useRatedRides(ride.status === 'completed');
  const [stars, setStars] = useState(initialStars);
  const [tags, setTags] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [justSent, setJustSent] = useState(false);

  if (ride.status !== 'completed' || !ride.driverId || !available || !rated) return null;
  const done = rated[ride.id];

  if (done && !justSent) {
    return (
      <Surface style={{ marginBottom: 14, alignItems: 'center', gap: 6 }}>
        <AppText size={13} color={colors.muted}>
          You rated this ride
        </AppText>
        <StarRow value={done} size={22} />
      </Surface>
    );
  }

  if (justSent) {
    return (
      <Surface style={{ marginBottom: 14, alignItems: 'center', gap: 8, paddingVertical: 20 }}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="heart" size={26} color={colors.green} />
        </View>
        <AppText size={17} weight="extra">
          Thank you for your feedback!
        </AppText>
        <AppText size={13} color={colors.muted} center>
          It helps us keep MTUK rides safe and friendly.
        </AppText>
      </Surface>
    );
  }

  const options = stars >= 4 ? GOOD_TAGS : BAD_TAGS;
  const toggle = (tag: string) => setTags((current) => (current.includes(tag) ? current.filter((x) => x !== tag) : [...current, tag]));

  return (
    <Surface style={{ marginBottom: 14, gap: 12 }}>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <AppText size={17} weight="extra" center>
          {t('How was your ride with {name}?', { name: ride.driverName ?? t('your driver') })}
        </AppText>
        <AppText size={13} color={colors.muted} center>
          {stars ? t(STAR_WORDS[stars]) : t('Tap a star to rate')}
        </AppText>
      </View>
      <StarRow
        value={stars}
        onChange={(next) => {
          // Switching between good and bad keeps only tags that still fit.
          if ((next >= 4) !== (stars >= 4)) setTags([]);
          setStars(next);
          setError('');
        }}
      />
      {stars ? (
        <>
          <AppText size={13} weight="bold" color={colors.inkSoft}>
            {stars >= 4 ? t('What went well?') : t('What went wrong?')}
          </AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {options.map((tag) => {
              const on = tags.includes(tag);
              return (
                <Pressable
                  key={tag}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  onPress={() => toggle(tag)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 7,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: on ? colors.navy : colors.line,
                    backgroundColor: on ? colors.navy : colors.white,
                  }}
                >
                  <AppText size={13} weight="semibold" color={on ? '#FFFFFF' : colors.inkSoft}>
                    {tag}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <TextInput
            value={comment}
            onChangeText={setComment}
            placeholder={t('Add a comment (optional)')}
            placeholderTextColor={colors.muted}
            multiline
            maxLength={500}
            style={{
              minHeight: 70,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: colors.line,
              backgroundColor: colors.paper,
              padding: 12,
              fontFamily: font.regular,
              fontSize: 14,
              color: colors.ink,
              textAlignVertical: 'top',
              ...(Platform.OS === 'web' ? { outlineWidth: 0 } : null),
            }}
          />
          {error ? <Banner message={error} /> : null}
          <Button
            label="Submit rating"
            loading={sending}
            disabled={sending}
            onPress={async () => {
              setSending(true);
              const result = await rateRide(ride.id, stars, tags.map((tag) => tag), comment);
              setSending(false);
              if (result.ok) setJustSent(true);
              else setError(result.error);
            }}
          />
        </>
      ) : null}
    </Surface>
  );
}

// --- Captain: my rating -------------------------------------------------------------------------------

export function MyRatingCard() {
  const { t } = useLang();
  const { summary } = useDriverRating(null);
  if (!summary) return null;

  return (
    <View style={{ marginBottom: 16 }}>
      <AppText size={12} weight="bold" color={colors.muted} style={{ letterSpacing: 0.8, marginBottom: 8, marginLeft: 4 }}>
        MY RATING
      </AppText>
      <Surface style={{ gap: 14 }}>
        {summary.count === 0 ? (
          <View style={{ alignItems: 'center', gap: 6, paddingVertical: 6 }}>
            <StarRow value={0} size={22} />
            <AppText size={13} color={colors.muted} center>
              No ratings yet. Passengers rate you after each completed ride.
            </AppText>
          </View>
        ) : (
          <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <View style={{ alignItems: 'center', minWidth: 84 }}>
                <AppText size={36} weight="extra">
                  {[summary.average.toFixed(1)]}
                </AppText>
                <StarRow value={Math.round(summary.average)} size={14} />
                <AppText size={12} color={colors.muted} style={{ marginTop: 4 }}>
                  {t('{n} ratings', { n: summary.count })}
                </AppText>
              </View>
              <View style={{ flex: 1, gap: 4 }}>
                {[5, 4, 3, 2, 1].map((n) => {
                  const c = summary.breakdown?.[String(n)] ?? 0;
                  const width = summary.count ? Math.round((c / summary.count) * 100) : 0;
                  return (
                    <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <AppText size={11} color={colors.muted} style={{ width: 10 }}>
                        {[String(n)]}
                      </AppText>
                      <View style={{ flex: 1, height: 6, borderRadius: 3, backgroundColor: colors.paper, overflow: 'hidden' }}>
                        <View style={{ width: `${width}%`, height: '100%', backgroundColor: colors.gold, borderRadius: 3 }} />
                      </View>
                    </View>
                  );
                })}
              </View>
            </View>
            {summary.topTags && summary.topTags.length > 0 ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {summary.topTags.map((item) => (
                  <View key={item.tag} style={{ backgroundColor: colors.mint, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 }}>
                    <AppText size={12} weight="semibold" color={colors.green}>
                      {[`${t(item.tag)} · ${item.count}`]}
                    </AppText>
                  </View>
                ))}
              </View>
            ) : null}
            {(summary.recent ?? [])
              .filter((item) => item.comment)
              .slice(0, 3)
              .map((item, index) => (
                <View key={`${item.at}-${index}`} style={{ borderTopWidth: 1, borderTopColor: '#EEF3F8', paddingTop: 10, gap: 4 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <StarRow value={item.stars} size={13} />
                    <AppText size={11} color={colors.muted}>
                      {[new Date(item.at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })]}
                    </AppText>
                  </View>
                  <AppText size={13} color={colors.inkSoft}>
                    {[`“${item.comment}”`]}
                  </AppText>
                </View>
              ))}
          </>
        )}
      </Surface>
    </View>
  );
}

// --- App feedback (both apps) --------------------------------------------------------------------

const CATEGORIES = [
  { id: 'suggestion', label: 'Suggestion', icon: 'bulb-outline' },
  { id: 'problem', label: 'Problem', icon: 'bug-outline' },
  { id: 'praise', label: 'Praise', icon: 'heart-outline' },
] as const;

export function FeedbackSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      {visible ? <FeedbackBody onClose={onClose} /> : null}
    </Modal>
  );
}

function FeedbackBody({ onClose }: { onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const { t } = useLang();
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]['id']>('suggestion');
  const [stars, setStars] = useState(0);
  const [message, setMessage] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const send = async () => {
    if (message.trim().length < 3) {
      setError(t('Please write a few words.'));
      return;
    }
    setSending(true);
    setError('');
    const { error: rpcError } = await supabase.rpc('submit_app_feedback', {
      p_category: category,
      p_message: message.trim(),
      p_stars: stars || null,
      p_app: isCaptainApp ? 'captain' : 'passenger',
      p_app_version: Constants.expoConfig?.version ?? null,
      p_platform: Platform.OS,
    });
    setSending(false);
    if (rpcError) {
      setError(
        isMissing(rpcError) ? t('Feedback is not available yet. Please try again later.') : readableError(rpcError, t('Could not send. Please try again.')),
      );
      return;
    }
    setSent(true);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(4,45,88,0.45)' }} onPress={onClose} accessibilityLabel={t('Close')} />
      <View
        style={{
          backgroundColor: colors.white,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          padding: 20,
          paddingBottom: Math.max(insets.bottom, 16) + 8,
          gap: 14,
        }}
      >
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.line }} />
        {sent ? (
          <View style={{ alignItems: 'center', gap: 8, paddingVertical: 16 }}>
            <View style={{ width: 60, height: 60, borderRadius: 30, backgroundColor: colors.mint, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="checkmark" size={32} color={colors.green} />
            </View>
            <AppText size={19} weight="extra">
              Thanks for your feedback!
            </AppText>
            <AppText size={13} color={colors.muted} center>
              The MTUK team reads every message.
            </AppText>
            <View style={{ alignSelf: 'stretch', marginTop: 8 }}>
              <Button label="Done" onPress={onClose} />
            </View>
          </View>
        ) : (
          <>
            <View>
              <AppText size={20} weight="extra">
                Send feedback
              </AppText>
              <AppText size={13} color={colors.muted}>
                Tell us what to improve, or what you like.
              </AppText>
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {CATEGORIES.map((item) => {
                const on = category === item.id;
                return (
                  <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: on }}
                    onPress={() => setCategory(item.id)}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      gap: 4,
                      paddingVertical: 10,
                      borderRadius: 14,
                      borderWidth: 1.5,
                      borderColor: on ? colors.navy : colors.line,
                      backgroundColor: on ? colors.blueSoft : colors.white,
                    }}
                  >
                    <Ionicons name={item.icon} size={20} color={on ? colors.navy : colors.muted} />
                    <AppText size={12} weight="bold" color={on ? colors.navy : colors.inkSoft}>
                      {item.label}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
            <View style={{ alignItems: 'center', gap: 4 }}>
              <AppText size={13} color={colors.muted}>
                How do you like the app?
              </AppText>
              <StarRow value={stars} onChange={setStars} size={28} />
            </View>
            <TextInput
              value={message}
              onChangeText={(text) => {
                setMessage(text);
                setError('');
              }}
              placeholder={t('Write your message…')}
              placeholderTextColor={colors.muted}
              multiline
              maxLength={1000}
              style={{
                minHeight: 100,
                borderRadius: 14,
                borderWidth: 1,
                borderColor: colors.line,
                backgroundColor: colors.paper,
                padding: 12,
                fontFamily: font.regular,
                fontSize: 14,
                color: colors.ink,
                textAlignVertical: 'top',
                ...(Platform.OS === 'web' ? { outlineWidth: 0 } : null),
              }}
            />
            {error ? <Banner message={error} /> : null}
            <Button label="Send feedback" loading={sending} disabled={sending} onPress={() => void send()} />
            <Button label="Cancel" variant="ghost" onPress={onClose} />
          </>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

// --- Passenger home: "Rate your last ride" prompt -------------------------------------------------

const PROMPT_DISMISSED_KEY = 'eride.ratePrompt.dismissed';
const PROMPT_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

export function RateLastRidePrompt({ rides, onOpen }: { rides: Ride[]; onOpen: (ride: Ride, stars: number) => void }) {
  const { t } = useLang();
  const { rated, available } = useRatedRides(true);
  const [dismissed, setDismissed] = useState<string | null | undefined>(undefined);
  // Read the clock once when the card mounts (not on every render).
  const [openedAt] = useState(() => Date.now());

  useEffect(() => {
    AsyncStorage.getItem(PROMPT_DISMISSED_KEY)
      .then((value) => setDismissed(value))
      .catch(() => setDismissed(null));
  }, []);

  const last = rides
    .filter((ride) => ride.status === 'completed' && ride.driverId)
    .filter((ride) => openedAt - new Date(ride.completedAt ?? ride.createdAt).getTime() < PROMPT_WINDOW_MS)
    .sort((a, b) => new Date(b.completedAt ?? b.createdAt).getTime() - new Date(a.completedAt ?? a.createdAt).getTime())[0];

  if (!available || !rated || dismissed === undefined || !last || rated[last.id] || dismissed === last.id) return null;

  return (
    <Surface style={{ marginTop: 14, gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ width: 40, height: 40, borderRadius: 14, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="star" size={20} color={colors.gold} />
        </View>
        <View style={{ flex: 1 }}>
          <AppText weight="bold" numberOfLines={1}>
            {t('Rate your ride with {name}', { name: last.driverName ?? t('your driver') })}
          </AppText>
          <AppText size={12} color={colors.muted} numberOfLines={1}>
            {t('{a} to {b}', { a: last.pickup, b: last.drop })}
          </AppText>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('Close')}
          hitSlop={8}
          onPress={() => {
            setDismissed(last.id);
            AsyncStorage.setItem(PROMPT_DISMISSED_KEY, last.id).catch(() => {});
          }}
        >
          <Ionicons name="close" size={20} color={colors.muted} />
        </Pressable>
      </View>
      <StarRow value={0} size={30} onChange={(stars) => onOpen(last, stars)} />
    </Surface>
  );
}
