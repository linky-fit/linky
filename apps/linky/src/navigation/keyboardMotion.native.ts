import { duration, type RevealProgress } from "@linky-fit/ui";
import { router, useFocusEffect } from "expo-router";
import * as React from "react";
import { BackHandler, Keyboard, Platform } from "react-native";
import * as KC from "react-native-keyboard-controller";
import * as Re from "react-native-reanimated";
import { routePath, upOf, type Route } from "./routes";
const KB_EVENTS = [
  ["keyboardWillShow", true],
  ["keyboardWillHide", true],
  ["keyboardDidShow", false],
  ["keyboardDidHide", false],
] as const;
export const useKeyboardMoving = (): boolean => {
  const [moving, setMoving] = React.useState(false);
  React.useEffect(() => {
    const subs = KB_EVENTS.map(([ev, v]) =>
      KC.KeyboardEvents.addListener(ev, () => setMoving(v)),
    );
    return () => subs.forEach((s) => s.remove());
  }, []);
  return moving;
};
export const useKeyboardRevealSync = (): {
  readonly progress: RevealProgress | undefined;
  readonly arm: () => void;
} => {
  const progress = Re.useSharedValue(-1);
  const rising = Re.useSharedValue(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearFallback = React.useCallback(() => {
    if (timer.current === null) return;
    clearTimeout(timer.current);
    timer.current = null;
  }, []);
  React.useEffect(() => clearFallback, [clearFallback]);
  KC.useKeyboardHandler(
    {
      onStart: (e) => {
        "worklet";
        if (progress.get() < 0) return;
        if (e.height > 0) {
          rising.set(true);
          Re.runOnJS(clearFallback)();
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
  const arm = React.useCallback(() => {
    if (Platform.OS !== "android" || Keyboard.isVisible()) return;
    clearFallback();
    rising.set(false);
    progress.set(0);
    timer.current = setTimeout(() => {
      timer.current = null;
      if (!rising.get() && progress.get() >= 0)
        progress.set(
          Re.withTiming(
            1,
            { duration: duration.base, easing: Re.Easing.out(Re.Easing.cubic) },
            () => progress.set(-1),
          ),
        );
    }, 400);
  }, [clearFallback, progress, rising]);
  return { progress: Platform.OS === "android" ? progress : undefined, arm };
};
export const useBackFallback = (from: Route, onBack?: () => void): void => {
  const up = upOf(from);
  const upPath = up && routePath(up);
  useFocusEffect(
    React.useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (onBack) return (onBack(), true);
        if (!upPath || router.canGoBack()) return false;
        router.replace(upPath);
        return true;
      });
      return () => sub.remove();
    }, [onBack, upPath]),
  );
};
