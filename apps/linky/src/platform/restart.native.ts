import { reloadAppAsync } from "expo";
import { Keyboard } from "react-native";
import { reloadIntoNewestUpdate } from "./otaUpdate.native";

/**
 * Starts the app over from its first module, on the newest downloaded update.
 * A field still focused when the reload unmounts it sends a blur command after
 * the renderer is gone, which crashes iOS, so the field is blurred a frame ahead.
 */
export const restartApp = (): void => {
  Keyboard.dismiss();
  requestAnimationFrame(() => void reloadIntoNewestUpdate(reloadAppAsync));
};
