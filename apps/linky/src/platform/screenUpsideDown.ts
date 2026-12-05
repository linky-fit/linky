import { useSyncExternalStore } from "react";

const subscribeScreenOrientation = (onChange: () => void): (() => void) => {
  window.screen.orientation?.addEventListener("change", onChange);
  return () =>
    window.screen.orientation?.removeEventListener("change", onChange);
};

const isScreenUpsideDown = (): boolean =>
  window.screen.orientation?.angle === 180;

/** Whether the browser turned the whole page upside down for the person across. */
export const useScreenUpsideDown = (): boolean =>
  useSyncExternalStore(
    subscribeScreenOrientation,
    isScreenUpsideDown,
    () => false,
  );
