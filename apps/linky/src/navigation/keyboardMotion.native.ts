import { duration, type RevealProgress } from "@linky-fit/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform } from "react-native";
import {
  KeyboardEvents,
  useKeyboardHandler,
} from "react-native-keyboard-controller";
import {
  Easing,
  runOnJS,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

const KEYBOARD_SHOW_FALLBACK_MS = 400;

/** Whether the on-screen keyboard is opening or closing right now. */
export const useKeyboardMoving = (): boolean => {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const subscriptions = [
      KeyboardEvents.addListener("keyboardWillShow", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardWillHide", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardDidShow", () => setMoving(false)),
      KeyboardEvents.addListener("keyboardDidHide", () => setMoving(false)),
    ];
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, []);
  return moving;
};

/**
 * Drives a composer header's opening reveal 1:1 with Android's IME animation on
 * the UI thread: arming before focusing holds the already-measured header at 0
 * until the keyboard starts rising, then tracks its exact frame progress.
 */
export const useKeyboardRevealSync = (): {
  readonly progress: RevealProgress | undefined;
  readonly arm: () => void;
} => {
  const progress = useSharedValue(-1);
  const rising = useSharedValue(false);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearFallback = useCallback(() => {
    if (fallbackTimer.current !== null) {
      clearTimeout(fallbackTimer.current);
      fallbackTimer.current = null;
    }
  }, []);

  useEffect(() => clearFallback, [clearFallback]);

  useKeyboardHandler(
    {
      onStart: (e) => {
        "worklet";
        if (progress.get() < 0) return;
        if (e.height > 0) {
          rising.set(true);
          runOnJS(clearFallback)();
        } else if (rising.get()) {
          // Dismissed mid-rise (e.g. Back pressed): hand back to normal Reveal so the bar never collapses to 0.
          rising.set(false);
          progress.set(-1);
        }
      },
      onMove: (e) => {
        "worklet";
        if (progress.get() < 0 || !rising.get()) return;
        progress.set(e.progress);
      },
      onEnd: () => {
        "worklet";
        if (progress.get() < 0 || !rising.get()) return;
        rising.set(false);
        progress.set(-1);
      },
    },
    [clearFallback, progress, rising],
  );

  const arm = useCallback(() => {
    if (Platform.OS !== "android" || Keyboard.isVisible()) return;
    clearFallback();
    rising.set(false);
    progress.set(0);
    // If no soft keyboard opens (hardware keyboard or invisible test IME), reveal smoothly after a short beat.
    fallbackTimer.current = setTimeout(() => {
      fallbackTimer.current = null;
      if (!rising.get() && progress.get() >= 0) {
        progress.set(
          withTiming(
            1,
            { duration: duration.base, easing: Easing.out(Easing.cubic) },
            () => {
              progress.set(-1);
            },
          ),
        );
      }
    }, KEYBOARD_SHOW_FALLBACK_MS);
  }, [clearFallback, progress, rising]);

  return {
    progress: Platform.OS === "android" ? progress : undefined,
    arm,
  };
};
