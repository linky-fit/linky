import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { Nip55Port } from "./nip55Port";
export { deviceStorage as signerStorage } from "./deviceStorage.native";
export const modulePort =
  Platform.OS === "android"
    ? requireOptionalNativeModule<NativeModule & Nip55Port>("LinkyNip55")
    : null;
