import {
  PushNotifications,
  type PushNotificationActionPerformed,
  type PushNotificationSchema,
  type Token,
} from "@capacitor/push-notifications";
import {
  getNativeNotificationPermissionState,
  getNativePushTransport,
  NATIVE_PUSH_ACTION_EVENT,
  type NativePushTransport,
  requestNativeNotificationPermission,
  requestNativeUnifiedPushEndpoint,
  unregisterNativeUnifiedPush,
} from "../platform/nativeBridge";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { isNativePlatform } from "../platform/runtime";
import { appendPushDebugLog } from "@linky-fit/linky/platform/pushDebugLog.web";
import {
  cleanupStaleRegistration,
  configurePushServer,
  createOwnershipProof,
  derivePushIdentity,
  fetchVapidPublicKey,
  getOrCreatePushInstallationId,
  hashStoredIdentifier,
  makePushRegistrationStore,
  pushServerUrl,
  readErrorMessage,
  registerPushNotifications as registerWebPushNotifications,
  requestChallenge,
  requestNotificationPermission as requestWebNotificationPermission,
  setPushNotificationsDisabledByUser,
  subscribeWebPushEndpoint,
  unregisterOnServer,
  unregisterPushNotifications as unregisterWebPushNotifications,
  webPushRegistrationStore,
  type PushRegistrationResult,
} from "@linky-fit/linky/platform/webPush.web";
import {
  envNotificationServerUrl,
  envPushServerUrl,
} from "../platform/buildEnv";

export {
  arePushNotificationsDisabledByUser,
  setPushNotificationsDisabledByUser,
  syncRecurringReminders,
} from "@linky-fit/linky/platform/webPush.web";

configurePushServer(
  envPushServerUrl || envNotificationServerUrl || "https://push.linky.fit",
);

const REGISTERED_NATIVE_PUSH_TOKEN_STORAGE_KEY = "linky.push_native_token";
const REGISTERED_NATIVE_PUSH_PUBKEY_STORAGE_KEY = "linky.push_native_pubkey";
let nativePushListenersPromise: Promise<void> | null = null;
const pendingNativePushTokenWaiters = new Set<{
  reject: (error: Error) => void;
  resolve: (token: string) => void;
}>();

const nativeRegistrationStore = makePushRegistrationStore(
  REGISTERED_NATIVE_PUSH_TOKEN_STORAGE_KEY,
  REGISTERED_NATIVE_PUSH_PUBKEY_STORAGE_KEY,
);

export async function hasNativePushRegistrationForIdentity(
  currentNsec: string,
): Promise<boolean> {
  if (!isNativePlatform()) {
    return false;
  }

  const stored =
    getNativePushTransport() === "unifiedpush"
      ? webPushRegistrationStore.read()
      : nativeRegistrationStore.read();
  if (!stored.id || !stored.pubkey) {
    return false;
  }

  try {
    return stored.pubkey === derivePushIdentity(currentNsec).pubkey;
  } catch {
    return false;
  }
}

async function ensureNativePushListeners(): Promise<void> {
  if (!isNativePlatform()) {
    return;
  }

  if (nativePushListenersPromise) {
    return nativePushListenersPromise;
  }

  const handles: Array<{ remove: () => Promise<void> }> = [];
  nativePushListenersPromise = (async () => {
    const registrationHandle = await PushNotifications.addListener(
      "registration",
      (token: Token) => {
        const normalized = token.value.trim();
        appendPushDebugLog("client", "native push token event", {
          tokenHash: hashStoredIdentifier(normalized),
        });

        if (!normalized) {
          const error = new Error("Native push token is empty");
          for (const waiter of pendingNativePushTokenWaiters) {
            waiter.reject(error);
          }
          pendingNativePushTokenWaiters.clear();
          return;
        }

        for (const waiter of pendingNativePushTokenWaiters) {
          waiter.resolve(normalized);
        }
        pendingNativePushTokenWaiters.clear();
      },
    );
    handles.push(registrationHandle);

    const registrationErrorHandle = await PushNotifications.addListener(
      "registrationError",
      (error) => {
        const wrappedError = new Error(error.error);
        appendPushDebugLog("client", "native push token error", {
          error,
        });
        for (const waiter of pendingNativePushTokenWaiters) {
          waiter.reject(wrappedError);
        }
        pendingNativePushTokenWaiters.clear();
      },
    );
    handles.push(registrationErrorHandle);

    const receivedHandle = await PushNotifications.addListener(
      "pushNotificationReceived",
      (notification: PushNotificationSchema) => {
        appendPushDebugLog(
          "client",
          "native push notification received",
          notification,
        );
        window.dispatchEvent(
          new CustomEvent("linky-native-push-received", {
            detail: notification,
          }),
        );
      },
    );
    handles.push(receivedHandle);

    const actionHandle = await PushNotifications.addListener(
      "pushNotificationActionPerformed",
      (notification: PushNotificationActionPerformed) => {
        appendPushDebugLog(
          "client",
          "native push notification action",
          notification,
        );
        window.dispatchEvent(
          new CustomEvent(NATIVE_PUSH_ACTION_EVENT, {
            detail: notification,
          }),
        );
      },
    );
    handles.push(actionHandle);
  })().catch(async (error) => {
    await Promise.allSettled(handles.map((handle) => handle.remove()));
    nativePushListenersPromise = null;
    throw error;
  });

  return nativePushListenersPromise;
}

