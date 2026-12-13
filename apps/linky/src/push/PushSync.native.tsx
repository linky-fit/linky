import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet";
import {
  blockListAtom,
  contactsAtom,
} from "@linky-fit/linky-core/state/contacts";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages";
import {
  currentNsecAtom,
  currentPubkeyAtom,
  platformAtom,
} from "@linky-fit/linky-core/state/session";
import { displayPrefsAtom } from "@linky-fit/linky-core/state/shell";
import * as Notifications from "expo-notifications";
import { useEffect, useRef } from "react";
import { deviceKv } from "../platform/nativeLowLevel.native";
import { useNetworkReady } from "../shell/shellHooks";
import { useLinkshuCommands } from "../wallet/hooks";
import * as PushP from "./pushPlatform.native";
import { writeNotificationContext } from "./notificationContextFile.native";
import { contactNamesOf, useRecurringReminderSync } from "./pushShared";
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
  useEffect(() => PushP.installNotificationHandler(), []);
  useEffect(() => {
    if (!ready || !currentNsec || !PushP.mayRegisterOnItsOwn()) return;
    const isFirst = lastRegMs.current === null;
    if (!isFirst && Date.now() - (lastRegMs.current ?? 0) < 300_000) return;
    lastRegMs.current = Date.now();
    void (async () => {
      const ok = await (isFirst
        ? PushP.requestNotificationPermission()
        : PushP.hasNotificationPermission());
      if (ok && PushP.mayRegisterOnItsOwn())
        await PushP.registerNativePushNotifications(currentNsec);
    })();
  }, [currentNsec, ready, readyCount]);
  useEffect(() => {
    if (!currentNsec) return;
    const sub = Notifications.addPushTokenListener(({ data }) => {
      if (data === lastToken.current) return;
      const rotated = lastToken.current !== null;
      lastToken.current = data;
      if (!rotated || !PushP.mayRegisterOnItsOwn()) return;
      lastRegMs.current = Date.now();
      void PushP.registerNativePushNotifications(currentNsec);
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
    syncReminders: PushP.syncNativeRecurringReminders,
  });
  return null;
}
