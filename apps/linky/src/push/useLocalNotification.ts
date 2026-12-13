import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useCallback } from "react";

declare global {
  interface Window {
    linkyDesktop?: { notify(title: string, body: string): void };
  }
}

export const useLocalNotification = () => {
  const { t } = useTranslation();
  return useCallback(
    async (title: string, body: string, tag?: string) => {
      try {
        if (document.visibilityState === "visible") return;
      } catch {
        // ignore
      }
      if (!("Notification" in globalThis)) return;
      const perm =
        Notification.permission === "default"
          ? await Notification.requestPermission().catch(() => "denied")
          : Notification.permission;
      if (perm !== "granted") return;
      const safeTitle = title.trim() || t("appTitle").trim();
      const safeBody = body.trim();
      if (window.linkyDesktop)
        return window.linkyDesktop.notify(safeTitle, safeBody);
      const opts: NotificationOptions = tag
        ? { body: safeBody, tag }
        : { body: safeBody };
      try {
        if ("serviceWorker" in navigator) {
          const reg = await navigator.serviceWorker.ready.catch(() => null);
          if (reg) return void (await reg.showNotification(safeTitle, opts));
        }
        new Notification(safeTitle, opts);
      } catch {
        // ignore
      }
    },
    [t],
  );
};
