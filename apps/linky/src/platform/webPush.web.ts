import {
  localStorageKv,
  safeLocalStorageGet,
  safeLocalStorageSet,
} from "./browserStorage.web";
import {
  decodeBase64Url,
  encodeBase64Url,
} from "@linky-fit/linky-core/utils/base64";
import { Option, Schema } from "effect";
import { appendPushDebugLog } from "./pushDebugLog.web";
import { base64 } from "@scure/base";
import * as pushServer from "../push/pushServer";
import type { PushRegistrationResult } from "../push/pushServer";

export type { PushRegistrationResult } from "../push/pushServer";

let configuredPushServerUrl: string | null = null;

/** Each app names the push service before its first call into this module. */
export const configurePushServer = (url: string): void => {
  configuredPushServerUrl = url;
};

export const pushServerUrl = (): string => {
  if (configuredPushServerUrl === null)
    throw new Error("Push server not configured");
  return configuredPushServerUrl;
};

const debugLog: pushServer.PushLog = (message, details) =>
  appendPushDebugLog("client", message, details);

const VAPID_KEY_STORAGE_KEY = "linky.push_vapid_public_key";
const REGISTERED_PUSH_ENDPOINT_STORAGE_KEY = "linky.push_subscription_endpoint";
const REGISTERED_PUSH_PUBKEY_STORAGE_KEY = "linky.push_subscription_pubkey";
async function fetchVapidPublicKey(): Promise<string> {
  let response: Response;
  try {
    response = await fetch(`${pushServerUrl()}/vapid-public-key`);
  } catch (error) {
    appendPushDebugLog("client", "push vapid key fetch failed", {
      error,
      pushServerUrl: configuredPushServerUrl,
    });
    throw new Error(
      "Push server je nedostupný. Zkontroluj připojení nebo zkus notifikace zapnout později.",
    );
  }

  if (!response.ok) {
    throw new Error(`Push server vrátil HTTP ${response.status}`);
  }
  const data = decodeVapidPublicKeyResponse(await response.json());
  if (Option.isNone(data)) {
    throw new Error("Push server vrátil neplatný VAPID klíč");
  }
  return data.value.vapidPublicKey;
}

const getOrCreatePushInstallationId = (): string =>
  pushServer.getOrCreatePushInstallationId(localStorageKv);

const webPushRegistrationStore = pushServer.makePushRegistrationStore(
  localStorageKv,
  REGISTERED_PUSH_ENDPOINT_STORAGE_KEY,
  REGISTERED_PUSH_PUBKEY_STORAGE_KEY,
);

export const arePushNotificationsDisabledByUser = (): boolean =>
  pushServer.arePushNotificationsDisabledByUser(localStorageKv);

export const setPushNotificationsDisabledByUser = (disabled: boolean): void =>
  pushServer.setPushNotificationsDisabledByUser(localStorageKv, disabled);

export const syncRecurringReminders = (
  currentNsec: string,
  notifyAtSecs: readonly number[],
): Promise<{ success: boolean; error?: string }> =>
  pushServer.syncRecurringReminders(
    pushServerUrl(),
    currentNsec,
    notifyAtSecs,
    debugLog,
  );

