import { identityFromNsec } from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import {
  decodeBase64Url,
  encodeBase64Url,
} from "@linky-fit/linky-core/utils/base64";
import { base64 } from "@scure/base";
import { Option, Schema } from "effect";
import * as pushServer from "../push/pushServer";
import type { PushRegistrationResult } from "../push/pushServer";
import { localStorageKv, safeLocalStorageSet } from "./browserStorage.web";
import { pushServerUrl } from "./config";

export type { PushRegistrationResult } from "../push/pushServer";

const regStore = pushServer.makePushRegistrationStore(
  localStorageKv,
  "linky.push_subscription_endpoint",
  "linky.push_subscription_pubkey",
);
const decodeVapid = Schema.decodeUnknownOption(
  Schema.Struct({ vapidPublicKey: Schema.String }),
);
const b64 = (v: ArrayBuffer | null) =>
  v ? base64.encode(new Uint8Array(v)) : "";
const unsub = (nsec: string, endpoint: string) =>
  pushServer.unregisterOnServer(pushServerUrl, nsec, "/unsubscribe", {
    endpoint,
  });
const linkOf = (nsec: string) => {
  const pubkey = identityFromNsec(nsec)?.pubkey;
  return pubkey ? { pubkey } : {};
};

export const arePushNotificationsDisabledByUser = () =>
  pushServer.arePushNotificationsDisabledByUser(localStorageKv);
export const setPushNotificationsDisabledByUser = (disabled: boolean) =>
  pushServer.setPushNotificationsDisabledByUser(localStorageKv, disabled);
export const syncRecurringReminders = (
  nsec: string,
  times: readonly number[],
) => pushServer.syncRecurringReminders(pushServerUrl, nsec, times);
export const requestNotificationPermission = async () =>
  "Notification" in window &&
  (await Notification.requestPermission()) === "granted";

const doRegister = async (nsec: string): Promise<PushRegistrationResult> => {
  try {
    if (!("serviceWorker" in navigator))
      return { success: false, error: "Service Worker není podporován" };
    const vapidRes = await fetch(`${pushServerUrl}/vapid-public-key`).catch(
      () => {
        throw new Error(
          "Push server je nedostupný. Zkontroluj připojení nebo zkus notifikace zapnout později.",
        );
      },
    );
    if (!vapidRes.ok)
      throw new Error(`Push server vrátil HTTP ${vapidRes.status}`);
    const vapid = decodeVapid(await vapidRes.json());
    if (Option.isNone(vapid))
      throw new Error("Push server vrátil neplatný VAPID klíč");
    const vapidKey = vapid.value.vapidPublicKey;

    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    let replaced: string | null = null;
    const curKey = sub?.options.applicationServerKey
      ? encodeBase64Url(new Uint8Array(sub.options.applicationServerKey))
      : null;
    if (sub && curKey !== vapidKey) {
      replaced = sub.endpoint;
      await sub.unsubscribe().catch(() => false);
      sub = null;
    }
    if (!sub) {
      const keyBytes = decodeBase64Url(vapidKey);
      if (!keyBytes) throw new Error("Invalid VAPID public key");
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: new Uint8Array(keyBytes).buffer,
      });
    }
    safeLocalStorageSet("linky.push_vapid_public_key", vapidKey);
    const { id: storedEp, pubkey: storedPub } = regStore.read();
    const prev = replaced ?? storedEp;
    const { proof } = await pushServer.proveOwnership(
      pushServerUrl,
      nsec,
      "subscribe",
    );
    const res = await pushServer.postJson(`${pushServerUrl}/subscribe`, {
      cleanupLegacySubscriptions: true,
      installationId: pushServer.getOrCreatePushInstallationId(localStorageKv),
      proofs: [proof],
      recipientPubkeys: [proof.pubkey],
      subscription: {
        endpoint: sub.endpoint,
        expirationTime: sub.expirationTime,
        keys: {
          p256dh: b64(sub.getKey("p256dh")),
          auth: b64(sub.getKey("auth")),
        },
      },
    });
    if (!res.ok)
      return {
        success: false,
        error: `Server vrátil chybu ${res.status}: ${await pushServer.readErrorMessage(res)}`,
      };
    if (
      prev &&
      prev !== sub.endpoint &&
      (storedPub === null || storedPub === proof.pubkey || replaced !== null)
    )
      await unsub(nsec, prev).catch(() => false);
    regStore.write(sub.endpoint, proof.pubkey);
    return { success: true };
  } catch (e) {
    return { success: false, error: `Chyba: ${String(e ?? "")}` };
  }
};

export const registerPushNotifications = async (
  nsec: string,
): Promise<PushRegistrationResult> => {
  const res = await doRegister(nsec);
  if (getInspectorEmissionEnabled())
    reportAppLog({
      tag: "push.webRegistered",
      summary: res.success
        ? "web push registered"
        : "web push registration failed",
      links: linkOf(nsec),
      payload: res.success ? {} : { error: res.error ?? "unknown" },
    });
  return res;
};

export const unregisterPushNotifications = async (
  nsec: string,
): Promise<boolean> => {
  setPushNotificationsDisabledByUser(true);
  let ok = false;
  try {
    if (!("serviceWorker" in navigator)) {
      regStore.clear();
      ok = true;
    } else {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (!sub) {
        const stored = regStore.read().id;
        if (stored) await unsub(nsec, stored).catch(() => false);
        regStore.clear();
        ok = true;
      } else if (
        (await unsub(nsec, sub.endpoint).catch(() => false)) ||
        (await sub.unsubscribe().catch(() => false))
      ) {
        regStore.clear();
        ok = true;
      }
    }
  } catch {
    // ignore
  }
  if (getInspectorEmissionEnabled())
    reportAppLog({
      tag: "push.webUnregistered",
      summary: ok ? "web push unregistered" : "web push unregistration failed",
      links: linkOf(nsec),
      payload: { disabled: ok },
    });
  return ok;
};
