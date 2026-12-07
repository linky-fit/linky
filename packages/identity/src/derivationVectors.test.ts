import { encodeNpub, encodeNsec } from "@linky-fit/linkstr";
import { bytesToHex } from "@noble/hashes/utils.js";
import { Effect, Layer } from "effect";
import { describe, expect, test } from "vitest";
import {
  deriveCashuMnemonicFromMasterSecret,
  deriveOwnerMnemonicsFromMasterSecret,
} from "./derive";
import { Slip39Passphrase } from "./domain";
import { IdentityProvider } from "./IdentityProvider";
import { deriveLnurlAuthPublicKeyHex } from "./lnurlAuth";
import { MasterSecretProvider } from "./MasterSecretProvider";
import { parseSlip39Share, recoverMasterSecretFromSlip39Share } from "./slip39";

/**
 * Every output derived from a share, pinned from the implementation that
 * shipped before derivation moved to WebCrypto PBKDF2. A change here breaks
 * every existing account.
 */
interface DerivationVector {
  readonly share: string;
  readonly passphrase: string;
  readonly masterSecret: string;
  readonly nsec: string;
  readonly npub: string;
  readonly appMnemonic: string;
  readonly cashuMnemonic: string;
  readonly cashuWalletSeed: string;
  readonly ownerMnemonics: {
    readonly identity: string;
    readonly errorTracker: string;
    readonly contacts: string;
    readonly cashu: string;
    readonly transactions: string;
    readonly messages: string;
  };
  readonly lnurlAuthPublicKey: string;
}

const VECTORS: Record<string, DerivationVector> = {
  "cross-app share": {
    share:
      "item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky",
    passphrase: "",
    masterSecret: "000102030405060708090a0b0c0d0e0f",
    nsec: "nsec13lzw09lv9pd6zqtfxykleu8ny8hh0ux37r7qedcghz82m7mmwqjsaj430k",
    npub: "npub1emlla45qgkxa0n6yj243m0uygv6332atrxckg7z5c4226lg3ke2qxdfpgk",
    appMnemonic:
      "diet swift world sand heart donate squeeze never inner glove ability exist",
    cashuMnemonic:
      "welcome trigger where when inflict token ready resist humble lift alert peanut cook place virus field banana smile oven hobby tail chair manage easily",
    cashuWalletSeed:
      "650b25127a8e53204e5da804137f545a0cb1fa4497e5833b67768817b6aa50e6d34c28db7a47f79ba0582e3c009535a247f3cc953b37850683738197a1710f29",
    ownerMnemonics: {
      identity:
        "license ball recipe unusual strike knock clarify wise paddle learn ladder rack",
      errorTracker:
        "tenant need that canoe stereo worth chase bus fragile ripple tennis meat",
      contacts:
        "milk material jacket kite brand bubble enlist steel trend electric banner oyster",
      cashu:
        "plug glow ivory track rookie biology round muscle define injury pen engine",
      transactions:
        "patient edit uncle pudding hamster rare nature park capital board together bench",
      messages:
        "cactus rigid hard foil vacant wave tobacco tongue twelve atom cigar chase",
    },
    lnurlAuthPublicKey:
      "023f6e95b4b09b3f85cd37caa78e3424d539986770ed3a96bfc0917cd1e2a43c8d",
  },
  // SLIP-0039 test vector "Valid extendable mnemonic without sharing (128 bits)".
  "SLIP-0039 extendable vector": {
    share:
      "testify swimming academic academic column loyalty smear include exotic bedroom exotic wrist lobe cover grief golden smart junior estimate learn",
    passphrase: "TREZOR",
    masterSecret: "1679b4516e0ee5954351d288a838f45e",
    nsec: "nsec1zprh70eu6spgxgwc44qu7pw2n9x90hs2h2gzs88tc8lcnq7ttxns3q8e03",
    npub: "npub1yqrcj7msh8cjtwaehw8qa8q6rxm8vvhvm9dau9j85wt27v3ddnpswned2f",
    appMnemonic:
      "cost grief vendor sausage method thing fantasy report fruit remain robust silent",
    cashuMnemonic:
      "lake company sunny cereal believe art spice voice tool tornado fetch route visit canyon enjoy bar exist plate van manual dial feel debate ribbon",
    cashuWalletSeed:
      "484da4deeee476f4da394820cef20a77ae490c3e4d7b061783d957352473006c948e4875042fe7d1ea3a6a8be9287753a66a47af9531df10e0ae9df8eaf2c1dd",
    ownerMnemonics: {
      identity:
        "short police skin camera real exile shoot exclude cute weather resist myth",
      errorTracker:
        "sport electric clarify bullet rifle depth forward random tuition tragic inner churn",
      contacts:
        "beauty describe favorite over reunion guide horn hover retire penalty argue shy",
      cashu:
        "fancy develop burden elder throw depend plastic case shove follow cherry melt",
      transactions:
        "bullet fruit dance special move excess dilemma pigeon good head umbrella ridge",
      messages:
        "accident consider shoulder walnut safe about post brain since dad spike antenna",
    },
    lnurlAuthPublicKey:
      "039387a7a6ce86e37a8df03eb1e251139ba1906a429357cfe07d36142eb62bc21a",
  },
};

const deriveEverything = async ({
  share: raw,
  passphrase,
}: DerivationVector) => {
  const share = await Effect.runPromise(parseSlip39Share(raw));
  const pass = Slip39Passphrase.make(passphrase);
  const masterSecret = await Effect.runPromise(
    recoverMasterSecretFromSlip39Share(share, pass),
  );
  const identity = await Effect.runPromise(
    Effect.provide(
      IdentityProvider,
      Layer.provideMerge(
        IdentityProvider.layer,
        MasterSecretProvider.fromSlip39Share(share, pass),
      ),
    ),
  );
  const [meta, ...owners] = await Effect.runPromise(
    deriveOwnerMnemonicsFromMasterSecret(masterSecret, [
      { role: "meta" },
      { role: "identity" },
      { role: "errorTracker" },
      { role: "contacts" },
      { role: "cashu" },
      { role: "transactions" },
      { role: "messages" },
    ]),
  );
  const [identityOwner, errorTracker, contacts, cashu, transactions, messages] =
    owners;
  return {
    share: raw,
    passphrase,
    masterSecret: bytesToHex(masterSecret),
    nsec: encodeNsec(identity.nostrSigningKey),
    npub: encodeNpub(identity.nostrPublicKey),
    appMnemonic: meta,
    cashuMnemonic: await Effect.runPromise(
      deriveCashuMnemonicFromMasterSecret(masterSecret),
    ),
    cashuWalletSeed: bytesToHex(
      await Effect.runPromise(identity.cashuWalletSeed),
    ),
    ownerMnemonics: {
      identity: identityOwner,
      errorTracker,
      contacts,
      cashu,
      transactions,
      messages,
    },
    lnurlAuthPublicKey: deriveLnurlAuthPublicKeyHex(
      identity.nostrSigningKey,
      "example.com",
    ),
  };
};

describe("derivation vectors", () => {
  test.each(Object.entries(VECTORS))(
    "%s derives its pinned outputs",
    async (_name, vector) => {
      expect(await deriveEverything(vector)).toEqual(vector);
    },
  );
});