export interface PushSubscriptionData {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

const decodeVapidPublicKeyResponse = Schema.decodeUnknownOption(
  Schema.Struct({ vapidPublicKey: Schema.String }),
);

function describeSubscription(subscription: PushSubscription | null): {
  applicationServerKey: string | null;
  endpointHash: string | null;
  expirationTime: number | null;
  hasAuth: boolean;
  hasApplicationServerKey: boolean;
  hasP256dh: boolean;
} {
  const endpoint = subscription?.endpoint ?? "";
  const applicationServerKey =
    subscription === null ? null : readApplicationServerKey(subscription);
  return {
    applicationServerKey,
    endpointHash: endpoint ? endpoint.slice(-24) : null,
    expirationTime: subscription?.expirationTime ?? null,
    hasAuth: Boolean(subscription?.getKey("auth")),
    hasApplicationServerKey: applicationServerKey !== null,
    hasP256dh: Boolean(subscription?.getKey("p256dh")),
  };
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

function encodeKey(value: ArrayBuffer | null): string {
  return value ? base64.encode(new Uint8Array(value)) : "";
}

const unregisterEndpoint = (
  currentNsec: string,
  endpoint: string,
): Promise<boolean> =>
  pushServer.unregisterOnServer(pushServerUrl(), currentNsec, "/unsubscribe", {
    endpoint,
  });

function readApplicationServerKey(
  subscription: PushSubscription,
): string | null {
  const applicationServerKey = subscription.options.applicationServerKey;
  if (applicationServerKey === null) {
    return null;
  }

  return encodeBase64Url(new Uint8Array(applicationServerKey));
}

function toPushSubscriptionData(
  subscription: PushSubscription,
): PushSubscriptionData {
  return {
    endpoint: subscription.endpoint,
    expirationTime: subscription.expirationTime,
    keys: {
      p256dh: encodeKey(subscription.getKey("p256dh")),
      auth: encodeKey(subscription.getKey("auth")),
    },
  };
}

/**
 * Hands a Web Push endpoint, from the browser or a UnifiedPush distributor, to
 * the push service and drops the endpoint it replaces.
 */
async function subscribeWebPushEndpoint(params: {
  currentNsec: string;
  /** Endpoint this registration supersedes even when stored for another identity. */
  replacedEndpoint: string | null;
  subscription: PushSubscriptionData;
}): Promise<PushRegistrationResult> {
  const { currentNsec, replacedEndpoint, subscription } = params;
  const installationId = getOrCreatePushInstallationId();
  const { id: storedEndpoint, pubkey: storedPubkey } =
    webPushRegistrationStore.read();
  const previousEndpoint = replacedEndpoint ?? storedEndpoint;
  const currentEndpoint = subscription.endpoint;

  const { challenge, proof } = await pushServer.proveOwnership(
    pushServerUrl(),
    currentNsec,
    "subscribe",
  );
  const { pubkey } = proof;
  appendPushDebugLog("client", "push challenge received", {
    action: challenge.action,
    expiresAt: challenge.expiresAt,
    pubkey: challenge.pubkey,
  });

  const response = await pushServer.postJson(`${pushServerUrl()}/subscribe`, {
    cleanupLegacySubscriptions: true,
    installationId,
    proofs: [proof],
    recipientPubkeys: [pubkey],
    subscription,
  });

  if (!response.ok) {
    const errorMessage = await pushServer.readErrorMessage(response);
    appendPushDebugLog("client", "push register server error", {
      endpointHash: currentEndpoint.slice(-24),
      errorMessage,
      pubkey,
      status: response.status,
    });
    return {
      success: false,
      error: `Server vrátil chybu ${response.status}: ${errorMessage}`,
    };
  }

  const shouldCleanupPreviousEndpoint =
    previousEndpoint !== null &&
    previousEndpoint !== currentEndpoint &&
    (storedPubkey === null ||
      storedPubkey === pubkey ||
      replacedEndpoint !== null);
  if (shouldCleanupPreviousEndpoint) {
    await pushServer.cleanupStaleRegistration({
      details: {
        currentEndpointHash: currentEndpoint.slice(-24),
        installationId,
        previousEndpointHash: previousEndpoint.slice(-24),
        pubkey,
        replacedEndpointHash:
          replacedEndpoint === null ? null : replacedEndpoint.slice(-24),
        storedPubkey,
      },
      log: debugLog,
      logPrefix: "push stale endpoint cleanup",
      unregister: () => unregisterEndpoint(currentNsec, previousEndpoint),
    });
  }

  webPushRegistrationStore.write(currentEndpoint, pubkey);

  appendPushDebugLog("client", "push register success", {
    currentEndpointHash: currentEndpoint.slice(-24),
    installationId,
    previousEndpointHash:
      previousEndpoint === null ? null : previousEndpoint.slice(-24),
    pubkey,
  });
  return { success: true };
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (!("Notification" in window)) {
    appendPushDebugLog("client", "notification permission unsupported");
    return false;
  }

  const permission = await Notification.requestPermission();
  appendPushDebugLog("client", "notification permission result", {
    permission,
  });
  return permission === "granted";
}

export async function registerPushNotifications(
  currentNsec: string,
): Promise<PushRegistrationResult> {
  try {
    appendPushDebugLog("client", "push register start", {
      permission:
        "Notification" in window ? Notification.permission : "missing",
    });

    if (!("serviceWorker" in navigator)) {
      appendPushDebugLog("client", "push register failed", {
        reason: "service_worker_unsupported",
      });
      return { success: false, error: "Service Worker není podporován" };
    }

    let vapidPublicKey: string;
    try {
      vapidPublicKey = await fetchVapidPublicKey();
    } catch (fetchError) {
      appendPushDebugLog("client", "push register failed", {
        reason: "vapid_key_fetch_failed",
        error: fetchError,
      });
      return {
        success: false,
        error: `Nepodařilo se získat VAPID klíč: ${String(fetchError ?? "")}`,
      };
    }

    const storedKey = safeLocalStorageGet(VAPID_KEY_STORAGE_KEY);
    const vapidKeyChanged = storedKey !== null && storedKey !== vapidPublicKey;
    const installationId = getOrCreatePushInstallationId();

    const { pubkey } = pushServer.derivePushIdentity(currentNsec);
    const { id: storedEndpoint, pubkey: storedPubkey } =
      webPushRegistrationStore.read();
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    let replacedEndpoint: string | null = null;
    const subscriptionApplicationServerKey =
      subscription === null ? null : readApplicationServerKey(subscription);
    const subscriptionUsesCurrentVapidKey =
      subscription === null
        ? false
        : subscriptionApplicationServerKey === vapidPublicKey;
    appendPushDebugLog("client", "push registration ready", {
      hasActiveWorker: Boolean(registration.active),
      installationId,
      pubkey,
      storedEndpointHash:
        storedEndpoint === null ? null : storedEndpoint.slice(-24),
      storedPubkey,
      subscription: describeSubscription(subscription),
      storedVapidKey: storedKey,
      subscriptionApplicationServerKey,
      vapidKeyChanged,
      subscriptionUsesCurrentVapidKey,
    });

    if (subscription && !subscriptionUsesCurrentVapidKey) {
      replacedEndpoint = subscription.endpoint;
      appendPushDebugLog(
        "client",
        "push subscription vapid mismatch, re-subscribing",
        {
          replacedEndpointHash: replacedEndpoint.slice(-24),
          storedVapidKey: storedKey,
          subscriptionApplicationServerKey,
          vapidKeyChanged,
        },
      );
      await subscription.unsubscribe().catch(() => false);
      subscription = null;
    }

    if (!subscription) {
      try {
        const applicationServerKey = decodeBase64Url(vapidPublicKey);
        if (!applicationServerKey) {
          throw new Error("Invalid VAPID public key");
        }
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: toArrayBuffer(applicationServerKey),
        });
        safeLocalStorageSet(VAPID_KEY_STORAGE_KEY, vapidPublicKey);
        appendPushDebugLog("client", "push subscribe created", {
          subscription: describeSubscription(subscription),
        });
      } catch (subError) {
        appendPushDebugLog("client", "push subscribe failed", {
          error: subError,
        });
        return {
          success: false,
          error: `Chyba při vytváření subscription: ${String(subError ?? "")}`,
        };
      }
    } else {
      safeLocalStorageSet(VAPID_KEY_STORAGE_KEY, vapidPublicKey);
    }

    return await subscribeWebPushEndpoint({
      currentNsec,
      replacedEndpoint,
      subscription: toPushSubscriptionData(subscription),
    });
  } catch (error) {
    appendPushDebugLog("client", "push register exception", { error });
    return { success: false, error: `Chyba: ${String(error ?? "")}` };
  }
}

