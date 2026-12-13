import { duration, type RevealProgress } from "@linky-fit/ui";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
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
import { routePath, upOf, type Route } from "./routes";

export const useKeyboardMoving = (): boolean => {
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const subs = [
      KeyboardEvents.addListener("keyboardWillShow", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardWillHide", () => setMoving(true)),
      KeyboardEvents.addListener("keyboardDidShow", () => setMoving(false)),
      KeyboardEvents.addListener("keyboardDidHide", () => setMoving(false)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);
  return moving;
};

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
          rising.set(false);
          progress.set(-1);
        }
      },
      onMove: (e) => {
        "worklet";
        if (progress.get() >= 0 && rising.get()) progress.set(e.progress);
      },
      onEnd: () => {
        "worklet";
        if (progress.get() >= 0 && rising.get()) {
          rising.set(false);
          progress.set(-1);
        }
      },
    },
    [clearFallback, progress, rising],
  );

  const arm = useCallback(() => {
    if (Platform.OS !== "android" || Keyboard.isVisible()) return;
    clearFallback();
    rising.set(false);
    progress.set(0);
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
    }, 400);
  }, [clearFallback, progress, rising]);

  return { progress: Platform.OS === "android" ? progress : undefined, arm };
};

export const useBackFallback = (from: Route, onBack?: () => void): void => {
  const up = upOf(from);
  const upPath = up === null ? null : routePath(up);
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (onBack) {
          onBack();
          return true;
        }
        if (upPath === null || router.canGoBack()) return false;
        router.replace(upPath);
        return true;
      });
      return () => sub.remove();
    }, [onBack, upPath]),
  );
};