function waitForNativePushToken(): {
  cancel: () => void;
  promise: Promise<string>;
} {
  let waiter: {
    reject: (error: Error) => void;
    resolve: (token: string) => void;
  } | null = null;
  let timeoutId: number | null = null;
  const promise = new Promise<string>((resolve, reject) => {
    waiter = { reject, resolve };
    pendingNativePushTokenWaiters.add(waiter);

    timeoutId = window.setTimeout(() => {
      if (!waiter || !pendingNativePushTokenWaiters.has(waiter)) {
        return;
      }
      pendingNativePushTokenWaiters.delete(waiter);
      reject(new Error("Timed out while waiting for native push token"));
    }, 15000);
  });

  const cancel = () => {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
      timeoutId = null;
    }
    if (waiter) {
      pendingNativePushTokenWaiters.delete(waiter);
    }
  };

  return { cancel, promise };
}

async function requestNativePushToken(): Promise<string> {
  await ensureNativePushListeners();
  const tokenWait = waitForNativePushToken();
  try {
    await PushNotifications.register();
  } catch (error) {
    tokenWait.cancel();
    throw error;
  }
  return tokenWait.promise;
}

async function registerNativePushNotifications(
  currentNsec: string,
): Promise<PushRegistrationResult> {
  const permissionState = getNativeNotificationPermissionState();
  if (permissionState === null || permissionState === "unsupported") {
    appendPushDebugLog("client", "native push unsupported", {
      permissionState,
    });
    return {
      success: false,
      error:
        "Native push není v tomto buildu nakonfigurovaný. V Android shellu chybí google-services.json.",
    };
  }

  const granted = await requestNotificationPermission();
  const transport = getNativePushTransport();
  appendPushDebugLog("client", "native push registration requested", {
    granted,
    permissionState,
    transport,
  });

  if (!granted) {
    return { success: false, error: "Nativni notifikace nejsou povolene" };
  }

  const result =
    transport === "unifiedpush"
      ? await registerUnifiedPush(currentNsec)
      : await registerFcmPush(currentNsec);
  if (result.success) {
    await dropOtherTransportRegistration(currentNsec, transport);
  }
  reportAppLog({
    tag: "push.nativeRegistered",
    summary: result.success
      ? `native push registered via ${transport}`
      : `native push registration via ${transport} failed`,
    links: { pubkey: derivePushIdentity(currentNsec).pubkey },
    payload: {
      transport,
      ...(result.success ? {} : { error: result.error ?? "unknown" }),
    },
  });
  return result;
}

async function registerUnifiedPush(
  currentNsec: string,
): Promise<PushRegistrationResult> {
  try {
    const registration = await requestNativeUnifiedPushEndpoint(
      await fetchVapidPublicKey(),
    );
    appendPushDebugLog("client", "unifiedpush registration result", {
      endpointHash:
        registration.status === "endpoint"
          ? registration.endpoint.slice(-24)
          : null,
      reason: registration.status === "failed" ? registration.reason : null,
    });
    if (registration.status === "failed") {
      return registration.reason === "NO_DISTRIBUTOR"
        ? {
            success: false,
            error: "UnifiedPush: NO_DISTRIBUTOR",
            reason: "no_push_distributor",
          }
        : { success: false, error: `UnifiedPush: ${registration.reason}` };
    }
    return await subscribeWebPushEndpoint({
      currentNsec,
      replacedEndpoint: null,
      subscription: {
        endpoint: registration.endpoint,
        expirationTime: null,
        keys: { p256dh: registration.p256dh, auth: registration.auth },
      },
    });
  } catch (error) {
    appendPushDebugLog("client", "unifiedpush register exception", { error });
    return { success: false, error: `Chyba: ${String(error ?? "")}` };
  }
}

/** A device that gained or lost Play Services must not keep receiving every push twice. */
async function dropOtherTransportRegistration(
  currentNsec: string,
  transport: NativePushTransport,
): Promise<void> {
  if (transport === "unifiedpush") {
    const staleToken = nativeRegistrationStore.read().id;
    if (staleToken === null) return;
    await cleanupStaleRegistration({
      details: { tokenHash: hashStoredIdentifier(staleToken) },
      logPrefix: "native push fcm token cleanup",
      unregister: () =>
        unregisterOnServer(currentNsec, "/native/unsubscribe", {
          token: staleToken,
        }),
    });
    nativeRegistrationStore.clear();
    return;
  }

  const staleEndpoint = webPushRegistrationStore.read().id;
  if (staleEndpoint === null) return;
  await cleanupStaleRegistration({
    details: { endpointHash: hashStoredIdentifier(staleEndpoint) },
    logPrefix: "native push unifiedpush endpoint cleanup",
    unregister: () =>
      unregisterOnServer(currentNsec, "/unsubscribe", {
        endpoint: staleEndpoint,
      }),
  });
  unregisterNativeUnifiedPush();
  webPushRegistrationStore.clear();
}

