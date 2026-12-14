import { voice } from "../calls/voiceModule.native";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactNamesOf } from "./pushedNotification";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import * as Notifications from "expo-notifications";
import { useEffect, useRef } from "react";
import { deviceKv } from "../platform/deviceStorage.native";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import {
  hasNotificationPermission,
  installNotificationHandler,
  loadNativePush,
  mayRegisterOnItsOwn,
  nativePushOps,
  requestNotificationPermission,
} from "./nativePush.native";
import { useNotificationContextSync } from "./useNotificationContextSync.native";
import { useRecurringReminderSync } from "./useRecurringReminderSync";

const REVALIDATION_COOLDOWN_MS = 5 * 60 * 1000;

const storeNoReminderNotes = async (): Promise<void> => {};

/**
 * Keeps this phone registered for the session's pushes: asks for the
 * permission and registers on the first start online, as the web app asks on
 * its start; registers again, with the permission given, each time the app
 * comes to the foreground online (at most every five minutes) and whenever
 * the OS rotates its push token. Syncs the recurring reminder
 * times as the web does, and leaves what a push needs to be shown decrypted
 * while the app does not run.
 */
export function PushSync() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const { ready, readyCount } = useNetworkReady();
  const lastRegisteredAtMs = useRef<number | null>(null);
  const lastDeviceToken = useRef<unknown>(null);

  useEffect(installNotificationHandler, []);

  useEffect(() => {
    if (!ready || currentNsec === null) return;
    if (!mayRegisterOnItsOwn()) return;
    const isFirst = lastRegisteredAtMs.current === null;
    if (
      !isFirst &&
      Date.now() - (lastRegisteredAtMs.current ?? 0) < REVALIDATION_COOLDOWN_MS
    )
      return;
    lastRegisteredAtMs.current = Date.now();
    void (async () => {
      const permitted = await (isFirst
        ? requestNotificationPermission()
        : hasNotificationPermission());
      // Turning notifications off or a sign-out may have begun while the permission was read.
      if (!permitted || !mayRegisterOnItsOwn()) return;
      await nativePushOps.registerPushNotifications(currentNsec);
    })();
  }, [currentNsec, ready, readyCount]);

  useEffect(() => {
    if (currentNsec === null) return;
    // expo-notifications reports the device token on every fetch, the registration's own included.
    const subscription = Notifications.addPushTokenListener(({ data }) => {
      if (data === lastDeviceToken.current) return;
      const rotated = lastDeviceToken.current !== null;
      lastDeviceToken.current = data;
      if (!rotated || !mayRegisterOnItsOwn()) return;
      lastRegisteredAtMs.current = Date.now();
      void nativePushOps.registerPushNotifications(currentNsec);
    });
    return () => subscription.remove();
  }, [currentNsec]);

  useNotificationContextSync();
  const contacts = useAtomValue(contactsAtom);
  const blocked = useAtomValue(blockListAtom);
  const callers = Object.keys(contactNamesOf(contacts))
    .filter((key) => !blocked.some((peer) => peer === key))
    .sort()
    .join();
  const lastCallers = useRef(callers);
  useEffect(() => {
    if (!ready || !currentNsec) return;
    const refresh = async () => {
      if (
        mayRegisterOnItsOwn() &&
        (await hasNotificationPermission()) &&
        mayRegisterOnItsOwn()
      )
        await nativePushOps.registerPushNotifications(currentNsec);
    };
    const tokenListener = voice.addListener("onToken", () => void refresh());
    const timer = setTimeout(() => {
      if (callers !== lastCallers.current) {
        lastCallers.current = callers;
        void refresh();
      }
    }, 1000);
    return () => {
      clearTimeout(timer);
      tokenListener.remove();
    };
  }, [callers, currentNsec, ready]);
  useRecurringReminderSync({
    currentNsec,
    enabled: useLinkshuCommands() !== null && ready,
    kv: deviceKv,
    loadPush: loadNativePush,
    orders: useRecurringPaymentOrders(),
    storeReminderNotes: storeNoReminderNotes,
  });

  return null;
}
