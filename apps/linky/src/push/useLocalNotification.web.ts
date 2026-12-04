import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useCallback } from "react";
import { showPwaNotification } from "../platform/pwaNotifications.web";

/** Notifies of what the running app received while its page is hidden, as the Vite app does. */
export const useLocalNotification = () => {
  const { t } = useTranslation();
  return useCallback(
    async (title: string, body: string, tag?: string) => {
      await showPwaNotification({
        appTitle: t("appTitle"),
        body,
        title,
        ...(tag === undefined ? {} : { tag }),
      });
    },
    [t],
  );
};
