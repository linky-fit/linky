import { reloadAppAsync } from "expo";
import { Keyboard } from "react-native";
import { reloadIntoNewestUpdate } from "./otaUpdate.native";

let nextRestartTakesUpdate = false;

/** Makes the next restart load the downloaded update; other restarts skip it, as expo-updates queues it behind a running check. */
export const takeUpdateOnNextRestart = (): void => {
  nextRestartTakesUpdate = true;
};

/**
 * Starts the app over from its first module. A field still focused when the
 * reload unmounts it sends a blur command after the renderer is gone, which
 * crashes iOS, so the field is blurred a frame ahead.
 */
export const restartApp = (): void => {
  Keyboard.dismiss();
  requestAnimationFrame(
    () =>
      void (nextRestartTakesUpdate
        ? reloadIntoNewestUpdate(reloadAppAsync)
        : reloadAppAsync()),
  );
};
