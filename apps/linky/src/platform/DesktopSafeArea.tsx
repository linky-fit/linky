import type { ReactNode } from "react";
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";

/** The top inset the desktop app's preload sets over its window buttons, which Electron reports as no safe area. */
const desktopTopInset = (): number => {
  if (typeof window === "undefined" || window.linkyDesktop === undefined)
    return 0;
  const inset = parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(
      "--safe-area-top",
    ),
  );
  return Number.isFinite(inset) ? inset : 0;
};

/** Keeps the top bar clear of the desktop app's window buttons and drag strip, as the Vite app's stylesheet does. */
export function DesktopSafeArea({
  children,
}: {
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const top = desktopTopInset();
  return top > insets.top ? (
    <SafeAreaInsetsContext.Provider value={{ ...insets, top }}>
      {children}
    </SafeAreaInsetsContext.Provider>
  ) : (
    children
  );
}
