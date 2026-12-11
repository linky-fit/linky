import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  useLastShown,
  type RevealProps,
  type RevealSunk,
} from "./reveal-props";
import { duration, enterScale, space } from "./tokens";

const OPEN_TIMING_X = {
  duration: duration.fast,
  easing: Easing.out(Easing.quad),
};
const OPEN_TIMING_Y = {
  duration: duration.base,
  easing: Easing.out(Easing.cubic),
};
const CLOSE_TIMING = {
  duration: duration.fast,
  easing: Easing.out(Easing.quad),
};

/**
 * Grows its children into their place and shrinks them out of it, on the UI
 * thread, so the elements beside them slide along instead of jumping. The
 * box stays mounted while collapsed, so an open never starts from a fresh
 * view whose first frame Reanimated has not styled yet.
 */
export function Reveal({ sunk, ...props }: RevealProps) {
  return sunk ? <Sinking {...props} sunk={sunk} /> : <Resizing {...props} />;
}

function Sinking({
  shown,
  sunk,
  children,
}: Pick<RevealProps, "shown" | "children"> & { sunk: RevealSunk }) {
  const drawn = useLastShown(shown, children);
  const progress = useSharedValue(shown ? 1 : 0);
  const height = useSharedValue(0);
  const measured = useRef(false);

  useLayoutEffect(() => {
    // Unmeasured, it cannot say how far it is hidden, so it arrives in place.
    progress.set(
      shown && !measured.current
        ? 1
        : withTiming(shown ? 1 : 0, shown ? OPEN_TIMING_Y : CLOSE_TIMING),
    );
  }, [progress, shown]);
  useAnimatedReaction(
    () => height.get() * (1 - progress.get()),
    (hidden) => sunk.set(hidden),
  );
  useEffect(() => () => sunk.set(0), [sunk]);
  const style = useAnimatedStyle(() => ({ opacity: progress.get() }));

  return (
    <Animated.View
      style={style}
      pointerEvents={shown ? "auto" : "none"}
      aria-hidden={!shown}
      onLayout={({ nativeEvent: { layout } }) => {
        measured.current = layout.height > 0;
        height.set(layout.height);
      }}
    >
      {drawn}
    </Animated.View>
  );
}

function Resizing({
  shown,
  axis,
  openProgress,
  children,
}: Omit<RevealProps, "sunk">) {
  const drawn = useLastShown(shown, children);
  // Children shown from the start lay out in place until measured; after that they are pinned at their own size, since a shrinking box would squeeze them.
  const [pinned, setPinned] = useState(!shown);
  const progress = useSharedValue(shown ? 1 : 0);
  const synced = useSharedValue(false);
  const wasShown = useRef(shown);
  const width = useSharedValue(0);
  const height = useSharedValue(0);

  // In the commit itself: a passive effect waits behind whatever the JS thread does next, e.g. a send.
  useLayoutEffect(() => {
    const opening = shown && !wasShown.current;
    wasShown.current = shown;
    if (opening && openProgress && openProgress.get() >= 0) {
      // External progress drives the reveal from 0 -> 1 on the UI thread; keep internal progress at 1 so handing back when openProgress resets to -1 is seamless.
      synced.set(true);
      progress.set(1);
      return;
    }
    if (!shown) synced.set(false);
    const timing = shown
      ? axis === "y"
        ? OPEN_TIMING_Y
        : OPEN_TIMING_X
      : CLOSE_TIMING;
    progress.set(withTiming(shown ? 1 : 0, timing));
  }, [axis, openProgress, progress, shown, synced]);

  const style = useAnimatedStyle((): ViewStyle => {
    const external = synced.get() && openProgress ? openProgress.get() : -1;
    const p = external >= 0 ? external : progress.get();
    // Horizontal slots pop round buttons in; vertical bands slide cleanly out without narrowing full-width bars.
    const transform =
      axis === "x"
        ? [{ scale: enterScale.pop + (1 - enterScale.pop) * p }]
        : [{ translateY: (1 - p) * space.xs }];
    // Clipped only while moving, so a settled child keeps touch targets that reach past it.
    const visible: ViewStyle = {
      opacity: p,
      transform,
      overflow: p < 1 ? "hidden" : "visible",
    };
    if (!pinned) return visible;
    return axis === "x"
      ? {
          ...visible,
          width: width.get() * p,
          // A collapsed slot must not raise the row it sits in.
          height: p > 0 ? height.get() : 0,
        }
      : { ...visible, height: height.get() * p };
  });
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    width.set(layout.width);
    // Smoothly animate height changes while already visible (e.g. switching between 1-line and 2-line reply quotes).
    const external = synced.get() && openProgress ? openProgress.get() : -1;
    const settledVisible =
      pinned && shown && axis === "y" && height.get() > 0 && external < 0;
    height.set(
      settledVisible ? withTiming(layout.height, OPEN_TIMING_Y) : layout.height,
    );
    if (!pinned) setPinned(true);
  };

  return (
    <Animated.View
      style={style}
      pointerEvents={shown ? "auto" : "none"}
      aria-hidden={!shown}
    >
      <View
        style={pinned && (axis === "x" ? styles.pinnedX : styles.pinnedY)}
        onLayout={measure}
      >
        {drawn}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pinnedX: { position: "absolute", top: 0, left: 0 },
  pinnedY: { position: "absolute", top: 0, left: 0, right: 0 },
});
