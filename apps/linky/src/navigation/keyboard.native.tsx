import { duration } from "@linky-fit/ui";
import * as React from "react";
import * as RN from "react-native";
import * as KC from "react-native-keyboard-controller";
import Animated, * as Re from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ComposerDockContext } from "./navigate";
export const KeyboardRoot = ({
  children,
}: {
  readonly children: React.ReactNode;
}) => <KC.KeyboardProvider>{children}</KC.KeyboardProvider>;
export const KeyboardAvoiding = ({
  children,
}: {
  readonly children: React.ReactNode;
}) => (
  <KC.KeyboardAvoidingView behavior="padding" style={styles.fill}>
    {children}
  </KC.KeyboardAvoidingView>
);
export function ChatColumn({
  list,
  composer,
}: {
  readonly list: React.ReactNode;
  readonly composer: React.ReactNode;
}) {
  const { bottom } = useSafeAreaInsets();
  const height = Re.useSharedValue(0);
  const sunk = Re.useSharedValue(0);
  const dock = React.useMemo(() => ({ height, sunk }), [height, sunk]);
  const sink = Re.useAnimatedStyle(() => ({
    transform: [{ translateY: sunk.get() }],
  }));
  return (
    <ComposerDockContext value={dock}>
      <RN.View style={styles.column}>
        {list}
        <KC.KeyboardStickyView
          offset={{ opened: bottom }}
          style={styles.dock}
          pointerEvents="box-none"
          onLayout={(e) => height.set(e.nativeEvent.layout.height)}
        >
          <Animated.View style={sink}>{composer}</Animated.View>
        </KC.KeyboardStickyView>
      </RN.View>
    </ComposerDockContext>
  );
}
export type ChatScrollViewProps = React.ComponentProps<typeof RN.ScrollView> & {
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  readonly freeze?: Re.SharedValue<boolean> | undefined;
};
const SETTLE = {
  duration: duration.base,
  easing: Re.Easing.out(Re.Easing.cubic),
};
const useLiftFreeze = (
  lifted: Re.SharedValue<boolean> | undefined,
  offset: number,
) => {
  const frozen = Re.useSharedValue(false);
  const settle = Re.useSharedValue(0);
  const heldPadding = Re.useSharedValue(0);
  const keyboardMoving = Re.useSharedValue(false);
  const { height: keyboardOffset } = KC.useReanimatedKeyboardAnimation();
  const release = () => {
    "worklet";
    if (keyboardMoving.get()) return;
    frozen.set(false);
    if (keyboardOffset.get() < 0) return;
    settle.set(heldPadding.get());
    requestAnimationFrame(() => settle.set(Re.withTiming(0, SETTLE)));
  };
  KC.useKeyboardHandler(
    {
      onStart: () => {
        "worklet";
        keyboardMoving.set(true);
      },
      onEnd: () => {
        "worklet";
        keyboardMoving.set(false);
        if (frozen.get() && !lifted?.get()) release();
      },
    },
    [lifted],
  );
  Re.useAnimatedReaction(
    () => lifted?.get() ?? false,
    (now, before) => {
      if (now && !before) {
        const h = -keyboardOffset.get();
        if (h <= 0) return;
        heldPadding.set(Math.max(h - offset, 0));
        frozen.set(true);
      } else if (!now && before && frozen.get()) release();
    },
    [offset],
  );
  return { frozen, settle };
};
export function ChatScrollView({
  onContentInsetTopChange,
  freeze,
  onScrollBeginDrag,
  onTouchStart,
  onTouchEnd,
  onTouchCancel,
  ...props
}: ChatScrollViewProps) {
  const { bottom } = useSafeAreaInsets();
  const tap = React.useRef<{ x: number; y: number; at: number } | null>(null);
  const dock = React.use(ComposerDockContext);
  const { frozen, settle } = useLiftFreeze(freeze, bottom);
  const mounted = Re.useSharedValue(false);
  Re.useAnimatedReaction(
    () => mounted.get(),
    (now) => {
      if (!now) requestAnimationFrame(() => mounted.set(true));
    },
  );
  const extraContentPadding = Re.useDerivedValue(
    () =>
      (dock && mounted.get() ? dock.height.get() - dock.sunk.get() : 0) +
      settle.get(),
  );
  return (
    <KC.KeyboardChatScrollView
      {...props}
      inverted
      offset={bottom}
      freeze={frozen}
      extraContentPadding={extraContentPadding}
      keyboardDismissMode={RN.Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyboardShouldPersistTaps="always"
      onScrollBeginDrag={(e) => {
        tap.current = null;
        onScrollBeginDrag?.(e);
      }}
      onTouchStart={(e) => {
        tap.current = RN.Keyboard.isVisible()
          ? { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, at: Date.now() }
          : null;
        onTouchStart?.(e);
      }}
      onTouchEnd={(e) => {
        const s = tap.current;
        tap.current = null;
        if (
          s &&
          Date.now() - s.at < 300 &&
          Math.abs(e.nativeEvent.pageX - s.x) < 10 &&
          Math.abs(e.nativeEvent.pageY - s.y) < 10
        )
          RN.Keyboard.dismiss();
        onTouchEnd?.(e);
      }}
      onTouchCancel={(e) => {
        tap.current = null;
        onTouchCancel?.(e);
      }}
      {...(onContentInsetTopChange && {
        onContentInsetChange: (i: { top: number }) =>
          onContentInsetTopChange(i.top),
      })}
    />
  );
}
const styles = RN.StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, minHeight: 0 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
