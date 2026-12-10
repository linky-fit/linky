import {
  useCallback,
  useLayoutEffect,
  useRef,
  type ComponentProps,
  type ComponentRef,
  type ReactNode,
} from "react";
import { Keyboard, Platform, ScrollView, StyleSheet } from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardChatScrollView,
  KeyboardProvider,
  KeyboardStickyView,
} from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/** Tracks the on-screen keyboard frame by frame for everything below it. */
export function KeyboardRoot({ children }: { readonly children: ReactNode }) {
  return <KeyboardProvider>{children}</KeyboardProvider>;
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

/** Rides on top of the keyboard, which takes over the bottom safe area it sits above. */
export function KeyboardSticky({ children }: { readonly children: ReactNode }) {
  const { bottom } = useSafeAreaInsets();
  return (
    <KeyboardStickyView offset={{ opened: bottom }}>
      {children}
    </KeyboardStickyView>
  );
}

export type ChatScrollViewProps = ComponentProps<typeof ScrollView> & {
  /** Reports KeyboardChatScrollView's synthetic top content inset (dp), which Android applies via native translationY outside Fabric's measureInWindow. */
  readonly onContentInsetTopChange?: ((top: number) => void) | undefined;
  /** True while a row's swipe or held long press owns the touch: Fabric's UIScrollView keeps tracking behind child responders, and Android's would intercept a finger sliding to the lifted message's menu. */
  readonly touchHeld?: boolean | undefined;
};

const TAP_SLOP = 10;
const TAP_MAX_MS = 300;

/** An inverted conversation's scroll view: its newest messages lift with a `KeyboardSticky` composer, and a drag down pulls the keyboard away. */
export function ChatScrollView({
  ref,
  onContentInsetTopChange,
  touchHeld,
  scrollEnabled,
  onScroll,
  onScrollBeginDrag,
  onTouchStart,
  onTouchEnd,
  onTouchCancel,
  ...props
}: ChatScrollViewProps) {
  const { bottom } = useSafeAreaInsets();
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const tap = useRef<{ x: number; y: number; at: number } | null>(null);
  const lastScroll = useRef({ y: 0, insetTop: 0 });
  const touchStartY = useRef<number | null>(null);
  const locked = touchHeld === true;
  const prevLocked = useRef(false);

  const assignRef = useCallback(
    (node: ComponentRef<typeof ScrollView> | null) => {
      scrollRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref],
  );

  // Toggling scrollEnabled={false} mid-drag cancels UIScrollView's pan recognizer; settle any tiny pre-claim drift once locked.
  useLayoutEffect(() => {
    if (
      Platform.OS === "ios" &&
      locked &&
      !prevLocked.current &&
      touchStartY.current !== null
    ) {
      const target = Math.max(
        touchStartY.current,
        -lastScroll.current.insetTop,
      );
      scrollRef.current?.scrollTo({ y: target, animated: true });
    } else if (!locked && prevLocked.current) {
      touchStartY.current = null;
    }
    prevLocked.current = locked;
  }, [locked]);

  return (
    <KeyboardChatScrollView
      {...props}
      ref={assignRef}
      inverted
      offset={bottom}
      scrollEnabled={scrollEnabled !== false && !locked}
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      // Keep touch moves in empty row space reaching MessageGestures while the keyboard is open; dismiss on a plain tap instead.
      keyboardShouldPersistTaps="always"
      onScroll={(event) => {
        const { contentOffset, contentInset } = event.nativeEvent;
        lastScroll.current = {
          y: contentOffset.y,
          insetTop: contentInset?.top ?? 0,
        };
        onScroll?.(event);
      }}
      onScrollBeginDrag={(event) => {
        tap.current = null;
        onScrollBeginDrag?.(event);
      }}
      onTouchStart={(event) => {
        touchStartY.current = lastScroll.current.y;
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

const styles = StyleSheet.create({ fill: { flex: 1 } });
