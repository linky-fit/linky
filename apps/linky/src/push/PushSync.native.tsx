import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import * as Notifications from "expo-notifications";
import { useEffect, useRef } from "react";
import { deviceKv } from "../platform/deviceStorage.native";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import {
  hasNotificationPermission,
  installNotificationHandler,
  mayRegisterOnItsOwn,
  registerNativePushNotifications,
  requestNotificationPermission,
  syncNativeRecurringReminders,
} from "./nativePush.native";
import { writeNotificationContext } from "./notificationContextFile.native";
import { contactNamesOf } from "./pushedNotification";
import { useRecurringReminderSync } from "./useRecurringReminderSync";

export function PushSync() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const recipientPubkey = useAtomValue(currentPubkeyAtom);
  const contacts = useAtomValue(contactsAtom);
  const blockedPubkeys = useAtomValue(blockListAtom);
  const readRelays = useAtomValue(nostrRelayUrlsAtom);
  const { lang } = useAtomValue(displayPrefsAtom);
  const operatorPubkey =
    useAtomValue(platformAtom).config.onchainOperator?.pubkey ?? null;
  const { ready, readyCount } = useNetworkReady();
  const lastRegMs = useRef<number | null>(null);
  const lastToken = useRef<unknown>(null);
  const lastCtx = useRef<string | null>(null);

  useEffect(installNotificationHandler, []);

  useEffect(() => {
    if (!ready || !currentNsec || !mayRegisterOnItsOwn()) return;
    const isFirst = lastRegMs.current === null;
    if (!isFirst && Date.now() - (lastRegMs.current ?? 0) < 300_000) return;
    lastRegMs.current = Date.now();
    void (async () => {
      const ok = await (isFirst
        ? requestNotificationPermission()
        : hasNotificationPermission());
      if (ok && mayRegisterOnItsOwn())
        await registerNativePushNotifications(currentNsec);
    })();
  }, [currentNsec, ready, readyCount]);

  useEffect(() => {
    if (!currentNsec) return;
    const sub = Notifications.addPushTokenListener(({ data }) => {
      if (data === lastToken.current) return;
      const rotated = lastToken.current !== null;
      lastToken.current = data;
      if (!rotated || !mayRegisterOnItsOwn()) return;
      lastRegMs.current = Date.now();
      void registerNativePushNotifications(currentNsec);
    });
    return () => sub.remove();
  }, [currentNsec]);

  useEffect(() => {
    if (!recipientPubkey) return;
    const ctx = {
      recipientPubkey,
      readRelays,
      language: lang,
      operatorPubkey,
      contactNames: contactNamesOf(contacts),
      blockedPubkeys,
    };
    const serialized = JSON.stringify(ctx);
    if (serialized === lastCtx.current) return;
    lastCtx.current = serialized;
    writeNotificationContext(ctx).catch(() => (lastCtx.current = null));
  }, [
    recipientPubkey,
    contacts,
    blockedPubkeys,
    readRelays,
    lang,
    operatorPubkey,
  ]);

  useRecurringReminderSync({
    currentNsec,
    enabled: useLinkshuCommands() !== null && ready,
    kv: deviceKv,
    orders: useRecurringPaymentOrders(),
    syncReminders: syncNativeRecurringReminders,
  });

  return null;
}
