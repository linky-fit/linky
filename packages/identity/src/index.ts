import { derivePubkey, NostrSecretKey, type Pubkey } from "@linky-fit/linkstr";
import { secp256k1 } from "@noble/curves/secp256k1";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import { HDKey } from "@scure/bip32";
import {
  entropyToMnemonic,
  mnemonicToSeedWebcrypto as toSeed,
} from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import { type Brand, Context, Effect, Layer, Schema } from "effect";
import { Slip39 } from "slip39-ts";

const utf8 = (v: string) => new TextEncoder().encode(v);
const toWords = (v: string) => v.split(/\s+/).filter(Boolean);
const normalizeShare = (v: string) => toWords(v.toLowerCase()).join(" ");
const bytes = (min: number, max = min) =>
  Schema.Uint8Array.check(Schema.isBetweenLength(min, max));
const brand = Schema.brand;

const MasterSecretSchema = bytes(16, 64).pipe(brand("MasterSecret"));
export type MasterSecret = typeof MasterSecretSchema.Type;
const CashuSeedSchema = bytes(64).pipe(brand("CashuSeed"));
export type CashuSeed = typeof CashuSeedSchema.Type;
export type OwnerKey = Uint8Array & Brand.Brand<"OwnerKey">;
const PassphraseSchema = Schema.String.pipe(brand("Slip39Passphrase"));
export type Slip39Passphrase = typeof PassphraseSchema.Type;
const LaneIndexSchema = Schema.Natural.pipe(brand("OwnerLaneIndex"));
export type OwnerLaneIndex = typeof LaneIndexSchema.Type;
const ShareSchema = Schema.String.check(
  Schema.makeFilter(
    (v): v is string =>
      typeof v === "string" &&
      toWords(v).length === 20 &&
      v === normalizeShare(v) &&
      Slip39.validateMnemonic(v),
  ),
).pipe(brand("Slip39Share"));
export type Slip39Share = typeof ShareSchema.Type;
const Mnemonic12Schema = Schema.String.pipe(brand("Bip39Mnemonic12"));
export type Bip39Mnemonic12 = typeof Mnemonic12Schema.Type;
const Mnemonic24Schema = Schema.String.pipe(brand("Bip39Mnemonic24"));
export type Bip39Mnemonic24 = typeof Mnemonic24Schema.Type;

// Cross-app contract with Payky (see crossAppDerivation.test.ts). Role 7' is retired.
const OWNER_BRANCH = {
  meta: 1,
  contacts: 2,
  cashu: 3,
  messages: 4,
  transactions: 5,
  identity: 6,
} as const;
export type OwnerRole = keyof typeof OWNER_BRANCH;

export interface CreateSlip39ShareOptions {
  readonly passphrase?: Slip39Passphrase;
  readonly title?: string;
}
export interface OwnerMnemonicRequest {
  readonly index?: OwnerLaneIndex;
  readonly role: OwnerRole;
}
export interface LnurlAuthSignature {
  readonly publicKeyHex: string;
  readonly signatureHex: string;
}

const errorFields = {
  cause: Schema.optional(Schema.Unknown),
  message: Schema.String,
};
export class IdentityDerivationError extends Schema.TaggedError<IdentityDerivationError>()(
  "IdentityDerivationError",
  errorFields,
) {}
export class IdentityProviderError extends Schema.TaggedError<IdentityProviderError>()(
  "IdentityProviderError",
  errorFields,
) {}

const deriveErr = (message: string) => (cause?: unknown) =>
  new IdentityDerivationError({ cause, message });
const providerErr = (message: string) => (cause?: unknown) =>
  new IdentityProviderError({ cause, message });
const trySync = <A>(fn: () => A, message: string) =>
  Effect.try({ try: fn, catch: deriveErr(message) });
const tryAsync = <A>(fn: () => Promise<A>, message: string) =>
  Effect.tryPromise({ try: fn, catch: deriveErr(message) });
const decode = <A, I>(s: Schema.Codec<A, I>, x: unknown, msg: string) =>
  Schema.decodeUnknownEffect(s)(x).pipe(Effect.mapError(deriveErr(msg)));

const NOSTR_PATH = "m/44'/1237'/0'/0/0";
const BIP85_BASE = "m/83696968'/39'/0'/24'";
const CASHU_SEED_PATH = `${BIP85_BASE}/0'`;
const BIP85_KEY = utf8("bip-entropy-from-k");
const LNURL_HASH_MSG = utf8("linky/lnurl-auth/hashing-key/v1");
const EMPTY_PASS = PassphraseSchema.make("");
const ZERO_LANE = LaneIndexSchema.make(0);
const isByte = (n: number) => Number.isInteger(n) && n >= 0 && n <= 255;
const fromSeed = (seed: Uint8Array) => HDKey.fromMasterSeed(seed);
const pubHex = (k: Uint8Array) => bytesToHex(secp256k1.getPublicKey(k, true));
const ownerPath = (role: OwnerRole, index: OwnerLaneIndex = ZERO_LANE) =>
  `${BIP85_BASE}/${OWNER_BRANCH[role]}'/${role === "meta" || role === "identity" ? 0 : index}'`;
const bip85Mnemonic = (root: HDKey, path: string, len: 16 | 32) => {
  const { privateKey } = root.derive(path);
  if (!privateKey) throw new Error(`BIP-85 derivation failed at ${path}`);
  return entropyToMnemonic(
    hmac(sha512, BIP85_KEY, privateKey).slice(0, len),
    wordlist,
  );
};

export const looksLikeSlip39Share = (raw: string): boolean =>
  toWords(raw).length === 20;
export const parseSlip39Share = (input: string) =>
  decode(
    ShareSchema,
    normalizeShare(input),
    "Invalid SLIP-39 share (expected a valid 20-word share)",
  );
