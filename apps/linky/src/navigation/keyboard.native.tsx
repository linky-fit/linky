import { duration } from "@linky-fit/ui";
import {
  use,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Keyboard, Platform, ScrollView, StyleSheet, View } from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardChatScrollView,
  KeyboardProvider,
  KeyboardStickyView,
  useKeyboardHandler,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ComposerDockContext } from "./composerDock";

export function KeyboardRoot({ children }: { readonly children: ReactNode }) {
  return <KeyboardProvider>{children}</KeyboardProvider>;
}

export function KeyboardAvoiding({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      {children}
    </KeyboardAvoidingView>
  );
}

export function ChatColumn({
  list,
  composer,
}: {
  readonly list: ReactNode;
  readonly composer: ReactNode;
}) {
  const { bottom } = useSafeAreaInsets();
  const height = useSharedValue(0);
  const sunk = useSharedValue(0);
  const dock = useMemo(() => ({ height, sunk }), [height, sunk]);
  const sink = useAnimatedStyle(() => ({
    transform: [{ translateY: sunk.get() }],
  }));
  return (
    <ComposerDockContext value={dock}>
      <View style={styles.column}>
        {list}
        <KeyboardStickyView
          offset={{ opened: bottom }}
          style={styles.dock}
          pointerEvents="box-none"
          onLayout={(e) => height.set(e.nativeEvent.layout.height)}
        >
          <Animated.View style={sink}>{composer}</Animated.View>
        </KeyboardStickyView>
      </View>
    </ComposerDockContext>
  );
}

export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  readonly freeze?: SharedValue<boolean> | undefined;
};

const SETTLE = { duration: duration.base, easing: Easing.out(Easing.cubic) };

const useLiftFreeze = (
  lifted: SharedValue<boolean> | undefined,
  offset: number,
) => {
  const frozen = useSharedValue(false);
  const settle = useSharedValue(0);
  const heldPadding = useSharedValue(0);
  const keyboardMoving = useSharedValue(false);
  const { height: keyboardOffset } = useReanimatedKeyboardAnimation();

  const release = () => {
    "worklet";
    if (keyboardMoving.get()) return;
    if (keyboardOffset.get() < 0) {
      frozen.set(false);
      return;
    }
    frozen.set(false);
    settle.set(heldPadding.get());
    requestAnimationFrame(() => settle.set(withTiming(0, SETTLE)));
  };

  useKeyboardHandler(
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

  useAnimatedReaction(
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
  const tap = useRef<{ x: number; y: number; at: number } | null>(null);
  const dock = use(ComposerDockContext);
  const { frozen, settle } = useLiftFreeze(freeze, bottom);
  const mounted = useSharedValue(false);
  useAnimatedReaction(
    () => mounted.get(),
    (now) => {
      if (!now) requestAnimationFrame(() => mounted.set(true));
    },
  );
  const extraContentPadding = useDerivedValue(
    () =>
      (dock && mounted.get() ? dock.height.get() - dock.sunk.get() : 0) +
      settle.get(),
  );

  return (
    <KeyboardChatScrollView
      {...props}
      inverted
      offset={bottom}
      freeze={frozen}
      extraContentPadding={extraContentPadding}
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      keyboardShouldPersistTaps="always"
      onScrollBeginDrag={(e) => {
        tap.current = null;
        onScrollBeginDrag?.(e);
      }}
      onTouchStart={(e) => {
        tap.current = Keyboard.isVisible()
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
          Keyboard.dismiss();
        onTouchEnd?.(e);
      }}
      onTouchCancel={(e) => {
        tap.current = null;
        onTouchCancel?.(e);
      }}
      {...(onContentInsetTopChange
        ? {
            onContentInsetChange: (insets: { top: number }) =>
              onContentInsetTopChange(insets.top),
          }
        : {})}
    />
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  column: { flex: 1, minHeight: 0 },
  dock: { position: "absolute", left: 0, right: 0, bottom: 0 },
});
