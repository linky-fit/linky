import {
  identityFromNsec,
  makePushOwnershipProof,
  UnixSeconds,
  type NostrSecretKey,
  type SignedPlainEvent,
} from "@linky-fit/linkstr";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Schema } from "effect";

const PUSH_INSTALLATION_ID_STORAGE_KEY = "linky.push_installation_id";
const PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY =
  "linky.push_notifications_disabled";

export type PushRegistrationResult =
  | { success: true }
  | {
      success: false;
      /** English detail for logs and the push debug screen, never for the user. */
      error?: string;
      /** The Android phone got no push token from Google Play services. */
      reason?: "push_unavailable";
    };

/** Writes the push debug log on the web; phones keep none. */
export type PushLog = (
  message: string,
  details?: Record<string, unknown>,
) => void;

const noLog: PushLog = () => {};

const ChallengeResponse = Schema.Struct({
  action: Schema.Literals(["subscribe", "unsubscribe"]),
  challenge: NonBlankString,
  expiresAt: Schema.Finite,
  pubkey: NonBlankString,
});
type ChallengeResponse = typeof ChallengeResponse.Type;
const decodeChallengeResponse = Schema.decodeUnknownSync(ChallengeResponse);

export interface OwnershipProof {
  event: SignedPlainEvent;
  pubkey: string;
}

export type PushAction = "subscribe" | "unsubscribe";

export function derivePushIdentity(currentNsec: string): {
  pubkey: string;
  secretKey: NostrSecretKey;
} {
  const identity = identityFromNsec(currentNsec);
  if (!identity) throw new Error("Invalid nsec");
  return identity;
}

export async function readErrorMessage(response: Response): Promise<string> {
  try {
    const text = await response.text();
    return text.trim() || `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export const postJson = (url: string, body: unknown): Promise<Response> =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export async function requestChallenge(
  serverUrl: string,
  pubkey: string,
  action: PushAction,
): Promise<ChallengeResponse> {
  const response = await postJson(`${serverUrl}/auth/challenge`, {
    action,
    pubkey,
  });
  if (!response.ok) throw new Error(await readErrorMessage(response));
  return decodeChallengeResponse(await response.json());
}

export function createOwnershipProof(params: {
  action: PushAction;
  challenge: string;
  currentNsec: string;
}): OwnershipProof {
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

/** Asks the server for a challenge and signs it, proving the identity owns its pubkey. */
export async function proveOwnership(
  serverUrl: string,
  currentNsec: string,
  action: PushAction,
): Promise<{ challenge: ChallengeResponse; proof: OwnershipProof }> {
  const { pubkey } = derivePushIdentity(currentNsec);
  const challenge = await requestChallenge(serverUrl, pubkey, action);
  return {
    challenge,
    proof: createOwnershipProof({
      action,
      challenge: challenge.challenge,
      currentNsec,
    }),
  };
}

export async function unregisterOnServer(
  serverUrl: string,
  currentNsec: string,
  path: "/unsubscribe" | "/native/unsubscribe",
  target: { endpoint: string } | { token: string },
): Promise<boolean> {
  const { proof } = await proveOwnership(serverUrl, currentNsec, "unsubscribe");
  const response = await postJson(`${serverUrl}${path}`, {
    ...target,
    recipientPubkeys: [proof.pubkey],
    proofs: [proof],
  });
  return response.ok;
}

export async function cleanupStaleRegistration(args: {
  details: Record<string, unknown>;
  log?: PushLog;
  logPrefix: string;
  unregister: () => Promise<boolean>;
}): Promise<void> {
  const log = args.log ?? noLog;
  try {
    const removed = await args.unregister();
    log(`${args.logPrefix} result`, { ...args.details, removed });
  } catch (error) {
    log(`${args.logPrefix} failed`, { ...args.details, error });
  }
}

/**
 * Tells the push service when to remind this identity of upcoming recurring
 * payments. The whole set is replaced on every call; the server learns only
 * that this pubkey wants a nudge at those moments.
 */
export async function syncRecurringReminders(
  serverUrl: string,
  currentNsec: string,
  notifyAtSecs: readonly number[],
  log: PushLog = noLog,
): Promise<{ success: boolean; error?: string }> {
  try {
    const { proof } = await proveOwnership(serverUrl, currentNsec, "subscribe");
    const response = await postJson(`${serverUrl}/reminders`, {
      pubkey: proof.pubkey,
      notifyAtSecs: [...notifyAtSecs],
      proofs: [proof],
    });
    if (!response.ok) {
      const errorMessage = await readErrorMessage(response);
      log("recurring reminders sync server error", {
        count: notifyAtSecs.length,
        errorMessage,
        status: response.status,
      });
      return { success: false, error: errorMessage };
    }
    log("recurring reminders synced", { count: notifyAtSecs.length });
    return { success: true };
  } catch (error) {
    log("recurring reminders sync exception", { error });
    return { success: false, error: String(error ?? "") };
  }
}

export function getOrCreatePushInstallationId(kv: KeyValuePort): string {
  const existing = kv.getItem(PUSH_INSTALLATION_ID_STORAGE_KEY);
  if (existing && existing.trim().length > 0) return existing;

  const nextId =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  kv.setItem(PUSH_INSTALLATION_ID_STORAGE_KEY, nextId);
  return nextId;
}

export interface StoredPushRegistration {
  /** Web Push endpoint or native push token, depending on the store. */
  readonly id: string | null;
  readonly pubkey: string | null;
}

export const makePushRegistrationStore = (
  kv: KeyValuePort,
  idKey: string,
  pubkeyKey: string,
) => ({
  read: (): StoredPushRegistration => ({
    id: kv.getItem(idKey),
    pubkey: kv.getItem(pubkeyKey),
  }),
  write: (id: string, pubkey: string): void => {
    kv.setItem(idKey, id);
    kv.setItem(pubkeyKey, pubkey);
  },
  clear: (): void => {
    kv.removeItem(idKey);
    kv.removeItem(pubkeyKey);
  },
});

export const arePushNotificationsDisabledByUser = (kv: KeyValuePort): boolean =>
  kv.getItem(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY) === "1";

export const setPushNotificationsDisabledByUser = (
  kv: KeyValuePort,
  disabled: boolean,
): void => {
  if (disabled) kv.setItem(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY, "1");
  else kv.removeItem(PUSH_NOTIFICATIONS_DISABLED_STORAGE_KEY);
};
