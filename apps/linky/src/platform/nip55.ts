import { Schema } from "effect";
import {
  checkExternalSigner,
  parsePubkey,
  type ExternalSigner,
  Pubkey,
} from "@linky-fit/linkstr";
import { SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  modulePort,
  signerStorage,
  type Method,
  type SignerApp,
} from "./nip55Port";
export const supportsSigner = modulePort !== null;
const key = (local: Pubkey) => "linky.amber." + local;

const sinceKey = (local: Pubkey, pubkey: Pubkey) =>
  "linky.amberSince." + local + "." + pubkey;

const Binding = Schema.Struct({
  pubkey: Pubkey,
  packageName: Schema.String,
  certificate: Schema.String,
});
type Binding = typeof Binding.Type;
const decodeBinding = Schema.decodeUnknownSync(Schema.fromJsonString(Binding));

// The first Android preview stored only the public key. Require a reconnect before sharing plaintext.
const stored = (local: Pubkey) => {
  const value = signerStorage?.getItem(key(local));
  if (value == null) return null;
  const pubkey = parsePubkey(value);
  return pubkey
    ? { pubkey, packageName: "", certificate: "" }
    : decodeBinding(value);
};

const permissions = JSON.stringify([
  { type: "nip44_encrypt" },
  { type: "nip44_decrypt" },
  ...[0, 13, 10000, 10002, 10050, 22242, 24139, 30000, 30315].map((kind) => ({
    type: "sign_event",
    kind,
  })),
]);

const signerFor = (
  { pubkey, packageName, certificate }: Binding,
  onUnavailable?: () => void,
): ExternalSigner => {
  let warned = false;
  const request = async (method: Method, payload: string, peer = "") => {
    const value =
      packageName &&
      (await modulePort
        ?.request(packageName, certificate, method, payload, peer, pubkey)
        .catch(() => null));
    if (
      !value ||
      (method === "NIP44_ENCRYPT" && !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    ) {
      reportAppLog({
        tag: "signer.unavailable",
        summary: "The signer could not complete a request",
        links: { pubkey },
        payload: { method },
      });
      if (!warned) onUnavailable?.();
      warned = true;
      throw new Error("signer unavailable");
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

export const connectSigner = async ({
  packageName,
  certificate,
}: SignerApp): Promise<Binding | null> => {
  reportAppLog({
    tag: "signer.connect",
    summary: "Requested an identity from the signer",
    payload: {},
  });
  const result = await modulePort?.connect(
    packageName,
    certificate,
    permissions,
  );
  if (!result) return null;
  const pubkey = parsePubkey(result);
  if (!pubkey) throw new Error("Invalid signer identity");
  const binding = { pubkey, packageName, certificate };
  await checkExternalSigner(signerFor(binding));
  return binding;
};

export const readSigner = (local: Pubkey, onUnavailable?: () => void) => {
  const binding = stored(local);
  if (!binding) return null;
  const { pubkey } = binding;
  const since = Number(signerStorage?.getItem(sinceKey(local, pubkey)));
  return {
    ...signerFor(binding, onUnavailable),
    connectedAtSec:
      Number.isSafeInteger(since) && since > 0 ? since : nowSeconds(),
  };
};

export function saveSigner(local: Pubkey, binding: Binding | null) {
  const pubkey = binding?.pubkey ?? null;
  if (!signerStorage) throw new Error("signer unavailable");
  // Shared conversations can contain unread messages for the previous identity.
  if (
    stored(local)?.pubkey !== pubkey &&
    signerStorage.getItem(SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY) !== "0"
  )
    signerStorage.setItem(
      SEEN_RECEIPTS_ENABLED_AT_SEC_STORAGE_KEY,
      String(nowSeconds()),
    );
  if (pubkey) {
    if (!signerStorage.getItem(sinceKey(local, pubkey)))
      signerStorage.setItem(sinceKey(local, pubkey), String(nowSeconds()));
    signerStorage.setItem(key(local), JSON.stringify(binding));
  } else signerStorage.removeItem(key(local));
  reportAppLog({
    tag: "signer.identity",
    summary: pubkey
      ? "Connected a signer on this device"
      : "Disconnected the signer on this device",
    links: { pubkey: pubkey ?? local },
    payload: { connected: !!pubkey },
  });
}
