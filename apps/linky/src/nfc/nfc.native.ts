import type { Translate } from "@linky-fit/linky-core/i18n/index";
import { requireOptionalNativeModule, type NativeModule } from "expo";
import { Platform } from "react-native";
import type { NfcReadResult, NfcWriteResult } from "./nfc";

const prompts = (t: Translate, action: "read" | "write" | "replace") => ({
  ready: t(action === "replace" ? "nfcIosAgain" : "nfcIosReady"),
  oneOnly: t("nfcOneOnly"),
  incompatible: t("nfcIncompatible"),
  readOnly: t("nfcReadOnly"),
  unchanged: t("nfcUnchanged"),
  noSpace: t("nfcNoSpace"),
  saved: t("nfcSaved"),
  scanned: t("nfcScanned"),
  noLink: t("nfcNoLink"),
  failed: t(action === "read" ? "nfcReadFailed" : "nfcWriteFailed"),
});

/** modules/nfc; its events and pending link exist only on Android. */
declare class LinkyNfcModule extends NativeModule<{
  onWriteArmed: () => void;
  onLink: (event: { readonly url: string }) => void;
}> {
  isSupported(): boolean;
  writeUri(
    url: string,
    replacing: string | null,
    copy?: ReturnType<typeof prompts>,
  ): Promise<NfcWriteResult>;
  readTag(copy: ReturnType<typeof prompts>): Promise<NfcReadResult>;
  cancelRead(): Promise<void>;
  cancelWrite(): Promise<void>;
  getPendingLink(): string | null;
  clearPendingLink(): void;
}

const nfc = requireOptionalNativeModule<LinkyNfcModule>("LinkyNfc");
const androidNfc = Platform.OS === "android" ? nfc : null;
const iosNfc = Platform.OS === "ios" ? nfc : null;

export const canReadNfc = (): boolean => iosNfc?.isSupported() ?? false;
export const cancelNfcRead = (): void => void iosNfc?.cancelRead();
export const readNfcTag = async (t: Translate): Promise<NfcReadResult> => {
  if (!iosNfc) return { status: "unsupported" };
  try {
    return await iosNfc.readTag(prompts(t, "read"));
  } catch {
    return { status: "error" };
  }
};

export const canWriteNfc = (): boolean => nfc?.isSupported() ?? false;

export const writeNfcUri = async (
  url: string,
  replacing: string | null,
  t: Translate,
): Promise<NfcWriteResult> => {
  if (!nfc) return { status: "unsupported" };
  try {
    return iosNfc
      ? await iosNfc.writeUri(
          url,
          replacing,
          prompts(t, replacing ? "replace" : "write"),
        )
      : await nfc.writeUri(url, replacing);
  } catch {
    return { status: "error" };
  }
};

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
