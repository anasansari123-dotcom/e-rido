import { useEventListener } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useCallback, useEffect, useRef } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { colors } from './theme';

// 720x1560 H.264 Main profile, no B-frames, faststart: decodes smoothly on low-end Android.
const INTRO = require('../assets/intro-mobile.mp4');
const PLAY_MS = 4000; // video length
const FALLBACK_MS = 8000; // never block the app if the video cannot play
const BG = '#E8ECEE'; // matches the first video frame and the native splash background

// Keep the native splash up until the first video frame is on screen, so nothing flashes in between.
SplashScreen.preventAutoHideAsync().catch(() => {});
let splashHidden = false;
function hideSplash() {
  if (splashHidden) return;
  splashHidden = true;
  SplashScreen.hideAsync().catch(() => {});
}

export function IntroVideo({ onFinished, waiting = false }: { onFinished: () => void; waiting?: boolean }) {
  const done = useRef(false);
  const started = useRef(false);
  const playTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onFinishedRef = useRef(onFinished);
  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  // Start playing inside the setup callback so no frame is lost waiting for an effect.
  const player = useVideoPlayer(INTRO, (instance) => {
    instance.muted = true;
    instance.loop = false;
    instance.play();
  });

  const finish = useCallback(() => {
    if (done.current) return;
    done.current = true;
    hideSplash();
    if (playTimer.current) clearTimeout(playTimer.current);
    onFinishedRef.current();
  }, []);

  const startClock = useCallback(() => {
    if (started.current || done.current) return;
    started.current = true;
    // Small margin so the last frame is shown before we move on.
    playTimer.current = setTimeout(finish, PLAY_MS + 150);
  }, [finish]);

  useEventListener(player, 'playingChange', ({ isPlaying }) => {
    if (isPlaying) {
      startClock();
    } else if (!done.current && started.current && player.currentTime < player.duration - 0.2) {
      // Android can pause the player while the app is still starting up: resume it.
      player.play();
    }
  });

  useEventListener(player, 'playToEnd', () => finish());

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'readyToPlay' && !done.current) player.play();
    if (status === 'error') finish();
  });

  useEffect(() => {
    const fallback = setTimeout(finish, FALLBACK_MS);
    return () => {
      clearTimeout(fallback);
      if (playTimer.current) clearTimeout(playTimer.current);
    };
  }, [finish]);

  return (
    <View style={styles.wrap}>
      <VideoView
        player={player}
        style={styles.video}
        contentFit="cover"
        nativeControls={false}
        playsInline
        allowsPictureInPicture={false}
        pointerEvents="none"
        onFirstFrameRender={hideSplash}
      />
      {waiting ? (
        // Video is over but the app is still loading: show progress instead of a frozen frame.
        <View style={styles.loader} pointerEvents="none">
          <ActivityIndicator size="small" color={colors.green} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: BG,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  video: {
    width: '100%',
    height: '100%',
    backgroundColor: BG,
  },
  loader: {
    position: 'absolute',
    bottom: 72,
    alignSelf: 'center',
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 999,
    padding: 10,
  },
});
