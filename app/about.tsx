import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, View } from 'react-native';

import { companyAbout, founders } from '../src/about-content';
import { colors } from '../src/theme';
import { AppText, Page, ScreenHeader, SectionLabel, Surface } from '../src/ui';

export default function AboutScreen() {
  // All three founder cards are the same width; measured once from the first card.
  const [photoWidth, setPhotoWidth] = useState(0);

  return (
    <Page bottomInset>
      <ScreenHeader title="About Us" fallback="/" />

      {/* Company intro */}
      <View
        style={{
          backgroundColor: colors.navyDark,
          borderRadius: 24,
          padding: 20,
          marginBottom: 16,
        }}
      >
        <AppText size={26} weight="extra" color={colors.white}>
          {companyAbout.name}
        </AppText>
        <AppText size={15} weight="bold" color={colors.gold} style={{ marginTop: 4 }}>
          {companyAbout.tagline}
        </AppText>
      </View>

      <View style={{ gap: 12, marginBottom: 20 }}>
        {companyAbout.paragraphs.map((paragraph) => (
          <AppText key={paragraph} size={15} color={colors.inkSoft} style={{ lineHeight: 23 }}>
            {paragraph}
          </AppText>
        ))}
      </View>

      {/* Mission & vision */}
      <Surface style={{ marginBottom: 12 }}>
        <Heading icon="flag-outline" tint={colors.gold} bg={colors.goldSoft} title="Our Mission" />
        <AppText size={14} color={colors.inkSoft} style={{ lineHeight: 22, marginTop: 10 }}>
          {companyAbout.mission}
        </AppText>
      </Surface>
      <Surface style={{ marginBottom: 20 }}>
        <Heading icon="eye-outline" tint={colors.green} bg={colors.mint} title="Our Vision" />
        <AppText size={14} color={colors.inkSoft} style={{ lineHeight: 22, marginTop: 10 }}>
          {companyAbout.vision}
        </AppText>
      </Surface>

      {/* Core focus */}
      <SectionLabel>OUR CORE FOCUS</SectionLabel>
      <Surface style={{ marginBottom: 20, paddingVertical: 6 }}>
        {companyAbout.coreFocus.map((item, index) => (
          <View
            key={item.label}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              paddingVertical: 10,
              borderTopWidth: index === 0 ? 0 : 1,
              borderTopColor: colors.line,
            }}
          >
            <View
              style={{
                width: 36,
                height: 36,
                borderRadius: 12,
                backgroundColor: colors.blueSoft,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Ionicons name={item.icon} size={18} color={colors.navy} />
            </View>
            <AppText size={14} weight="semibold" style={{ flex: 1 }}>
              {item.label}
            </AppText>
          </View>
        ))}
      </Surface>

      {/* Founders: name + picture */}
      <SectionLabel>OUR FOUNDERS</SectionLabel>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        {founders.map((person) => (
          <View
            key={person.name}
            style={{
              flex: 1,
              backgroundColor: colors.white,
              borderRadius: 18,
              borderWidth: 1,
              borderColor: colors.line,
              overflow: 'hidden',
            }}
          >
            {/* Fixed 4:5 frame so every photo has the same size, whatever its original shape. */}
            <View
              onLayout={(event) => {
                const width = Math.round(event.nativeEvent.layout.width);
                if (width && width !== photoWidth) setPhotoWidth(width);
              }}
              style={{ width: '100%', aspectRatio: 4 / 5, backgroundColor: colors.paper, overflow: 'hidden' }}
            >
              {/* Explicit pixel size: percentage/absolute sizing lets the photo render at its
                  natural 400x500 size on web and some Android devices (zoomed-in corner). */}
              {photoWidth ? (
                <Image
                  source={person.photo}
                  accessibilityLabel={`Photo of ${person.name}`}
                  resizeMode="cover"
                  style={{ width: photoWidth, height: Math.round((photoWidth * 5) / 4) }}
                />
              ) : null}
            </View>
            <View style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 8 }}>
              <AppText size={12} weight="bold" center numberOfLines={2}>
                {person.name}
              </AppText>
            </View>
          </View>
        ))}
      </View>
    </Page>
  );
}

function Heading({
  icon,
  tint,
  bg,
  title,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  tint: string;
  bg: string;
  title: string;
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name={icon} size={18} color={tint} />
      </View>
      <AppText size={17} weight="extra">
        {title}
      </AppText>
    </View>
  );
}