export const recoverMasterSecretFromSlip39Share = (
  share: Slip39Share,
  passphrase: Slip39Passphrase = EMPTY_PASS,
) =>
  tryAsync(
    () => Slip39.recoverSecret([share], passphrase),
    "Failed to recover master secret from SLIP-39 share",
  ).pipe(
    Effect.flatMap((raw) =>
      decode(
        MasterSecretSchema,
        Array.isArray(raw) && raw.every(isByte) ? Uint8Array.from(raw) : null,
        "Recovered SLIP-39 secret has invalid byte shape",
      ),
    ),
  );
export const createSlip39Share = (options?: CreateSlip39ShareOptions) =>
  tryAsync(async () => {
    const entropy = new Uint8Array(16);
    globalThis.crypto.getRandomValues(entropy);
    const title = (options?.title ?? "Linky").trim() || "Linky";
    const slip = await Slip39.fromArray(Array.from(entropy), {
      groupThreshold: 1,
      groups: [[1, 1, title]],
      passphrase: options?.passphrase ?? EMPTY_PASS,
      title,
    });
    const first = slip.fromPath("r/0").mnemonics[0];
    if (typeof first !== "string")
      throw new Error("Generated SLIP-39 share is missing");
    return Schema.decodeUnknownSync(ShareSchema)(normalizeShare(first));
  }, "Failed to create SLIP-39 share");

export const bip39MnemonicToSeed = (mnemonic: string, passphrase = "") =>
  tryAsync(
    () => toSeed(mnemonic, passphrase),
    "Failed to derive the BIP-39 seed",
  );
export const parseOwnerLaneIndex = (input: unknown) =>
  decode(
    LaneIndexSchema,
    input,
    "Invalid owner lane index (expected non-negative integer)",
  );
export const deriveOwnerMnemonicsFromMasterSecret = (
  secret: MasterSecret,
  requests: ReadonlyArray<OwnerMnemonicRequest>,
) =>
  trySync(() => {
    const root = fromSeed(secret);
    return requests.map(({ role, index }) =>
      Mnemonic12Schema.make(bip85Mnemonic(root, ownerPath(role, index), 16)),
    );
  }, "Failed to derive owner mnemonics from master secret");
export const deriveCashuMnemonicFromMasterSecret = (secret: MasterSecret) =>
  trySync(
    () =>
      Mnemonic24Schema.make(
        bip85Mnemonic(fromSeed(secret), CASHU_SEED_PATH, 32),
      ),
    "Failed to derive Cashu mnemonic from master secret",
  );

export class MasterSecretProvider extends Context.Service<
  MasterSecretProvider,
  MasterSecret
>()("MasterSecretProvider") {
  static fromSlip39Share = (
    share: Slip39Share,
    passphrase?: Slip39Passphrase,
  ) =>
    Layer.effect(
      MasterSecretProvider,
      recoverMasterSecretFromSlip39Share(share, passphrase),
    );
}

export class IdentityProvider extends Context.Service<
  IdentityProvider,
  {
    readonly nostrSigningKey: NostrSecretKey;
    readonly nostrPublicKey: Pubkey;
    readonly cashuWalletSeed: Effect.Effect<CashuSeed, IdentityProviderError>;
  }
>()("IdentityProvider", {
  make: Effect.gen(function* () {
    const root = fromSeed(yield* MasterSecretProvider);
    const { privateKey } = root.derive(NOSTR_PATH);
    if (!privateKey) return yield* providerErr("Nostr key derivation failed")();
    const nostrSigningKey = NostrSecretKey.make(privateKey);
    const cashuWalletSeed = yield* Effect.cached(
      Effect.tryPromise({
        try: async () =>
          CashuSeedSchema.make(
            await toSeed(bip85Mnemonic(root, CASHU_SEED_PATH, 32)),
          ),
        catch: providerErr("Cashu wallet seed derivation failed"),
      }),
    );
    return {
      nostrSigningKey,
      nostrPublicKey: derivePubkey(nostrSigningKey),
      cashuWalletSeed,
    };
  }).pipe(
    Effect.catchDefect(providerErr("IdentityProvider initialization failed")),
  ),
}) {
  static readonly layer = Layer.effect(this, this.make);
}

// Derives per-domain LNURL-auth keys from the Nostr secret (not LUD-05 BIP-32)
// so pasted-nsec logins also get stable linking keys.
const deriveLinkingKey = (secretKey: NostrSecretKey, domain: string) => {
  const host = domain.trim().toLowerCase().replace(/\.$/, "");
  const hashingKey = hmac(sha256, secretKey, LNURL_HASH_MSG);
  for (let i = 0; i < 256; i += 1) {
    const k = hmac(sha256, hashingKey, utf8(i === 0 ? host : `${host}/${i}`));
    if (secp256k1.utils.isValidPrivateKey(k)) return k;
  }
  throw deriveErr(`LNURL-auth linking key derivation failed for ${host}`)();
};

export const deriveLnurlAuthPublicKeyHex = (
  nostrSecretKey: NostrSecretKey,
  domain: string,
): string => pubHex(deriveLinkingKey(nostrSecretKey, domain));

export const signLnurlAuthChallenge = (args: {
  challenge: Uint8Array;
  domain: string;
  nostrSecretKey: NostrSecretKey;
}): LnurlAuthSignature => {
  if (args.challenge.length !== 32)
    throw deriveErr("LNURL-auth challenge must be 32 bytes")();
  const key = deriveLinkingKey(args.nostrSecretKey, args.domain);
  // LUD-04 signs raw k1 bytes without re-hashing.
  return {
    publicKeyHex: pubHex(key),
    signatureHex: secp256k1.sign(args.challenge, key).toDERHex(),
  };
};
