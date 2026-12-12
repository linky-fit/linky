import { use, useCallback, useLayoutEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import {
  GestureDetector,
  GestureStateManager,
  usePanGesture,
  type PanGestureConfig,
} from "react-native-gesture-handler";
import Animated, {
  Easing,
  measure,
  runOnJS,
  runOnUI,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  type AnimatedRef,
} from "react-native-reanimated";
import {
  pressedMessageScale,
  swipeReplySlop,
  swipeReplySystemEdge,
  swipeReplyThreshold,
  swipeReplyTravel,
  type MessageGesturesProps,
} from "./message-gestures-props";
import { MessageLiftContext, type MessageLift } from "./message-lift";

const PRESS_DELAY_MS = 100;
const LONG_PRESS_MS = 400;
const SWIPE_FAIL_Y = 12;
const RELEASE_SPRING = { damping: 22, stiffness: 320, mass: 0.85 };

type Callback = "onLongPress" | "onSwipeReply" | "onSwipeArm";

const publishHold = (
  lift: MessageLift,
  liftKey: string,
  row: AnimatedRef<View>,
  bubble: AnimatedRef<View>,
  finger: { x: number; y: number },
) => {
  "worklet";
  const host = measure(lift.hostView);
  const rowFrame = measure(row);
  const bubbleFrame = measure(bubble);
  if (!host || !rowFrame || !bubbleFrame) return;
  const offsetY = lift.frameOffsetY.get();
  const rel = (f: NonNullable<typeof rowFrame>) => ({
    x: f.pageX - host.pageX,
    y: f.pageY + offsetY - host.pageY,
    width: f.width,
    height: f.height,
  });
  lift.active.set(true);
  lift.finger.set({ ...finger, down: true, canceled: false });
  lift.source.set({
    row,
    hold: {
      id: performance.now(),
      liftKey,
      bubble: rel(bubbleFrame),
      row: rel(rowFrame),
      origin: { x: finger.x - host.pageX, y: finger.y - host.pageY },
      host: {
        pageX: host.pageX,
        pageY: host.pageY,
        width: host.width,
        height: host.height,
      },
    },
  });
};

export function MessageGestures({
  onLongPress,
  liftKey,
  onSwipeReply,
  onSwipeArm,
  children,
}: MessageGesturesProps) {
  const lift = use(MessageLiftContext);
  const rowRef = useAnimatedRef<View>();
  const bubbleRef = useAnimatedRef<View>();
  const translateX = useSharedValue(0);
  const scale = useSharedValue(1);
  const held = useSharedValue(false);
  const swiping = useSharedValue(false);
  const armed = useSharedValue(false);
  const swipeStartX = useSharedValue(0);

  const cbs = useRef({ onLongPress, onSwipeReply, onSwipeArm });
  useLayoutEffect(() => {
    cbs.current = { onLongPress, onSwipeReply, onSwipeArm };
  });
  const call = useCallback((name: Callback) => cbs.current[name]?.(), []);

  useLayoutEffect(() => {
    if (!lift) return;
    return () =>
      runOnUI(() => {
        if (held.get())
          lift.finger.set((f) =>
            f ? { ...f, down: false, canceled: true } : null,
          );
        if (swiping.get()) {
          lift.swipeTravel.set(0);
          lift.swipeArmed.set(false);
        }
      })();
  }, [held, lift, swiping]);

  const steering = lift !== null && liftKey !== undefined ? lift : null;
  const hold = usePanGesture(
    useMemo(
      (): PanGestureConfig => ({
        enabled: onLongPress !== undefined,
        activateAfterLongPress: LONG_PRESS_MS,
        onBegin: () => {
          "worklet";
          scale.set(
            withDelay(
              PRESS_DELAY_MS,
              withTiming(pressedMessageScale, {
                duration: LONG_PRESS_MS - PRESS_DELAY_MS,
                easing: Easing.inOut(Easing.quad),
              }),
            ),
          );
        },
        onActivate: (e) => {
          "worklet";
          held.set(true);
          if (steering && liftKey !== undefined)
            publishHold(steering, liftKey, rowRef, bubbleRef, {
              x: e.absoluteX,
              y: e.absoluteY,
            });
          runOnJS(call)("onLongPress");
        },
        onUpdate: (e) => {
          "worklet";
          steering?.finger.set({
            x: e.absoluteX,
            y: e.absoluteY,
            down: true,
            canceled: false,
          });
        },
        onDeactivate: (e) => {
          "worklet";
          steering?.finger.set({
            x: e.absoluteX,
            y: e.absoluteY,
            down: false,
            canceled: e.canceled,
          });
        },
        onFinalize: () => {
          "worklet";
          const hidden =
            steering !== null && steering.liftedKey.get() === liftKey;
          scale.set(hidden ? 1 : withSpring(1, RELEASE_SPRING));
          held.set(false);
        },
      }),
      [bubbleRef, call, held, liftKey, onLongPress, rowRef, scale, steering],
    ),
  );

  const swipe = usePanGesture(
    useMemo(
      (): PanGestureConfig => ({
        enabled: onSwipeReply !== undefined,
        maxPointers: 1,
        activeOffsetX: swipeReplySlop,
        failOffsetX: -swipeReplySlop,
        failOffsetY: [-SWIPE_FAIL_Y, SWIPE_FAIL_Y],
        onBegin: (e) => {
          "worklet";
          swipeStartX.set(e.absoluteX);
          if (e.absoluteX < swipeReplySystemEdge)
            GestureStateManager.fail(e.handlerTag);
        },
        onActivate: () => {
          "worklet";
          swiping.set(true);
          armed.set(false);
          if (!lift) return;
          const host = measure(lift.hostView);
          const bubble = measure(bubbleRef);
          if (host && bubble)
            lift.swipeAnchor.set({
              x: bubble.pageX - host.pageX,
              y:
                bubble.pageY +
                lift.frameOffsetY.get() -
                host.pageY +
                bubble.height / 2,
            });
        },
        onUpdate: (e) => {
          "worklet";
          const dx = e.absoluteX - swipeStartX.get();
          const travel = swipeReplyTravel(dx);
          translateX.set(travel);
          lift?.swipeTravel.set(travel);
          const nowArmed = dx >= swipeReplyThreshold;
          if (nowArmed === armed.get()) return;
          armed.set(nowArmed);
          lift?.swipeArmed.set(nowArmed);
          if (nowArmed) runOnJS(call)("onSwipeArm");
        },
        onDeactivate: (e) => {
          "worklet";
          const reply = !e.canceled && armed.get();
          armed.set(false);
          swiping.set(false);
          translateX.set(withSpring(0, RELEASE_SPRING));
          if (lift) {
            lift.swipeArmed.set(false);
            lift.swipeTravel.set(withSpring(0, RELEASE_SPRING));
          }
          if (reply) runOnJS(call)("onSwipeReply");
        },
      }),
      [
        armed,
        bubbleRef,
        call,
        lift,
        onSwipeReply,
        swipeStartX,
        swiping,
        translateX,
      ],
    ),
  );

  const liftedKey = lift?.liftedKey;
  const bubbleStyle = useAnimatedStyle(() => ({
    opacity: liftKey !== undefined && liftedKey?.get() === liftKey ? 0 : 1,
    transform: [{ translateX: translateX.get() }, { scale: scale.get() }],
  }));

  return (
    <GestureDetector gesture={swipe}>
      <View ref={rowRef} collapsable={false}>
        {children({
          renderBubble: (content) => (
            <View ref={bubbleRef} collapsable={false} style={styles.bubble}>
              <GestureDetector gesture={hold}>
                <Animated.View style={[styles.bubble, bubbleStyle]}>
                  {content}
                </Animated.View>
              </GestureDetector>
            </View>
          ),
        })}
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  bubble: { position: "relative", maxWidth: "100%" },
});
