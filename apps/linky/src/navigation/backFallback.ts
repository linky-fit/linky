import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { useGoBack } from "./navigate";
import { upOf, type Route } from "./routes";

/** A dialog takes Escape itself and may still be in the page while it animates out. */
const dialogOpen = () =>
  document.querySelector("dialog[open], [role=dialog], [role=alertdialog]") !==
  null;

/**
 * The browser's back button belongs to the browser; Escape does what the top
 * bar's back does: the screen's own `onBack`, else one level up.
 */
export const useBackFallback = (from: Route, onBack?: () => void): void => {
  const goBack = useGoBack();
  useFocusEffect(
    useCallback(() => {
      if (typeof window === "undefined") return;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key !== "Escape" || event.defaultPrevented) return;
        if (event.isComposing || dialogOpen()) return;
        if (onBack) onBack();
        else if (upOf(from) !== null) goBack(from);
        else return;
        event.preventDefault();
      };
      window.addEventListener("keydown", onKeyDown);
      return () => window.removeEventListener("keydown", onKeyDown);
    }, [from, goBack, onBack]),
  );
};
