import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Linking, Modal, Platform, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useLang } from './i18n';
import { colors, shadow } from './theme';
import { AppText, Button } from './ui';

// Speak a place instead of typing it ("Railway station", "बस अड्डा").
// Uses the phone's speech recognizer (Google on Android, Apple on iOS). Hindi and English (India).
//
// The native module only exists in builds made after expo-speech-recognition was added. Load it
// defensively so an over-the-air update on an older build hides the mic instead of crashing.
type SpeechModule = typeof import('expo-speech-recognition').ExpoSpeechRecognitionModule;
let Speech: SpeechModule | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  Speech = (require('expo-speech-recognition') as typeof import('expo-speech-recognition')).ExpoSpeechRecognitionModule;
} catch {
  Speech = null;
}

export function voiceSearchAvailable(): boolean {
  if (!Speech) return false;
  try {
    return Speech.isRecognitionAvailable();
  } catch {
    return false;
  }
}

type VoiceLang = 'hi-IN' | 'en-IN';
type Phase = 'starting' | 'listening' | 'processing' | 'error' | 'blocked';

const ERROR_TEXT: Record<string, string> = {
  'no-speech': "Didn't hear anything. Tap the mic and speak again.",
  nomatch: "Didn't catch that. Please say the place name again.",
  network: 'No internet. Check your connection and try again.',
  'language-not-supported': 'This language is not available on your phone. Try English.',
  'service-not-allowed': 'Voice search is not available. Update the Google app and try again.',
  busy: 'The microphone is busy. Please try again.',
  'audio-capture': 'Could not use the microphone. Please try again.',
};

// Small round mic button for a search box.
export function MicButton({ onPress, label = 'Search by voice' }: { onPress: () => void; label?: string }) {
  const { t } = useLang();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t(label)}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: pressed ? colors.blueSoft : colors.white,
        borderWidth: 1,
        borderColor: colors.line,
        alignItems: 'center',
        justifyContent: 'center',
      })}
    >
      <Ionicons name="mic" size={17} color={colors.navy} />
    </Pressable>
  );
}

// Bottom sheet that listens and returns the spoken text.
type SheetProps = { title: string; onResult: (text: string) => void; onClose: () => void };

export function VoiceSearchSheet({ visible, ...props }: SheetProps & { visible: boolean }) {
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={props.onClose} statusBarTranslucent>
      {/* Mounted only while open, so every opening starts fresh and listening stops on close. */}
      {visible ? <VoiceSheetBody {...props} /> : null}
    </Modal>
  );
}

