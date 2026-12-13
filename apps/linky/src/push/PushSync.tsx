import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session";
import { useCallback, useEffect, useRef } from "react";
import {
  localStorageKv,
  storePushContactNamesOf,
  storeRecurringReminderNotes,
} from "../platform/browserStorage.web";
import { useDeferredOnlineReady } from "../platform/browserBoot.web";
import * as WebPu from "./webPush.web";
import { useLinkshuCommands } from "../wallet/hooks";
import { useRecurringReminderSync } from "./pushShared";
const COOLDOWN_MS = 12 * 3_600_000;
const RETRY_MS = 300_000;
const hasWebPush = () =>
  "Notification" in window &&
  "serviceWorker" in navigator &&
  "PushManager" in window;
export function PushSync() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const contacts = useAtomValue(contactsAtom);
  const enabled = useDeferredOnlineReady();
  const lastMsRef = useRef(0);
  const revalidate = useCallback(
    async (reason: string, force = false) => {
      if (
        !enabled ||
        !currentNsec ||
        !hasWebPush() ||
        Notification.permission !== "granted" ||
        (reason === "foreground" && document.visibilityState !== "visible")
      )
        return;
      const now = Date.now();
      if (!force && now - lastMsRef.current < COOLDOWN_MS) return;
      lastMsRef.current = now;
      if (WebPu.arePushNotificationsDisabledByUser()) return;
      const res = await WebPu.registerPushNotifications(currentNsec).catch(
        () => ({
          success: false,
        }),
      );
      if (!res.success) lastMsRef.current = Date.now() - COOLDOWN_MS + RETRY_MS;
    },
    [enabled, currentNsec],
  );
  useEffect(() => {
    if (
      !enabled ||
      !currentNsec ||
      !hasWebPush() ||
      WebPu.arePushNotificationsDisabledByUser()
    )
      return;
    void (async () => {
      const perm =
        Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
      if (perm !== "granted") return;
      if ((await WebPu.registerPushNotifications(currentNsec)).success)
        lastMsRef.current = Date.now();
    })().catch(() => {});
  }, [enabled, currentNsec]);
  useEffect(() => {
    if (!currentNsec) return;
    const refresh = () => void revalidate("foreground");
    const onVis = () => document.visibilityState === "visible" && refresh();
    const onMsg = (e: MessageEvent) => {
      const d: unknown = e.data;
      if (
        typeof d === "object" &&
        d !== null &&
        "type" in d &&
        (d.type === "push-received" || d.type === "push-subscription-change") &&
        Notification.permission === "granted"
      )
        void revalidate(d.type, d.type === "push-subscription-change");
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", onVis);
    const hasSw = "serviceWorker" in navigator && "PushManager" in window;
    if (hasSw) navigator.serviceWorker.addEventListener("message", onMsg);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVis);
      if (hasSw) navigator.serviceWorker.removeEventListener("message", onMsg);
    };
  }, [currentNsec, revalidate]);
  useRecurringReminderSync({
    currentNsec,
    enabled: useLinkshuCommands() !== null,
    kv: localStorageKv,
    orders: useRecurringPaymentOrders(),
    storeReminderNotes: storeRecurringReminderNotes,
    syncReminders: WebPu.syncRecurringReminders,
  });
  useEffect(() => void storePushContactNamesOf(contacts), [contacts]);
  return null;
}
