import {
  safeLocalStorageGet,
  safeLocalStorageRemove,
  safeLocalStorageSet,
} from "./browserStorage.web";
import {
  decodeBase64Url,
  encodeBase64Url,
} from "@linky-fit/linky-core/utils/base64";
import { Option, Schema } from "effect";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import {
  identityFromNsec,
  makePushOwnershipProof,
  UnixSeconds,
  type NostrSecretKey,
  type SignedPlainEvent,
} from "@linky-fit/linkstr";
import { appendPushDebugLog } from "./pushDebugLog.web";
import { base64 } from "@scure/base";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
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

const VAPID_KEY_STORAGE_KEY = "linky.push_vapid_public_key";
const PUSH_INSTALLATION_ID_STORAGE_KEY = "linky.push_installation_id";
const REGISTERED_PUSH_ENDPOINT_STORAGE_KEY = "linky.push_subscription_endpoint";
const REGISTERED_PUSH_PUBKEY_STORAGE_KEY = "linky.push_subscription_pubkey";
const PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY =
  "linky.push_notifications_disabled";
export async function fetchVapidPublicKey(): Promise<string> {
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

export function getOrCreatePushInstallationId(): string {
  const existing = safeLocalStorageGet(PUSH_INSTALLATION_ID_STORAGE_KEY);
  if (existing && existing.trim().length > 0) {
    return existing;
  }

  const nextId =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  safeLocalStorageSet(PUSH_INSTALLATION_ID_STORAGE_KEY, nextId);
  return nextId;
}

interface StoredPushRegistration {
  /** Web Push endpoint (browser or UnifiedPush) or FCM token, depending on the store. */
  readonly id: string | null;
  readonly pubkey: string | null;
}

export const makePushRegistrationStore = (
  idKey: string,
  pubkeyKey: string,
) => ({
  read: (): StoredPushRegistration => ({
    id: safeLocalStorageGet(idKey),
    pubkey: safeLocalStorageGet(pubkeyKey),
  }),
  write: (id: string, pubkey: string): void => {
    safeLocalStorageSet(idKey, id);
    safeLocalStorageSet(pubkeyKey, pubkey);
  },
  clear: (): void => {
    safeLocalStorageRemove(idKey);
    safeLocalStorageRemove(pubkeyKey);
  },
});

export const webPushRegistrationStore = makePushRegistrationStore(
  REGISTERED_PUSH_ENDPOINT_STORAGE_KEY,
  REGISTERED_PUSH_PUBKEY_STORAGE_KEY,
);
export function arePushNotificationsDisabledByUser(): boolean {
  return safeLocalStorageGet(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY) === "1";
}

export function setPushNotificationsDisabledByUser(disabled: boolean): void {
  if (disabled) {
    safeLocalStorageSet(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY, "1");
    return;
  }

  safeLocalStorageRemove(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY);
}

/**
 * Tells the push service when to remind this identity of upcoming recurring
 * payments. The whole set is replaced on every call; the server learns only
 * that this pubkey wants a nudge at those moments.
 */
export async function syncRecurringReminders(
  currentNsec: string,
  notifyAtSecs: readonly number[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const { pubkey } = derivePushIdentity(currentNsec);
    const challenge = await requestChallenge(pubkey, "subscribe");
    const proof = await createOwnershipProof({
      action: "subscribe",
      challenge: challenge.challenge,
      currentNsec,
    });
    const response = await fetch(`${pushServerUrl()}/reminders`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        pubkey,
        notifyAtSecs: [...notifyAtSecs],
        proofs: [proof],
      }),
    });
    if (!response.ok) {
      const errorMessage = await readErrorMessage(response);
      appendPushDebugLog("client", "recurring reminders sync server error", {
        count: notifyAtSecs.length,
        errorMessage,
        status: response.status,
      });
      return { success: false, error: errorMessage };
    }
    appendPushDebugLog("client", "recurring reminders synced", {
      count: notifyAtSecs.length,
    });
    return { success: true };
  } catch (error) {
    appendPushDebugLog("client", "recurring reminders sync exception", {
      error,
    });
    return { success: false, error: String(error ?? "") };
  }
}

export interface PushSubscriptionData {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

const ChallengeResponse = Schema.Struct({
  action: Schema.Literals(["subscribe", "unsubscribe"]),
  challenge: NonBlankString,
  expiresAt: Schema.Finite,
  pubkey: NonBlankString,
});
type ChallengeResponse = typeof ChallengeResponse.Type;
const decodeChallengeResponse = Schema.decodeUnknownSync(ChallengeResponse);
const decodeVapidPublicKeyResponse = Schema.decodeUnknownOption(
  Schema.Struct({ vapidPublicKey: Schema.String }),
);

interface OwnershipProof {
  event: SignedPlainEvent;
  pubkey: string;
}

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

export function hashStoredIdentifier(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  return value.slice(-24);
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return new Uint8Array(bytes).buffer;
}

function encodeKey(value: ArrayBuffer | null): string {
  return value ? base64.encode(new Uint8Array(value)) : "";
}

export async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.trim() || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export function derivePushIdentity(currentNsec: string): {
  pubkey: string;
  secretKey: NostrSecretKey;
} {
  const identity = identityFromNsec(currentNsec);
  if (!identity) throw new Error("Invalid nsec");
  return identity;
}

export async function requestChallenge(
  pubkey: string,
  action: "subscribe" | "unsubscribe",
): Promise<ChallengeResponse> {
  const response = await fetch(`${pushServerUrl()}/auth/challenge`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      action,
      pubkey,
    }),
  });

  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }

  return decodeChallengeResponse(await response.json());
}

