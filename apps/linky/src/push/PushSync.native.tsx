import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { observeAvatarPhotos } from "@linky-fit/ui";
import { Platform } from "react-native";
import { avatarKey } from "../calls/callAvatar.native";
import { useCallPreferences } from "../calls/preferences";
import { voice } from "../calls/voiceModule.native";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { blockListAtom } from "@linky-fit/linky-core/state/contacts/blockList";
import { contactNamesOf } from "./pushedNotification";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useRecurringPaymentOrders } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentOrders";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import * as Notifications from "expo-notifications";
import { useEffect, useRef } from "react";
import { deviceKv } from "../platform/deviceStorage.native";
import { useAppActive } from "../shell/useAppActive";
import { useNetworkReady } from "../shell/useNetworkReady";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";
import {
  hasNotificationPermission,
  installNotificationHandler,
  loadNativePush,
  mayRegisterOnItsOwn,
  nativePushOps,
  refreshNativePush,
  requestNotificationPermission,
} from "./nativePush.native";
import { useNotificationContextSync } from "./useNotificationContextSync.native";
import { useRecurringReminderSync } from "./useRecurringReminderSync";

const REVALIDATION_COOLDOWN_MS = 5 * 60 * 1000;

const storeNoReminderNotes = async (): Promise<void> => {};

/**
 * iOS asks when the signed-in app opens, even offline. Android asks on the
 * first online start. Registration needs the notification context and network.
 */
export function PushSync() {
  const currentNsec = useAtomValue(currentNsecAtom);
  const active = useAppActive();
  const loginPrompt = useRef<Promise<boolean> | null>(null);
  const { ready, readyCount } = useNetworkReady();
  const lastRegisteredAtMs = useRef<number | null>(null);
  const lastDeviceToken = useRef<unknown>(null);

  const prefs = useCallPreferences();
  const acceptCalls = prefs && prefs.enabled && prefs.accept;
  useNotificationContextSync(acceptCalls);
  useEffect(() => {
    if (Platform.OS !== "android" || !prefs?.enabled) return;
    return observeAvatarPhotos((uri, tag) => {
      void voice.cacheAvatar(tag, avatarKey(uri)).catch(() => undefined);
    });
  }, [prefs?.enabled]);
  const loaded = useAtomValue(contactsLoadedAtom);
  useEffect(installNotificationHandler, []);

  useEffect(() => {
    if (!active || currentNsec === null || !mayRegisterOnItsOwn()) return;
    if (Platform.OS === "ios")
      loginPrompt.current ??= requestNotificationPermission().catch(
        () => false,
      );
    if (!loaded || acceptCalls === undefined || !ready) return;
    const isFirst = lastRegisteredAtMs.current === null;
    if (
      !isFirst &&
      Date.now() - (lastRegisteredAtMs.current ?? 0) < REVALIDATION_COOLDOWN_MS
    )
      return;
    lastRegisteredAtMs.current = Date.now();
    void (async () => {
      if (isFirst && loginPrompt.current) await loginPrompt.current;
      const permitted = await (isFirst && Platform.OS === "android"
        ? requestNotificationPermission()
        : hasNotificationPermission());
      // Turning notifications off or a sign-out may have begun while the permission was read.
      if (!permitted || !mayRegisterOnItsOwn()) return;
      await nativePushOps.registerPushNotifications(currentNsec);
    })();
  }, [acceptCalls, active, currentNsec, loaded, ready, readyCount]);

  useEffect(() => {
    if (currentNsec === null) return;
    // expo-notifications reports the device token on every fetch, the registration's own included.
    const subscription = Notifications.addPushTokenListener(({ data }) => {
      if (data === lastDeviceToken.current) return;
      const rotated = lastDeviceToken.current !== null;
      lastDeviceToken.current = data;
      if (!rotated || !mayRegisterOnItsOwn()) return;
      lastRegisteredAtMs.current = Date.now();
      void refreshNativePush(currentNsec);
    });
    return () => subscription.remove();
  }, [currentNsec]);

  const contacts = useAtomValue(contactsAtom);
  const blocked = useAtomValue(blockListAtom);
  const callers = !acceptCalls
    ? null
    : Object.keys(contactNamesOf(contacts))
        .filter((key) => !blocked.some((peer) => peer === key))
        .sort()
        .join();
  const lastCallers = useRef(callers);
  useEffect(() => {
    if (!currentNsec || !isFeatureEnabled("voiceCalls")) return;
    const tokenListener = voice.addListener(
      "onToken",
      () => void refreshNativePush(currentNsec),
    );
    return () => tokenListener.remove();
  }, [currentNsec]);
  useEffect(() => {
    if (!loaded || !ready || !currentNsec || callers === lastCallers.current)
      return;
    const timer = setTimeout(
      () => {
        lastCallers.current = callers;
        void refreshNativePush(currentNsec);
      },
      acceptCalls ? 1000 : 0,
    );
    return () => clearTimeout(timer);
  }, [acceptCalls, callers, currentNsec, loaded, ready]);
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
