import { Children, isValidElement, useEffect } from 'react';
import { Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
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

// Shared motion for both apps: one calm, consistent style (soft fade-up, gentle springs).
// Every animation follows the phone's "Remove animations" accessibility setting.

const ENTER_MS = 420;
const STEP_MS = 60;
const MAX_STEPS = 8;
const ENTER_EASING = Easing.bezier(0.22, 1, 0.36, 1);

// Fades a block in from slightly below. `index` staggers neighbouring blocks.
// Plain opacity + translate on mount, not Reanimated layout animations ("entering"): those piled
// the home-screen cards on top of each other on web. Opacity and transform never change layout,
// so every block keeps its real place in the page from the first frame.
export function Appear({
  children,
  index = 0,
  style,
}: {
  children: React.ReactNode;
  index?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(
      withDelay(
        Math.min(index, MAX_STEPS) * STEP_MS,
        withTiming(1, { duration: ENTER_MS, easing: ENTER_EASING, reduceMotion: ReduceMotion.System }),
      ),
    );
    // Only on mount: later re-renders must not replay the entrance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * 14 }],
  }));
  return <Animated.View style={[style, animated]}>{children}</Animated.View>;
}

// Wraps each direct child in <Appear> with a growing delay, so a screen builds up top to bottom.
// Children.map keeps each child's position-based key (also around `cond ? <X/> : null`), so
// nothing remounts when a conditional block shows up later; that block simply fades in.
export function Stagger({ children }: { children: React.ReactNode }) {
  let index = 0;
  return (
    <>
      {Children.map(children, (child) => {
        if (!isValidElement(child)) return child;
        return <Appear index={index++}>{child}</Appear>;
      })}
    </>
  );
}

// Pressable that shrinks a little under the finger and springs back.
export function PressableScale({
  style,
  scaleTo = 0.97,
  children,
  ...props
}: Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  children: React.ReactNode;
}) {
  const scale = useSharedValue(1);
  const animated = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  return (
    <Pressable
      {...props}
      onPressIn={(event) => {
        scale.set(withSpring(scaleTo, { damping: 18, stiffness: 400, reduceMotion: ReduceMotion.System }));
        props.onPressIn?.(event);
      }}
      onPressOut={(event) => {
        scale.set(withSpring(1, { damping: 14, stiffness: 300, reduceMotion: ReduceMotion.System }));
        props.onPressOut?.(event);
      }}
    >
      <Animated.View style={[style, animated]}>{children}</Animated.View>
    </Pressable>
  );
}

// Live dot with an expanding ring ("online", "searching").
export function LivePulse({ color, size = 10, active = true }: { color: string; size?: number; active?: boolean }) {
  const progress = useSharedValue(0);
  useEffect(() => {
    if (!active) {
      progress.set(0);
      return;
    }
    progress.set(withRepeat(
      withTiming(1, { duration: 1600, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.System }),
      -1,
      false,
    ));
  }, [active, progress]);
  const ring = useAnimatedStyle(() => ({
    opacity: 0.55 * (1 - progress.value),
    transform: [{ scale: 1 + progress.value * 1.8 }],
  }));
  return (
    <Animated.View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {active ? (
        <Animated.View
          style={[{ position: 'absolute', width: size, height: size, borderRadius: size / 2, backgroundColor: color }, ring]}
        />
      ) : null}
      <Animated.View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: color }} />
    </Animated.View>
  );
}

// Slow up-and-down float, for empty-state illustrations.
export function Float({ children, distance = 5 }: { children: React.ReactNode; distance?: number }) {
  const y = useSharedValue(0);
  useEffect(() => {
    y.set(withRepeat(
      withSequence(
        withTiming(-distance, { duration: 1300, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.System }),
        withTiming(0, { duration: 1300, easing: Easing.inOut(Easing.sin), reduceMotion: ReduceMotion.System }),
      ),
      -1,
      false,
    ));
  }, [distance, y]);
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: y.value }] }));
  return <Animated.View style={style}>{children}</Animated.View>;
}

// Tab icon that pops up when its tab becomes active.
export function useTabPop(focused: boolean) {
  const value = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    value.set(withSpring(focused ? 1 : 0, { damping: 12, stiffness: 220, reduceMotion: ReduceMotion.System }));
  }, [focused, value]);
  return useAnimatedStyle(() => ({
    transform: [{ translateY: -2 * value.value }, { scale: 1 + 0.12 * value.value }],
  }));
}

export function TabPop({ focused, children }: { focused: boolean; children: React.ReactNode }) {
  const style = useTabPop(focused);
  return <Animated.View style={style}>{children}</Animated.View>;
}
