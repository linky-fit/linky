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

export const shareText = async (message: string): Promise<void> => {
  await Share.share({ message }).catch(() => undefined);
};
