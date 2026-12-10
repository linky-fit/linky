import { useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { PanResponder, StyleSheet, View } from "react-native";
import type {
  GestureResponderEvent,
  GestureResponderHandlers,
  PanResponderGestureState,
} from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { getVariableValue, useTheme } from "tamagui";
import { heldTouch } from "./held-touch";
import { Icon } from "./icons";
import {
  swipeReplySystemEdge,
  swipeReplyThreshold,
  swipeReplyTravel,
  pressedMessageScale,
  type MessageGesturesProps,
} from "./message-gestures-props";
import { size, space } from "./tokens";

// Travel before a touch stops being a press: the bubble then takes a swipe, the list a scroll.
const SLOP = 10;
// As in Signal: the bubble starts giving way after 100ms and has shrunk when its menu opens at 400ms.
const PRESS_DELAY_MS = 100;
const LONG_PRESS_MS = 400;
const RELEASE_SPRING = { damping: 22, stiffness: 320, mass: 0.85 };
const ICON_POP_SPRING = { damping: 14, stiffness: 320 };
const INDICATOR_SIZE = size.controlSm;

const isReplySwipe = (
  _event: GestureResponderEvent,
  state: PanResponderGestureState,
) =>
  state.dx > SLOP &&
  state.dx > 1.5 * Math.abs(state.dy) &&
  // x0 is set only once a gesture is granted.
  state.moveX - state.dx > swipeReplySystemEdge;

const pointOf = (event: GestureResponderEvent) => ({
  x: event.nativeEvent.pageX,
  y: event.nativeEvent.pageY,
});

/**
 * Wraps a message bubble on native. A press shrinks the bubble until, held
 * long enough, `onLongPress` runs with the finger still down and the finger
 * goes on to steer `heldTouch`. Dragging right reveals a reply indicator,
 * arms with rubber-band resistance at `swipeReplyThreshold` and replies when
 * the finger lifts while armed.
 */
export function MessageGestures({
  onLongPress,
  onSwipeReply,
  onSwipeArm,
  onGestureStart,
  onGestureEnd,
  children,
}: MessageGesturesProps) {
  const theme = useTheme();
  const translateX = useSharedValue(0);
  const scale = useSharedValue(1);
  const armed = useSharedValue(0);
  const iconPop = useSharedValue(1);

  const callbacks = useRef({
    onLongPress,
    onSwipeReply,
    onSwipeArm,
    onGestureStart,
    onGestureEnd,
  });
  useLayoutEffect(() => {
    callbacks.current = {
      onLongPress,
      onSwipeReply,
      onSwipeArm,
      onGestureStart,
      onGestureEnd,
    };
  }, [onGestureEnd, onGestureStart, onLongPress, onSwipeArm, onSwipeReply]);

  // The gesture holding the touch away from the list, and how it gives the list back: the release a row had when it took the touch, even if the row lost its actions since.
  const owning = useRef<"swipe" | "hold" | null>(null);
  const giveBack = useRef<(() => void) | undefined>(undefined);
  const armedRef = useRef(false);
  // PanResponder zeroes dx and dy when it grants the gesture, so keep the travel that claimed it.
  const claimed = useRef(0);
  const pressedAt = useRef({ x: 0, y: 0 });
  const holdTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const takeTouch = useCallback((gesture: "swipe" | "hold") => {
    owning.current = gesture;
    giveBack.current = callbacks.current.onGestureEnd;
    callbacks.current.onGestureStart?.();
  }, []);
  const letTouchGo = useCallback(() => {
    owning.current = null;
    const end = giveBack.current;
    giveBack.current = undefined;
    end?.();
  }, []);

  // Cleared during the unmount's commit, before a pending hold can fire on a removed row.
  useLayoutEffect(() => {
    const timers = holdTimers.current;
    return () => {
      timers.splice(0).forEach(clearTimeout);
      if (owning.current) letTouchGo();
    };
  }, [letTouchGo]);

  const swipe = useMemo(() => {
    const update = (dx: number) => {
      translateX.set(swipeReplyTravel(dx));
      const nowArmed = dx >= swipeReplyThreshold;
      if (nowArmed && !armedRef.current) {
        armedRef.current = true;
        armed.set(withTiming(1, { duration: 100 }));
        iconPop.set(
          withSequence(
            withTiming(1.24, { duration: 85 }),
            withSpring(1, ICON_POP_SPRING),
          ),
        );
        callbacks.current.onSwipeArm?.();
      } else if (!nowArmed && armedRef.current) {
        armedRef.current = false;
        armed.set(withTiming(0, { duration: 100 }));
      }
    };
    const settle = (trigger: boolean) => {
      const shouldReply = trigger && armedRef.current;
      armedRef.current = false;
      claimed.current = 0;
      armed.set(withTiming(0, { duration: 120 }));
      translateX.set(withSpring(0, RELEASE_SPRING));
      if (owning.current === "swipe") letTouchGo();
      if (shouldReply) callbacks.current.onSwipeReply?.();
    };
    const claims = (
      event: GestureResponderEvent,
      state: PanResponderGestureState,
    ) => {
      if (!callbacks.current.onSwipeReply || owning.current === "hold")
        return false;
      const claim = isReplySwipe(event, state);
      if (claim) claimed.current = state.dx;
      return claim;
    };
    // PanResponder stores these callbacks; it does not call them during render.
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: claims,
      onMoveShouldSetPanResponderCapture: claims,
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: () => {
        takeTouch("swipe");
        armedRef.current = false;
        armed.set(0);
        iconPop.set(1);
        update(claimed.current);
      },
      onPanResponderMove: (_event, state) => update(claimed.current + state.dx),
      onPanResponderRelease: () => settle(true),
      onPanResponderTerminate: () => settle(false),
    });
  }, [armed, iconPop, letTouchGo, takeTouch, translateX]);

  const hold = useMemo((): GestureResponderHandlers => {
    const finish = () => {
      holdTimers.current.splice(0).forEach(clearTimeout);
      if (owning.current !== "hold") {
        scale.set(withSpring(1, RELEASE_SPRING));
        return;
      }
      // The menu's lifted copy covers the bubble by now, so it returns to size unseen.
      scale.set(1);
      letTouchGo();
    };
    const lift = () => {
      if (!callbacks.current.onLongPress) return finish();
      takeTouch("hold");
      heldTouch.start(pressedAt.current);
      callbacks.current.onLongPress();
    };
    return {
      onStartShouldSetResponder: () => Boolean(callbacks.current.onLongPress),
      onResponderGrant: (event) => {
        pressedAt.current = pointOf(event);
        holdTimers.current.push(
          setTimeout(
            () =>
              scale.set(
                withTiming(pressedMessageScale, {
                  duration: LONG_PRESS_MS - PRESS_DELAY_MS,
                  easing: Easing.inOut(Easing.quad),
                }),
              ),
            PRESS_DELAY_MS,
          ),
          setTimeout(lift, LONG_PRESS_MS),
        );
        // Not blocking the native responder leaves a scroll free to take the touch before the hold.
        return false;
      },
      onResponderMove: (event) => {
        const point = pointOf(event);
        if (owning.current === "hold") return heldTouch.move(point);
        const start = pressedAt.current;
        if (Math.hypot(point.x - start.x, point.y - start.y) > SLOP) finish();
      },
      onResponderRelease: (event) => {
        if (owning.current === "hold") heldTouch.release(pointOf(event));
        finish();
      },
      onResponderTerminationRequest: () => owning.current !== "hold",
      onResponderTerminate: finish,
    };
  }, [letTouchGo, scale, takeTouch]);

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }, { scale: scale.get() }],
  }));

  const indicatorStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      translateX.get(),
      [SLOP, swipeReplyThreshold],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity: progress,
      transform: [{ scale: (0.45 + 0.55 * progress) * iconPop.get() }],
    };
  });

  const armedLayerStyle = useAnimatedStyle(() => ({
    opacity: armed.get(),
  }));

  const baseFill = String(getVariableValue(theme.surfaceRaised));
  const armedFill = String(getVariableValue(theme.accent));

  return (
    <View {...swipe.panHandlers}>
      {children({
        renderBubble: (content) => (
          <View style={styles.bubbleFrame}>
            {onSwipeReply ? (
              <View pointerEvents="none" style={styles.indicatorSlot}>
                <Animated.View style={[styles.indicator, indicatorStyle]}>
                  <View style={[styles.badge, { backgroundColor: baseFill }]}>
                    <Icon name="Reply" size="sm" color="$colorMuted" />
                  </View>
                  <Animated.View
                    style={[
                      StyleSheet.absoluteFill,
                      styles.badge,
                      { backgroundColor: armedFill },
                      armedLayerStyle,
                    ]}
                  >
                    <Icon name="Reply" size="sm" color="$onAccent" />
                  </Animated.View>
                </Animated.View>
              </View>
            ) : null}
            <Animated.View style={[styles.bubbleMotion, bubbleStyle]} {...hold}>
              {content}
            </Animated.View>
          </View>
        ),
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bubbleFrame: {
    position: "relative",
    maxWidth: "100%",
  },
  bubbleMotion: {
    position: "relative",
    maxWidth: "100%",
  },
  indicatorSlot: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: space.xs,
    justifyContent: "center",
  },
  indicator: {
    width: INDICATOR_SIZE,
    height: INDICATOR_SIZE,
    borderRadius: INDICATOR_SIZE / 2,
    overflow: "hidden",
  },
  badge: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
