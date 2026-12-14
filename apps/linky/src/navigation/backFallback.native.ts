import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { BackHandler } from "react-native";
import { useGoBack } from "./navigate";
import { upOf, type Route } from "./routes";

/** Gives Android back the screen's own `onBack`, else the top bar's way one level up; open dialogs answer first. */
export const useBackFallback = (from: Route, onBack?: () => void): void => {
  const goBack = useGoBack();
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => {
          if (onBack) {
            onBack();
            return true;
          }
          if (upOf(from) === null) return false;
          goBack(from);
          return true;
        },
      );
      return () => subscription.remove();
    }, [from, goBack, onBack]),
  );
};
