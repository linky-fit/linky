import { useEffect, useState } from "react";
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import type { RevealProps } from "./reveal-props";
import { duration, enterScale } from "./tokens";

const TIMING = { duration: duration.fast, easing: Easing.out(Easing.quad) };

/**
 * Grows its children into their place and shrinks them out of it, on the UI
 * thread, so the elements beside them slide along instead of jumping.
 */
export function Reveal({ shown, axis, children }: RevealProps) {
  const [mounted, setMounted] = useState(shown);
  if (shown && !mounted) setMounted(true);
  // What leaves is drawn as it was last shown, since the caller no longer renders it.
  const [kept, setKept] = useState(children);
  if (shown && children !== kept) setKept(children);
  // Children shown from the start lay out in place until measured; after that they are pinned at their own size, since a shrinking box would squeeze them.
  const [pinned, setPinned] = useState(!shown);
  const progress = useSharedValue(shown ? 1 : 0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);

  useEffect(() => {
    progress.set(
      withTiming(shown ? 1 : 0, TIMING, (finished) => {
        if (finished && !shown) runOnJS(setMounted)(false);
      }),
    );
  }, [progress, shown]);

  const style = useAnimatedStyle((): ViewStyle => {
    const scale = enterScale.pop + (1 - enterScale.pop) * progress.get();
    // Clipped only while moving, so a settled child keeps touch targets that reach past it.
    const visible: ViewStyle = {
      opacity: progress.get(),
      transform: [{ scale }],
      overflow: progress.get() < 1 ? "hidden" : "visible",
    };
    if (!pinned) return visible;
    return axis === "x"
      ? {
          ...visible,
          width: width.get() * progress.get(),
          height: height.get(),
        }
      : { ...visible, height: height.get() * progress.get() };
  });
  const measure = ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    width.set(layout.width);
    height.set(layout.height);
    if (!pinned) setPinned(true);
  };

  if (!mounted) return null;
  return (
    <Animated.View style={style} pointerEvents={shown ? "auto" : "none"}>
      <View
        style={pinned && (axis === "x" ? styles.pinnedX : styles.pinnedY)}
        onLayout={measure}
      >
        {shown ? children : kept}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pinnedX: { position: "absolute", top: 0, left: 0 },
  pinnedY: { position: "absolute", top: 0, left: 0, right: 0 },
});
