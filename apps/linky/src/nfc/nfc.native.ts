import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { NfcWriteResult } from "./nfc";

/** modules/nfc; its events and pending link exist only on Android. */
declare class LinkyNfcModule extends NativeModule<{
  onWriteArmed: () => void;
  onLink: (event: { readonly url: string }) => void;
}> {
  isSupported(): boolean;
  writeUri(url: string): Promise<NfcWriteResult>;
  cancelWrite(): Promise<void>;
  getPendingLink(): string | null;
  clearPendingLink(): void;
}

const nfc = requireOptionalNativeModule<LinkyNfcModule>("LinkyNfc");
const androidNfc = Platform.OS === "android" ? nfc : null;

export const canWriteNfc = (): boolean => nfc?.isSupported() ?? false;

export const hasNfcWriteDialog = (): boolean => androidNfc !== null;

export const writeNfcUri = (url: string): Promise<NfcWriteResult> =>
  nfc === null
    ? Promise.resolve({ status: "unsupported" })
    : nfc.writeUri(url).catch(
        (error: unknown): NfcWriteResult => ({
          status: "error",
          message: String(error),
        }),
      );

export const cancelNfcWrite = (): void => void nfc?.cancelWrite();

export const onNfcWriteArmed = (listener: () => void): (() => void) => {
  const subscription = androidNfc?.addListener("onWriteArmed", listener);
  return () => subscription?.remove();
};

/** The link of a tag's text record, kept natively until cleared, as expo-linking keeps its URL. */
export const pendingNfcLink = (): string | null =>
  androidNfc?.getPendingLink() ?? null;

export const clearPendingNfcLink = (): void => androidNfc?.clearPendingLink();

export const onNfcLink = (listener: (url: string) => void): (() => void) => {
  const subscription = androidNfc?.addListener("onLink", ({ url }) =>
    listener(url),
  );
  return () => subscription?.remove();
};
