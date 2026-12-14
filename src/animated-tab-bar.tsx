import type { Tabs } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PanResponder, Pressable, Text, View } from 'react-native';
import Animated, { ReduceMotion, useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, font, shadow } from './theme';

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

const BAR_PADDING = 6;
const BAR_HEIGHT = 68;
// A short flick this far (px) moves one tab even if the pill did not cross the middle.
const FLICK = 28;
const SPRING = {
  damping: 20,
  stiffness: 200,
  mass: 0.9,
  reduceMotion: ReduceMotion.System,
};

// Rounded, raised tab bar (both apps). The navy pill slides to the active tab.
// Swipe left or right on the bar: the pill follows the finger and the page changes.
export function AnimatedTabBar({ state, descriptors, navigation }: TabBarProps) {
  const insets = useSafeAreaInsets();
  const [width, setWidth] = useState(0);
  const count = state.routes.length;
  const tabWidth = width > 0 ? (width - BAR_PADDING * 2) / count : 0;

  const x = useSharedValue(0);
  useEffect(() => {
    if (!tabWidth) return;
    x.set(withSpring(state.index * tabWidth, SPRING));
  }, [state.index, tabWidth, x]);

  const pill = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
  }));

  // Opens a tab the same way a tap does (tabPress event first, so listeners still work).
  const goTo = useCallback(
    (index: number) => {
      const route = state.routes[index];
      if (!route) return false;
      const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
      if (index === state.index || event.defaultPrevented) return false;
      navigation.navigate(route.name, route.params);
      return true;
    },
    [navigation, state.index, state.routes],
  );

  const pan = useMemo(() => {
    const startX = state.index * tabWidth;
    const maxX = (count - 1) * tabWidth;
    const clamp = (value: number) => Math.min(Math.max(value, 0), maxX);
    const settle = () => x.set(withSpring(startX, SPRING));
    return PanResponder.create({
      // Only take over for a clear sideways swipe, so taps keep working.
      onMoveShouldSetPanResponderCapture: (_e, g) => Math.abs(g.dx) > 10 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderMove: (_e, g) => {
        if (tabWidth) x.set(clamp(startX + g.dx));
      },
      onPanResponderRelease: (_e, g) => {
        if (!tabWidth) return;
        let target = Math.round(clamp(startX + g.dx) / tabWidth);
        if (target === state.index && Math.abs(g.dx) > FLICK) target = state.index + (g.dx < 0 ? 1 : -1);
        target = Math.min(Math.max(target, 0), count - 1);
        if (!goTo(target)) settle();
      },
      onPanResponderTerminate: settle,
      onPanResponderTerminationRequest: () => false,
    });
  }, [state.index, tabWidth, count, goTo, x]);

  return (
    // In normal layout (not absolute), so every screen ends above the bar.
    <View
      style={{
        backgroundColor: colors.paper,
        paddingHorizontal: 14,
        paddingTop: 6,
        paddingBottom: Math.max(insets.bottom + 4, 12),
      }}
    >
      <View
        {...pan.panHandlers}
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={[
          {
            height: BAR_HEIGHT,
            borderRadius: 24,
            backgroundColor: colors.white,
            borderWidth: 1,
            borderColor: colors.line,
            flexDirection: 'row',
            padding: BAR_PADDING,
          },
          shadow,
        ]}
      >
        {tabWidth > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: 'absolute',
                top: BAR_PADDING,
                left: BAR_PADDING,
                width: tabWidth,
                bottom: BAR_PADDING,
                borderRadius: 18,
                backgroundColor: colors.navy,
              },
              pill,
            ]}
          />
        ) : null}

        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;
          const color = focused ? '#FFFFFF' : colors.muted;
          const label = typeof options.title === 'string' ? options.title : route.name;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
              onPress={() => goTo(index)}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}
            >
              {options.tabBarIcon?.({ focused, color, size: 22 })}
              {options.tabBarBadge !== undefined ? <Badge value={options.tabBarBadge} /> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function Badge({ value }: { value: string | number }) {
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        top: 4,
        right: '22%',
        minWidth: 18,
        height: 18,
        paddingHorizontal: 5,
        borderRadius: 9,
        backgroundColor: colors.gold,
        borderWidth: 2,
        borderColor: colors.white,
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <Text style={{ fontFamily: font.bold, fontSize: 10, lineHeight: 12, color: colors.navyDark }}>{String(value)}</Text>
    </View>
  );
}
