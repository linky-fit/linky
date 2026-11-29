import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** The app is in the foreground (the page visible on the web). */
export const useAppActive = (): boolean => {
  const [active, setActive] = useState(AppState.currentState === "active");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) =>
      setActive(state === "active"),
    );
    return () => subscription.remove();
  }, []);
  return active;
};
