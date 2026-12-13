import { useEffect, useState } from "react";
import { AppState } from "react-native";

const desktop = () =>
  typeof window !== "undefined" && window.linkyDesktop !== undefined;

/** Electron keeps AppState active for relay subscriptions even while hidden. */
export const useAppActive = (): boolean => {
  const [active, setActive] = useState(() =>
    desktop() ? document.hasFocus() : AppState.currentState === "active",
  );
  useEffect(() => {
    if (desktop()) {
      const update = () => setActive(document.hasFocus());
      window.addEventListener("focus", update);
      window.addEventListener("blur", update);
      update();
      return () => {
        window.removeEventListener("focus", update);
        window.removeEventListener("blur", update);
      };
    }
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  return active;
};