export async function unregisterPushNotifications(
  currentNsec: string,
): Promise<boolean> {
  setPushNotificationsDisabledByUser(true);

  try {
    if (!("serviceWorker" in navigator)) {
      webPushRegistrationStore.clear();
      appendPushDebugLog("client", "push unregister failed", {
        reason: "service_worker_unsupported",
      });
      return true;
    }

    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = registration
      ? await registration.pushManager.getSubscription()
      : null;
    const storedEndpoint = webPushRegistrationStore.read().id;

    if (!subscription) {
      const responseOk = storedEndpoint
        ? await unregisterEndpoint(currentNsec, storedEndpoint).catch(
            () => false,
          )
        : false;
      webPushRegistrationStore.clear();
      if (storedEndpoint) {
        appendPushDebugLog("client", "push unregister stale endpoint", {
          responseOk,
          storedEndpointHash: storedEndpoint.slice(-24),
        });
      }
      appendPushDebugLog("client", "push unregister noop", {
        reason: "missing_subscription",
        storedEndpointHash:
          storedEndpoint === null ? null : storedEndpoint.slice(-24),
      });
      return true;
    }

    const responseOk = await unregisterEndpoint(
      currentNsec,
      subscription.endpoint,
    ).catch(() => false);
    const unsubscribed = await subscription.unsubscribe().catch(() => false);
    const isDisabled = responseOk || unsubscribed;
    if (isDisabled) {
      webPushRegistrationStore.clear();
    }
    appendPushDebugLog("client", "push unregister result", {
      ok: isDisabled,
      responseOk,
      storedEndpointHash:
        storedEndpoint === null ? null : storedEndpoint.slice(-24),
      subscription: describeSubscription(subscription),
      unsubscribed,
    });
    return isDisabled;
  } catch (error) {
    appendPushDebugLog("client", "push unregister exception", { error });
    return false;
  }
}
