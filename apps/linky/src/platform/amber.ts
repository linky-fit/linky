import {
  checkExternalSigner,
  parsePubkey,
  type ExternalSigner,
  type Pubkey,
} from "@linky-fit/linkstr";
import { SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { modulePort, amberStorage, type Method } from "./amberPort";
export const supportsAmber = modulePort !== null;
const key = (local: Pubkey) => "linky.amber." + local;

const sinceKey = (local: Pubkey, pubkey: Pubkey) =>
  "linky.amberSince." + local + "." + pubkey;

const permissions = JSON.stringify([
  { type: "nip44_encrypt" },
  { type: "nip44_decrypt" },
  ...[0, 13, 10000, 10002, 10050, 22242, 24139, 30315].map((kind) => ({
    type: "sign_event",
    kind,
  })),
]);

const signerFor = (
  pubkey: Pubkey,
  onUnavailable?: () => void,
): ExternalSigner => {
  let warned = false;
  const request = async (method: Method, payload: string, peer = "") => {
    const value = await modulePort
      ?.request(method, payload, peer, pubkey)
      .catch(() => null);
    if (
      !value ||
      (method === "NIP44_ENCRYPT" && !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    ) {
      reportAppLog({
        tag: "amber.unavailable",
        summary: "Amber could not complete a request",
        links: { pubkey },
        payload: { method },
      });
      if (!warned) onUnavailable?.();
      warned = true;
      throw new Error("Amber unavailable");
    }
    return value;
  };
  return {
    pubkey,
    signEvent: (json) => request("SIGN_EVENT", json),
    encrypt: (peer, text) => request("NIP44_ENCRYPT", text, peer),
    decrypt: (peer, ciphertext) => request("NIP44_DECRYPT", ciphertext, peer),
  };
};

export const connectAmber = async (): Promise<Pubkey | null> => {
  reportAppLog({
    tag: "amber.connect",
    summary: "Requested an identity from Amber",
    payload: {},
  });
  const result = await modulePort?.connect(permissions);
  if (!result) return null;
  const pubkey = parsePubkey(result);
  if (!pubkey) throw new Error("Invalid Amber identity");
  await checkExternalSigner(signerFor(pubkey));
  return pubkey;
};

export const readAmber = (local: Pubkey, onUnavailable?: () => void) => {
  const value = amberStorage?.getItem(key(local));
  if (value == null) return null;
  const pubkey = parsePubkey(value);
  if (!pubkey) throw new Error("Invalid stored Amber identity");
  const since = Number(amberStorage?.getItem(sinceKey(local, pubkey)));
  return {
    ...signerFor(pubkey, onUnavailable),
    connectedAtSec:
      Number.isSafeInteger(since) && since > 0 ? since : nowSeconds(),
  };
};

export function saveAmber(local: Pubkey, pubkey: Pubkey | null) {
  if (!amberStorage) throw new Error("Amber unavailable");
  // Shared conversations can contain unread messages for the previous identity.
  if (
    amberStorage.getItem(key(local)) !== pubkey &&
    amberStorage.getItem(SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY) !== "0"
  )
    amberStorage.setItem(
      SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
      String(nowSeconds()),
    );
  if (pubkey) {
    if (!amberStorage.getItem(sinceKey(local, pubkey)))
      amberStorage.setItem(sinceKey(local, pubkey), String(nowSeconds()));
    amberStorage.setItem(key(local), pubkey);
  } else amberStorage.removeItem(key(local));
  reportAppLog({
    tag: "amber.identity",
    summary: pubkey
      ? "Connected Amber on this device"
      : "Disconnected Amber on this device",
    links: { pubkey: pubkey ?? local },
    payload: { connected: !!pubkey },
  });
}
