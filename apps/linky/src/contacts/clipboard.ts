import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import * as Clipboard from "expo-clipboard";
import { useCallback } from "react";
import { Platform, Share } from "react-native";

export const useCopyText = (): ((value: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return useCallback(
    async (value: string) => {
      const copied = await Clipboard.setStringAsync(value).catch(() => false);
      pushToast(t(copied ? "copiedToClipboard" : "copyFailed"));
    },
    [pushToast, t],
  );
};

export const readClipboardText = (): Promise<string> =>
  Clipboard.getStringAsync().catch(() => "");

export const canShareText = (): boolean =>
  Platform.OS !== "web" || typeof globalThis.navigator?.share === "function";

const errField = (error: unknown, field: "message" | "name"): string => {
  if (typeof error !== "object" || error === null || !(field in error))
    return "";
  const v: unknown = Reflect.get(error, field);
  return typeof v === "string" ? v : "";
};

export const useShareText = (): ((message: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return useCallback(
    async (message: string) => {
      try {
        await Share.share({ message });
      } catch (e) {
        if (
          errField(e, "name") !== "AbortError" &&
          !/cancel|abort|dismiss/i.test(errField(e, "message"))
        )
          pushToast(t("shareFailed"));
      }
    },
    [pushToast, t],
  );
};
