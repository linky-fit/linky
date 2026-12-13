import {
  identityFromNsec,
  makePushOwnershipProof,
  UnixSeconds,
  type SignedPlainEvent,
} from "@linky-fit/linkstr";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { NonBlankString } from "@linky-fit/linky-core/utils/schema";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { Schema } from "effect";

const INSTALL_KEY = "linky.push_installation_id";
const DISABLED_KEY = "linky.push_notifications_disabled";

export type PushRegistrationResult =
  | { success: true }
  | { success: false; error?: string; reason?: "no_push_distributor" };
export interface OwnershipProof {
  event: SignedPlainEvent;
  pubkey: string;
}

const decodeChallenge = Schema.decodeUnknownSync(
  Schema.Struct({
    action: Schema.Literals(["subscribe", "unsubscribe"]),
    challenge: NonBlankString,
    expiresAt: Schema.Finite,
    pubkey: NonBlankString,
  }),
);

export const readErrorMessage = async (res: Response): Promise<string> =>
  (await res.text().catch(() => "")).trim() || `HTTP ${res.status}`;

export const postJson = (url: string, body: unknown) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export async function proveOwnership(
  serverUrl: string,
  currentNsec: string,
  action: "subscribe" | "unsubscribe",
) {
  const id = identityFromNsec(currentNsec);
  if (!id) throw new Error("Invalid nsec");
  const res = await postJson(`${serverUrl}/auth/challenge`, {
    action,
    pubkey: id.pubkey,
  });
  if (!res.ok) throw new Error(await readErrorMessage(res));
  const challenge = decodeChallenge(await res.json());
  const proof: OwnershipProof = {
    event: makePushOwnershipProof(
      { action, challenge: challenge.challenge },
      id.secretKey,
      UnixSeconds.make(nowSeconds()),
    ),
    pubkey: id.pubkey,
  };
  return { challenge, proof };
}

export async function unregisterOnServer(
  serverUrl: string,
  currentNsec: string,
  path: "/unsubscribe" | "/native/unsubscribe",
  target: { endpoint: string } | { token: string },
): Promise<boolean> {
  const { proof } = await proveOwnership(serverUrl, currentNsec, "unsubscribe");
  return (
    await postJson(`${serverUrl}${path}`, {
      ...target,
      recipientPubkeys: [proof.pubkey],
      proofs: [proof],
    })
  ).ok;
}

export async function syncRecurringReminders(
  serverUrl: string,
  currentNsec: string,
  notifyAtSecs: readonly number[],
): Promise<{ success: boolean; error?: string }> {
  try {
    const { proof } = await proveOwnership(serverUrl, currentNsec, "subscribe");
    const res = await postJson(`${serverUrl}/reminders`, {
      pubkey: proof.pubkey,
      notifyAtSecs: [...notifyAtSecs],
      proofs: [proof],
    });
    return res.ok
      ? { success: true }
      : { success: false, error: await readErrorMessage(res) };
  } catch (e) {
    return { success: false, error: String(e ?? "") };
  }
}

export const getOrCreatePushInstallationId = (kv: KeyValuePort): string => {
  const existing = kv.getItem(INSTALL_KEY);
  if (existing?.trim()) return existing;
  const id =
    typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : encodeBase64Url(crypto.getRandomValues(new Uint8Array(16)));
  kv.setItem(INSTALL_KEY, id);
  return id;
};

export const makePushRegistrationStore = (
  kv: KeyValuePort,
  idKey: string,
  pubkeyKey: string,
) => ({
  read: () => ({ id: kv.getItem(idKey), pubkey: kv.getItem(pubkeyKey) }),
  write: (id: string, pubkey: string) => (
    kv.setItem(idKey, id),
    kv.setItem(pubkeyKey, pubkey)
  ),
  clear: () => (kv.removeItem(idKey), kv.removeItem(pubkeyKey)),
});

export const arePushNotificationsDisabledByUser = (kv: KeyValuePort) =>
  kv.getItem(DISABLED_KEY) === "1";
export const setPushNotificationsDisabledByUser = (
  kv: KeyValuePort,
  disabled: boolean,
) => (disabled ? kv.setItem(DISABLED_KEY, "1") : kv.removeItem(DISABLED_KEY));
