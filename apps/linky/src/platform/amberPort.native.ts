import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { AmberPort } from "./amberPort";
export { deviceStorage as amberStorage } from "./deviceStorage.native";
export const modulePort =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeModule & AmberPort>("LinkyAmber")
    : null;