function VoiceSheetBody({ title, onResult, onClose }: SheetProps) {
  const insets = useSafeAreaInsets();
  const { lang, t } = useLang();
  const [voiceLang, setVoiceLang] = useState<VoiceLang>(lang === 'en' ? 'en-IN' : 'hi-IN');
  const [phase, setPhase] = useState<Phase>('starting');
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const [level] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));
  const finished = useRef(false);
  const latest = useRef('');

  const finish = useCallback(
    (text: string) => {
      if (finished.current) return;
      finished.current = true;
      onResult(text.trim());
      onClose();
    },
    [onClose, onResult],
  );

  const start = useCallback(
    async (language: VoiceLang) => {
      if (!Speech) return;
      try {
        const permission = await Speech.requestPermissionsAsync();
        if (!permission.granted) {
          setPhase(permission.canAskAgain ? 'error' : 'blocked');
          setError(
            permission.canAskAgain
              ? 'Microphone permission is needed to search by voice.'
              : 'Microphone is blocked for this app. Allow it in Settings.',
          );
          return;
        }
        Speech.start({
          lang: language,
          interimResults: true,
          maxAlternatives: 1,
          continuous: false,
          // Bias towards place names: "web search" style short phrases.
          androidIntentOptions: { EXTRA_LANGUAGE_MODEL: 'web_search' },
          contextualStrings: ['railway station', 'bus stand', 'hospital', 'market', 'chowk', 'colony', 'nagar'],
          volumeChangeEventOptions: { enabled: true, intervalMillis: 120 },
        });
      } catch {
        setPhase('error');
        setError('Voice search is not available. Please type the place instead.');
      }
    },
    [],
  );

  // Retry / language switch: clear the last attempt, then listen again.
  const restart = (language: VoiceLang) => {
    finished.current = false;
    latest.current = '';
    setTranscript('');
    setError('');
    setPhase('starting');
    void start(language);
  };

  // Native events while the sheet is open.
  useEffect(() => {
    if (!Speech) return;
    const subs = [
      Speech.addListener('start', () => setPhase('listening')),
      Speech.addListener('speechend', () => setPhase('processing')),
      Speech.addListener('volumechange', (event) => {
        const value = Math.max(0, Math.min(10, event.value)) / 10;
        Animated.timing(level, { toValue: value, duration: 110, useNativeDriver: true }).start();
      }),
      Speech.addListener('result', (event) => {
        const text = event.results[0]?.transcript ?? '';
        latest.current = text;
        setTranscript(text);
        if (event.isFinal && text.trim()) finish(text);
      }),
      Speech.addListener('nomatch', () => {
        setPhase('error');
        setError(ERROR_TEXT.nomatch);
      }),
      Speech.addListener('error', (event) => {
        if (event.error === 'aborted') return;
        // Android sometimes ends with "no-speech" right after a usable partial result.
        if (latest.current.trim()) {
          finish(latest.current);
          return;
        }
        setPhase(event.error === 'not-allowed' ? 'blocked' : 'error');
        setError(ERROR_TEXT[event.error] ?? 'Something went wrong. Please try again.');
      }),
      Speech.addListener('end', () => {
        if (finished.current) return;
        if (latest.current.trim()) finish(latest.current);
        else setPhase((current) => (current === 'error' || current === 'blocked' ? current : 'error'));
        setError((current) => current || ERROR_TEXT['no-speech']);
      }),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, [finish, level]);

  // Start listening when opened, stop when closed.
  useEffect(() => {
    // A short wait lets the sheet slide in before the microphone permission popup appears.
    const timer = setTimeout(() => void start(voiceLang), 250);
    return () => {
      clearTimeout(timer);
      try {
        Speech?.abort();
      } catch {
        // Already stopped.
      }
    };
    // Only when the sheet opens; language changes restart through switchLang.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Breathing ring while listening.
  useEffect(() => {
    if (phase !== 'listening') {
      pulse.stopAnimation();
      pulse.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 1400, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    );
    loop.start();
    return () => loop.stop();
  }, [phase, pulse]);

  const switchLang = (next: VoiceLang) => {
    if (next === voiceLang) return;
    setVoiceLang(next);
    try {
      Speech?.abort();
    } catch {
      // Not running.
    }
    setTimeout(() => restart(next), 150);
  };

  const listening = phase === 'listening' || phase === 'starting';
  const status =
    phase === 'starting'
      ? t('Getting ready…')
      : phase === 'listening'
        ? t(transcript ? 'Listening…' : 'Speak now')
        : phase === 'processing'
          ? t('Finding the place…')
          : t(error);

  const ringScale = pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] });
  const ringOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.35, 0] });
  const levelScale = level.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });

  return (
    <>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(4,45,88,0.5)' }} onPress={onClose} accessibilityLabel={t('Close')} />
      <View
        style={{
          backgroundColor: colors.white,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          paddingHorizontal: 22,
          paddingTop: 12,
          paddingBottom: Math.max(insets.bottom, 16) + 10,
        }}
      >
        <View style={{ alignSelf: 'center', width: 44, height: 5, borderRadius: 3, backgroundColor: colors.line, marginBottom: 14 }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <AppText size={19} weight="extra" style={{ flex: 1 }}>
            {title}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('Close')}
            onPress={onClose}
            hitSlop={8}
            style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.paper, alignItems: 'center', justifyContent: 'center' }}
          >
            <Ionicons name="close" size={18} color={colors.inkSoft} />
          </Pressable>
        </View>

        {/* Language chips */}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
          {(
            [
              ['hi-IN', 'हिंदी'],
              ['en-IN', 'English'],
            ] as const
          ).map(([code, label]) => {
            const selected = voiceLang === code;
            return (
              <Pressable
                key={code}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => switchLang(code)}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 6,
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: selected ? colors.navy : colors.line,
                  backgroundColor: selected ? colors.navy : colors.white,
                }}
              >
                <AppText size={13} weight="bold" color={selected ? '#FFFFFF' : colors.inkSoft}>
                  {[label]}
                </AppText>
              </Pressable>
            );
          })}
        </View>

        {/* Mic with live level + pulse */}
        <View style={{ alignItems: 'center', justifyContent: 'center', height: 190 }}>
          {listening ? (
            <Animated.View
              style={{
                position: 'absolute',
                width: 120,
                height: 120,
                borderRadius: 60,
                backgroundColor: colors.green,
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              }}
            />
          ) : null}
          <Animated.View
            style={{
              position: 'absolute',
              width: 120,
              height: 120,
              borderRadius: 60,
              backgroundColor: listening ? colors.mint : colors.paper,
              transform: [{ scale: listening ? levelScale : 1 }],
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(listening ? 'Stop listening' : 'Speak again')}
            onPress={() => {
              if (phase === 'blocked') {
                void Linking.openSettings().catch(() => {});
                return;
              }
              if (listening) {
                try {
                  Speech?.stop();
                } catch {
                  // Not running.
                }
                setPhase('processing');
              } else {
                restart(voiceLang);
              }
            }}
            style={[
              {
                width: 92,
                height: 92,
                borderRadius: 46,
                backgroundColor: phase === 'error' || phase === 'blocked' ? colors.navy : colors.green,
                alignItems: 'center',
                justifyContent: 'center',
              },
              shadow,
            ]}
          >
            <Ionicons
              name={phase === 'processing' ? 'ellipsis-horizontal' : phase === 'error' ? 'refresh' : phase === 'blocked' ? 'settings-outline' : 'mic'}
              size={40}
              color="#FFFFFF"
            />
          </Pressable>
        </View>

        <AppText
          size={14}
          weight="semibold"
          color={phase === 'error' || phase === 'blocked' ? colors.danger : colors.green}
          style={{ textAlign: 'center' }}
        >
          {[status]}
        </AppText>

        <View
          style={{
            minHeight: 64,
            marginTop: 12,
            borderRadius: 16,
            // Space stays reserved so the sheet does not jump when the first words appear.
            backgroundColor: transcript ? colors.paper : 'transparent',
            paddingHorizontal: 16,
            paddingVertical: 14,
            justifyContent: 'center',
          }}
        >
          {transcript ? (
            <AppText size={20} weight="bold" style={{ textAlign: 'center' }}>
              {[`“${transcript}”`]}
            </AppText>
          ) : null}
        </View>

        <View style={{ marginTop: 16, gap: 10 }}>
          {phase === 'blocked' ? (
            <Button label="Open settings" onPress={() => void Linking.openSettings().catch(() => {})} />
          ) : phase === 'error' ? (
            <Button label="Try again" onPress={() => restart(voiceLang)} />
          ) : transcript && phase === 'listening' ? (
            <Button label="Use this" onPress={() => finish(transcript)} />
          ) : null}
          <Button label="Type instead" variant="ghost" onPress={onClose} />
        </View>

        {Platform.OS === 'android' ? (
          <AppText size={11} color={colors.muted} style={{ textAlign: 'center', marginTop: 10 }}>
            Your voice is turned into text by your phone&apos;s speech service. MTUK does not record or keep audio.
          </AppText>
        ) : null}
      </View>
    </>
  );
}