export async function unregisterOnServer(
  currentNsec: string,
  path: "/unsubscribe" | "/native/unsubscribe",
  target: { endpoint: string } | { token: string },
): Promise<boolean> {
  const { pubkey } = derivePushIdentity(currentNsec);
  const challenge = await requestChallenge(pubkey, "unsubscribe");
  const proof = await createOwnershipProof({
    action: "unsubscribe",
    challenge: challenge.challenge,
    currentNsec,
  });
  const response = await fetch(`${pushServerUrl()}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      ...target,
      recipientPubkeys: [pubkey],
      proofs: [proof],
    }),
  });

  return response.ok;
}

export async function cleanupStaleRegistration(args: {
  details: Record<string, unknown>;
  logPrefix: string;
  unregister: () => Promise<boolean>;
}): Promise<void> {
  try {
    const removed = await args.unregister();
    appendPushDebugLog("client", `${args.logPrefix} result`, {
      ...args.details,
      removed,
    });
  } catch (error) {
    appendPushDebugLog("client", `${args.logPrefix} failed`, {
      ...args.details,
      error,
    });
  }
}

export async function createOwnershipProof(params: {
  action: "subscribe" | "unsubscribe";
  challenge: string;
  currentNsec: string;
}): Promise<OwnershipProof> {
  const { secretKey, pubkey } = derivePushIdentity(params.currentNsec);

  return {
    event: makePushOwnershipProof(
      { action: params.action, challenge: params.challenge },
      secretKey,
      UnixSeconds.make(nowSeconds()),
    ),
    pubkey,
  };
}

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

export type PushRegistrationResult =
  | { success: true }
  | {
      success: false;
      error?: string;
      /** The device has no Google Play Services and no UnifiedPush distributor. */
      reason?: "no_push_distributor";
    };

/**
 * Hands a Web Push endpoint, from the browser or a UnifiedPush distributor, to
 * the push service and drops the endpoint it replaces.
 */
export async function subscribeWebPushEndpoint(params: {
  currentNsec: string;
  /** Endpoint this registration supersedes even when stored for another identity. */
  replacedEndpoint: string | null;
  subscription: PushSubscriptionData;
}): Promise<PushRegistrationResult> {
  const { currentNsec, replacedEndpoint, subscription } = params;
  const installationId = getOrCreatePushInstallationId();
  const { pubkey } = derivePushIdentity(currentNsec);
  const { id: storedEndpoint, pubkey: storedPubkey } =
    webPushRegistrationStore.read();
  const previousEndpoint = replacedEndpoint ?? storedEndpoint;
  const currentEndpoint = subscription.endpoint;

  const challenge = await requestChallenge(pubkey, "subscribe");
  appendPushDebugLog("client", "push challenge received", {
    action: challenge.action,
    expiresAt: challenge.expiresAt,
    pubkey: challenge.pubkey,
  });
  const proof = await createOwnershipProof({
    action: "subscribe",
    challenge: challenge.challenge,
    currentNsec,
  });

  const response = await fetch(`${pushServerUrl()}/subscribe`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      cleanupLegacySubscriptions: true,
      installationId,
      proofs: [proof],
      recipientPubkeys: [pubkey],
      subscription,
    }),
  });

  if (!response.ok) {
    const errorMessage = await readErrorMessage(response);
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
    await cleanupStaleRegistration({
      details: {
        currentEndpointHash: currentEndpoint.slice(-24),
        installationId,
        previousEndpointHash: previousEndpoint.slice(-24),
        pubkey,
        replacedEndpointHash:
          replacedEndpoint === null ? null : replacedEndpoint.slice(-24),
        storedPubkey,
      },
      logPrefix: "push stale endpoint cleanup",
      unregister: () =>
        unregisterOnServer(currentNsec, "/unsubscribe", {
          endpoint: previousEndpoint,
        }),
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

    const { pubkey } = derivePushIdentity(currentNsec);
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
        ? await unregisterOnServer(currentNsec, "/unsubscribe", {
            endpoint: storedEndpoint,
          }).catch(() => false)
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

    const responseOk = await unregisterOnServer(currentNsec, "/unsubscribe", {
      endpoint: subscription.endpoint,
    }).catch(() => false);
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
