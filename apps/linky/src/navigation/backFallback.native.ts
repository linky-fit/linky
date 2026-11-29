import { router, useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { BackHandler } from "react-native";
import { pathOf, upOf, type Destination } from "./routes";

/** Gives Android back the fallback of `goBack` while nothing is behind the focused screen; open dialogs answer first. */
export const useBackFallback = (from: Destination): void => {
  const up = upOf(from);
  const upPath = up === null ? null : pathOf(up);
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (upPath === null || router.canGoBack()) return false;
          router.replace(upPath);
          return true;
        },
      );
      return () => subscription.remove();
    }, [upPath]),
  );
};
