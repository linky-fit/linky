import { usePushToast } from "@linky-fit/linky-core/react/shell";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import * as Clipboard from "expo-clipboard";
import { useCallback } from "react";
import { Platform, Share } from "react-native";

/** Copies `value` and says so in a toast. */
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

/** The clipboard's text; empty when it holds none or may not be read. */
export const readClipboardText = (): Promise<string> =>
  Clipboard.getStringAsync().catch(() => "");

/** The phones always have a share sheet; a browser only when it offers one. */
export const canShareText = (): boolean =>
  Platform.OS !== "web" || typeof globalThis.navigator?.share === "function";

const errorField = (error: unknown, field: "message" | "name"): string => {
  if (typeof error !== "object" || error === null || !(field in error))
    return "";
  const value: unknown = Reflect.get(error, field);
  return typeof value === "string" ? value : "";
};

/** The user closed the sheet; anything else is a failure worth saying. */
const isCancelledShare = (error: unknown): boolean =>
  errorField(error, "name") === "AbortError" ||
  /cancel|abort|dismiss/i.test(errorField(error, "message"));

/** Hands text to the share sheet; a failure other than the user closing it says so in a toast. */
export const useShareText = (): ((message: string) => Promise<void>) => {
  const pushToast = usePushToast();
  const { t } = useTranslation();
  return useCallback(
    async (message: string) => {
      try {
        await Share.share({ message });
      } catch (error) {
        if (!isCancelledShare(error)) pushToast(t("shareFailed"));
      }
    },
    [pushToast, t],
  );
};
