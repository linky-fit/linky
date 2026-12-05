import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { BackHandler } from "react-native";
import { routePath, upOf, type Route } from "./routes";

/**
 * Gives Android back the screen's own `onBack`, else the fallback of `goBack`
 * while nothing is behind the focused screen; open dialogs answer first.
 */
export const useBackFallback = (from: Route, onBack?: () => void): void => {
  const up = upOf(from);
  const upPath = up === null ? null : routePath(up);
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (onBack) {
            onBack();
            return true;
          }
          if (upPath === null || router.canGoBack()) return false;
          router.replace(upPath);
          return true;
        },
      );
      return () => subscription.remove();
    }, [onBack, upPath]),
  );
};
