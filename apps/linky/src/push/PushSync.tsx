import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useCallback, useEffect, useRef } from "react";
import { localStorageKv } from "../platform/browserStorage.web";
import { storePushContactNamesOf } from "../platform/pushContactNamesStorage.web";
import { storeRecurringReminderNotes } from "../platform/recurringReminderNotes.web";
import { useDeferredOnlineReady } from "../platform/useDeferredOnlineReady.web";
import {
  arePushNotificationsDisabledByUser,
  registerPushNotifications,
  syncRecurringReminders,
} from "../platform/webPush.web";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import { useRecurringReminderSync } from "./useRecurringReminderSync";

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
      if (arePushNotificationsDisabledByUser()) return;
      const res = await registerPushNotifications(currentNsec).catch(() => ({
        success: false,
      }));
      if (!res.success) lastMsRef.current = Date.now() - COOLDOWN_MS + RETRY_MS;
    },
    [enabled, currentNsec],
  );

  useEffect(() => {
    if (
      !enabled ||
      !currentNsec ||
      !hasWebPush() ||
      arePushNotificationsDisabledByUser()
    )
      return;
    void (async () => {
      const perm =
        Notification.permission === "default"
          ? await Notification.requestPermission()
          : Notification.permission;
      if (perm !== "granted") return;
      if ((await registerPushNotifications(currentNsec)).success)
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
    syncReminders: syncRecurringReminders,
  });
  useEffect(() => void storePushContactNamesOf(contacts), [contacts]);

  return null;
}
