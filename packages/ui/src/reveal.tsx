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

const TIMING_FAST = {
  duration: duration.fast,
  easing: Easing.out(Easing.quad),
};
const TIMING_Y = {
  duration: duration.base,
  easing: Easing.out(Easing.cubic),
};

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
    progress.set(
      shown && !measured.current
        ? 1
        : withTiming(shown ? 1 : 0, shown ? TIMING_Y : TIMING_FAST),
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
  const [pinned, setPinned] = useState(!shown);
  const progress = useSharedValue(shown ? 1 : 0);
  const synced = useSharedValue(false);
  const wasShown = useRef(shown);
  const width = useSharedValue(0);
  const height = useSharedValue(0);

  useLayoutEffect(() => {
    const opening = shown && !wasShown.current;
    wasShown.current = shown;
    if (opening && openProgress && openProgress.get() >= 0) {
      synced.set(true);
      progress.set(1);
      return;
    }
    if (!shown) synced.set(false);
    progress.set(
      withTiming(shown ? 1 : 0, shown && axis === "y" ? TIMING_Y : TIMING_FAST),
    );
  }, [axis, openProgress, progress, shown, synced]);

  const style = useAnimatedStyle((): ViewStyle => {
    const external = synced.get() && openProgress ? openProgress.get() : -1;
    const p = external >= 0 ? external : progress.get();
    const visible: ViewStyle = {
      opacity: p,
      transform:
        axis === "x"
          ? [{ scale: enterScale.pop + (1 - enterScale.pop) * p }]
          : [{ translateY: (1 - p) * space.xs }],
      overflow: p < 1 ? "hidden" : "visible",
    };
    if (!pinned) return visible;
    return axis === "x"
      ? { ...visible, width: width.get() * p, height: p > 0 ? height.get() : 0 }
      : { ...visible, height: height.get() * p };
  });

  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    width.set(layout.width);
    const external = synced.get() && openProgress ? openProgress.get() : -1;
    const smooth =
      pinned && shown && axis === "y" && height.get() > 0 && external < 0;
    height.set(smooth ? withTiming(layout.height, TIMING_Y) : layout.height);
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
