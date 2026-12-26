import { duration } from "@linky-fit/ui";
import {
  use,
  useEffect,
  useMemo,
  useRef,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardChatScrollView,
  KeyboardController,
  KeyboardProvider,
  KeyboardStickyView,
  useKeyboardHandler,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBootStatus } from "../bootStatus";
import { ComposerDockContext } from "./composerDock";

const preloadKeyboard = () => {
  // Preloading takes the focus from a field that already has it, and closes its keyboard.
  if (!TextInput.State.currentlyFocusedInput()) KeyboardController.preload();
};

/** Preloading freezes the UI for up to 0.7 s, so it waits until the UI thread has drawn the first screen. */
const preloadKeyboardAfterNextFrame = () => {
  "worklet";
  requestAnimationFrame(() => runOnJS(preloadKeyboard)());
};

/** Tracks the on-screen keyboard frame by frame for everything below it. */
export function KeyboardRoot({ children }: { readonly children: ReactNode }) {
  const booted = useBootStatus()._tag === "Booted";
  useEffect(() => {
    if (!booted) return;
    const idle = requestIdleCallback(() =>
      runOnUI(preloadKeyboardAfterNextFrame)(),
    );
    return () => cancelIdleCallback(idle);
  }, [booted]);
  return <KeyboardProvider preload={false}>{children}</KeyboardProvider>;
}

/** Pads its bottom by the part of the keyboard that covers it, moving with the keyboard. */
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

/**
 * A conversation's list with its composer docked over the list's bottom edge and riding on the keyboard, which takes
 * over the bottom safe area it sits above. The list's frame never changes with the composer's height: its
 * `ChatScrollView` pads its content by that height instead, so a growing composer moves no layout.
 */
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
          // A sunk composer leaves the top of the dock empty, where touches belong to the list.
          pointerEvents="box-none"
          onLayout={(event) => height.set(event.nativeEvent.layout.height)}
        >
          <Animated.View style={sink}>{composer}</Animated.View>
        </KeyboardStickyView>
      </View>
    </ComposerDockContext>
  );
}

export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  /** Reports KeyboardChatScrollView's synthetic top content inset (dp), which Android applies via native translationY outside Fabric's measureInWindow. */
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  /** True while a message's lifted menu is up: if the keyboard was open as it lifted, the list ignores the keyboard leaving until the menu is gone. */
  readonly freeze?: SharedValue<boolean> | undefined;
};

const TAP_SLOP = 10;
const TAP_MAX_MS = 300;
const SETTLE = { duration: duration.base, easing: Easing.out(Easing.cubic) };

/**
 * Freezes the list while `lifted` if the keyboard was up as it turned true, so dismissing the keyboard under a lifted
 * menu moves nothing. Once `lifted` is false and the keyboard rests, the list unfreezes: a keyboard that came back
 * (Reply, Edit) finds the padding it left; a keyboard that stayed away leaves its padding to `settle`, which glides it
 * out, because `KeyboardChatScrollView` would otherwise drop the padding at once (a jump on Android, a gap on iOS).
 */
const useLiftFreeze = (
  lifted: SharedValue<boolean> | undefined,
  offset: number,
) => {
  const frozen = useSharedValue(false);
  const settle = useSharedValue(0);
  const heldPadding = useSharedValue(0);
  const keyboardMoving = useSharedValue(false);
  // Negative while the keyboard is up.
  const { height: keyboardOffset } = useReanimatedKeyboardAnimation();

  const release = () => {
    "worklet";
    if (keyboardMoving.get()) return;
    if (keyboardOffset.get() < 0) {
      frozen.set(false);
      return;
    }
    // In one frame, so the list trades the keyboard's padding for `settle` without moving.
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
        const height = -keyboardOffset.get();
        if (height <= 0) return;
        heldPadding.set(Math.max(height - offset, 0));
        frozen.set(true);
      } else if (!now && before && frozen.get()) release();
    },
    [offset],
  );

  return { frozen, settle };
};

/** An inverted conversation's scroll view inside a `ChatColumn`: its newest messages rest on the composer and lift with it, and a drag down pulls the keyboard away. */
export function ChatScrollView({
  onContentInsetTopChange,
  freeze,
  onLayout,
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
  // The controller caps padding at the viewport height and ignores its initial value.
  const laidOut = useSharedValue(false);
  const ready = useSharedValue(false);
  useAnimatedReaction(
    () => laidOut.get(),
    (measured) => {
      if (measured) requestAnimationFrame(() => ready.set(true));
    },
  );
  const extraContentPadding = useDerivedValue(
    () =>
      (dock && ready.get() ? dock.height.get() - dock.sunk.get() : 0) +
      settle.get(),
  );

  return (
    <KeyboardChatScrollView
      {...props}
      inverted
      offset={bottom}
      freeze={frozen}
      extraContentPadding={extraContentPadding}
      onLayout={(event) => {
        onLayout?.(event);
        if (event.nativeEvent.layout.height > 0) laidOut.set(true);
      }}
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      // Keep touch moves in empty row space reaching MessageGestures while the keyboard is open; dismiss on a plain tap instead.
      keyboardShouldPersistTaps="always"
      onScrollBeginDrag={(event) => {
        tap.current = null;
        onScrollBeginDrag?.(event);
      }}
      onTouchStart={(event) => {
        tap.current = Keyboard.isVisible()
          ? {
              x: event.nativeEvent.pageX,
              y: event.nativeEvent.pageY,
              at: Date.now(),
            }
          : null;
        onTouchStart?.(event);
      }}
      onTouchEnd={(event) => {
        const start = tap.current;
        tap.current = null;
        if (
          start &&
          Date.now() - start.at < TAP_MAX_MS &&
          Math.abs(event.nativeEvent.pageX - start.x) < TAP_SLOP &&
          Math.abs(event.nativeEvent.pageY - start.y) < TAP_SLOP
        ) {
          Keyboard.dismiss();
        }
        onTouchEnd?.(event);
      }}
      onTouchCancel={(event) => {
        tap.current = null;
        onTouchCancel?.(event);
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