async function registerFcmPush(
  currentNsec: string,
): Promise<PushRegistrationResult> {
  try {
    const installationId = getOrCreatePushInstallationId();
    const { pubkey } = derivePushIdentity(currentNsec);
    const { id: previousToken, pubkey: storedPubkey } =
      nativeRegistrationStore.read();
    const token = await requestNativePushToken();

    const challenge = await requestChallenge(pubkey, "subscribe");
    const proof = await createOwnershipProof({
      action: "subscribe",
      challenge: challenge.challenge,
      currentNsec,
    });

    const response = await fetch(`${pushServerUrl()}/native/subscribe`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        cleanupLegacySubscriptions: true,
        installationId,
        proofs: [proof],
        recipientPubkeys: [pubkey],
        device: { platform: "android", token },
      }),
    });

    if (!response.ok) {
      const errorMessage = await readErrorMessage(response);
      appendPushDebugLog("client", "native push register server error", {
        errorMessage,
        installationId,
        pubkey,
        status: response.status,
        tokenHash: hashStoredIdentifier(token),
      });
      return {
        success: false,
        error: `Server vrátil chybu ${response.status}: ${errorMessage}`,
      };
    }

    const shouldCleanupPreviousToken =
      previousToken !== null &&
      previousToken !== token &&
      (storedPubkey === null || storedPubkey === pubkey);
    if (shouldCleanupPreviousToken) {
      await cleanupStaleRegistration({
        details: {
          installationId,
          previousTokenHash: hashStoredIdentifier(previousToken),
          pubkey,
          tokenHash: hashStoredIdentifier(token),
        },
        logPrefix: "native push stale token cleanup",
        unregister: () =>
          unregisterOnServer(currentNsec, "/native/unsubscribe", {
            token: previousToken,
          }),
      });
    }

    nativeRegistrationStore.write(token, pubkey);

    appendPushDebugLog("client", "native push register success", {
      installationId,
      previousTokenHash: hashStoredIdentifier(previousToken),
      pubkey,
      tokenHash: hashStoredIdentifier(token),
    });
    return { success: true };
  } catch (error) {
    appendPushDebugLog("client", "native push register exception", {
      error,
    });
    return { success: false, error: `Chyba: ${String(error ?? "")}` };
  }
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (isNativePlatform()) {
    const granted = await requestNativeNotificationPermission();
    appendPushDebugLog("client", "native notification permission result", {
      granted,
      permissionState: getNativeNotificationPermissionState(),
    });
    return granted === true;
  }

  return requestWebNotificationPermission();
}

export async function registerPushNotifications(
  currentNsec: string,
): Promise<PushRegistrationResult> {
  if (isNativePlatform()) {
    return registerNativePushNotifications(currentNsec);
  }
  return registerWebPushNotifications(currentNsec);
}

export async function unregisterPushNotifications(
  currentNsec: string,
): Promise<boolean> {
  setPushNotificationsDisabledByUser(true);

  if (isNativePlatform() && getNativePushTransport() === "unifiedpush") {
    const storedEndpoint = webPushRegistrationStore.read().id;
    const responseOk =
      storedEndpoint !== null &&
      (await unregisterOnServer(currentNsec, "/unsubscribe", {
        endpoint: storedEndpoint,
      }).catch(() => false));
    unregisterNativeUnifiedPush();
    webPushRegistrationStore.clear();
    appendPushDebugLog("client", "unifiedpush unregister result", {
      endpointHash: hashStoredIdentifier(storedEndpoint),
      responseOk,
    });
    return true;
  }

  if (isNativePlatform()) {
    try {
      const storedToken = nativeRegistrationStore.read().id;
      const responseOk =
        storedToken === null
          ? false
          : await unregisterOnServer(currentNsec, "/native/unsubscribe", {
              token: storedToken,
            }).catch(() => false);
      const unregistered = await PushNotifications.unregister()
        .then(() => true)
        .catch(() => false);
      if (responseOk || unregistered) {
        nativeRegistrationStore.clear();
      }
      appendPushDebugLog("client", "native push unregister result", {
        responseOk,
        tokenHash: hashStoredIdentifier(storedToken),
        unregistered,
      });
      return responseOk || unregistered;
    } catch (error) {
      appendPushDebugLog("client", "native push unregister exception", {
        error,
      });
      return false;
    }
  }

  return unregisterWebPushNotifications(currentNsec);
}
