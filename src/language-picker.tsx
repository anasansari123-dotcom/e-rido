import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LANGUAGES, useLang, type Lang } from './i18n';
import { colors } from './theme';
import { AppText, Button, Surface } from './ui';

function LanguageOptions({ value, onChange }: { value: Lang; onChange: (lang: Lang) => void }) {
  return (
    <View style={{ gap: 10 }} accessibilityRole="radiogroup">
      {LANGUAGES.map((option) => {
        const selected = option.id === value;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={option.label}
            onPress={() => onChange(option.id)}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              minHeight: 60,
              borderRadius: 16,
              borderWidth: 2,
              borderColor: selected ? colors.green : colors.line,
              backgroundColor: selected ? colors.mint : colors.white,
              paddingHorizontal: 14,
              opacity: pressed ? 0.85 : 1,
            })}
          >
            <View style={{ flex: 1 }}>
              {/* Language names are shown as they are, never translated. */}
              <AppText size={17} weight="extra">
                {[option.label]}
              </AppText>
              <AppText size={12} color={colors.muted}>
                {[option.sample]}
              </AppText>
            </View>
            <Ionicons
              name={selected ? 'radio-button-on' : 'radio-button-off'}
              size={22}
              color={selected ? colors.green : colors.muted}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

// First launch: ask once which language to use. Shown above the welcome / home screen.
export function LanguageGate({ enabled }: { enabled: boolean }) {
  const { chosen, loaded, lang, setLang } = useLang();
  const insets = useSafeAreaInsets();
  const [pick, setPick] = useState<Lang>('hinglish');
  if (!enabled || !loaded || chosen) return null;

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setLang(lang)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' }}>
        <View
          style={{
            backgroundColor: colors.paper,
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            padding: 20,
            paddingBottom: Math.max(insets.bottom, 16) + 8,
            gap: 14,
          }}
        >
          <View>
            {/* Every language at once, since none is chosen yet. */}
            <AppText size={22} weight="extra">
              {['भाषा चुनें · Bhasha chuno']}
            </AppText>
            <AppText size={13} color={colors.muted}>
              {['Choose your language']}
            </AppText>
          </View>
          <LanguageOptions value={pick} onChange={setPick} />
          <Button
            label={pick === 'hi' ? 'आगे बढ़ें' : pick === 'hinglish' ? 'Aage badho' : 'Continue'}
            onPress={() => setLang(pick)}
          />
        </View>
      </View>
    </Modal>
  );
}

// Profile row (both apps).
export function LanguageCard() {
  const { lang, setLang } = useLang();
  return (
    <View style={{ marginBottom: 12 }}>
      <AppText size={12} weight="bold" color={colors.muted} style={{ letterSpacing: 0.8, marginBottom: 10 }}>
        {[`${'Language'.toUpperCase()} · भाषा`]}
      </AppText>
      <Surface>
        <LanguageOptions value={lang} onChange={setLang} />
      </Surface>
    </View>
  );
}
