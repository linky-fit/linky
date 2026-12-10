import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { PanResponder, StyleSheet, View } from "react-native";
import type {
  GestureResponderEvent,
  PanResponderGestureState,
} from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { getVariableValue, useTheme } from "tamagui";
import { Icon } from "./icons";
import {
  swipeReplySystemEdge,
  swipeReplyThreshold,
  swipeReplyTravel,
  type SwipeReplyProps,
} from "./swipe-reply-props";
import { size, space } from "./tokens";

// Horizontal travel before the bubble takes the touch, so taps, long presses and the list's scroll stay where they are.
const SWIPE_SLOP = 10;
const RELEASE_SPRING = { damping: 22, stiffness: 320, mass: 0.85 };
const ICON_POP_SPRING = { damping: 14, stiffness: 320 };
const INDICATOR_SIZE = size.controlSm;

const isReplySwipe = (
  _event: GestureResponderEvent,
  state: PanResponderGestureState,
) =>
  state.dx > SWIPE_SLOP &&
  state.dx > 1.5 * Math.abs(state.dy) &&
  // x0 is set only once a gesture is granted.
  state.moveX - state.dx > swipeReplySystemEdge;

/**
 * Wraps a message row on native so dragging right reveals a reply indicator
 * beside the bubble, arms with rubber-band resistance at `swipeReplyThreshold`,
 * and triggers the reply only when the finger lifts while armed.
 */
export function SwipeReply({
  onSwipeReply,
  onSwipeArm,
  onSwipeStart,
  onSwipeEnd,
  children,
}: SwipeReplyProps) {
  const theme = useTheme();
  const translateX = useSharedValue(0);
  const armed = useSharedValue(0);
  const iconPop = useSharedValue(1);

  const replyRef = useRef(onSwipeReply);
  const armRef = useRef(onSwipeArm);
  const startRef = useRef(onSwipeStart);
  const endRef = useRef(onSwipeEnd);
  useLayoutEffect(() => {
    replyRef.current = onSwipeReply;
    armRef.current = onSwipeArm;
    startRef.current = onSwipeStart;
    endRef.current = onSwipeEnd;
  }, [onSwipeArm, onSwipeEnd, onSwipeReply, onSwipeStart]);

  const armedRef = useRef(false);
  const activeRef = useRef(false);
  // PanResponder zeroes dx and dy when it grants the gesture, so keep the travel that claimed it.
  const claimed = useRef(0);

  useEffect(
    () => () => {
      if (activeRef.current) {
        activeRef.current = false;
        endRef.current?.();
      }
    },
    [],
  );

  const responder = useMemo(() => {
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
        armRef.current?.();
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
      if (activeRef.current) {
        activeRef.current = false;
        endRef.current?.();
      }
      if (shouldReply) replyRef.current?.();
    };
    const claims = (
      event: GestureResponderEvent,
      state: PanResponderGestureState,
    ) => {
      if (!replyRef.current) return false;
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
        activeRef.current = true;
        armedRef.current = false;
        armed.set(0);
        iconPop.set(1);
        startRef.current?.();
        update(claimed.current);
      },
      onPanResponderMove: (_event, state) => update(claimed.current + state.dx),
      onPanResponderRelease: () => settle(true),
      onPanResponderTerminate: () => settle(false),
    });
  }, [armed, iconPop, translateX]);

  const bubbleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.get() }],
  }));

  const indicatorStyle = useAnimatedStyle(() => {
    const progress = interpolate(
      translateX.get(),
      [SWIPE_SLOP, swipeReplyThreshold],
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

  if (!onSwipeReply) {
    return (
      <>
        {children({
          renderBubble: (content) => (
            <View style={styles.bubbleFrame}>{content}</View>
          ),
        })}
      </>
    );
  }

  const baseFill = String(getVariableValue(theme.surfaceRaised));
  const armedFill = String(getVariableValue(theme.accent));

  return (
    <View {...responder.panHandlers}>
      {children({
        renderBubble: (content) => (
          <View style={styles.bubbleFrame}>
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
            <Animated.View style={[styles.bubbleMotion, bubbleStyle]}>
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
