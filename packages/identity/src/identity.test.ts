import { encodeNpub, encodeNsec, NostrSecretKey } from "@linky-fit/linkstr";
import { secp256k1 } from "@noble/curves/secp256k1";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { mnemonicToSeedSync } from "@scure/bip39";
import { Effect, Layer, Schema } from "effect";
import { Slip39 } from "slip39-ts";
import { describe, expect, it, vi } from "vitest";
import * as Id from "./index";

const makeSecret = Schema.Uint8Array.pipe(Schema.brand("MasterSecret")).make;
const makePass = Schema.String.pipe(Schema.brand("Slip39Passphrase")).make;
const run = Effect.runPromise;
const hex = bytesToHex;
const runId = <E>(layer: Layer.Layer<Id.MasterSecretProvider, E>) =>
  run(
    Effect.provide(
      Id.IdentityProvider,
      Layer.provideMerge(Id.IdentityProvider.layer, layer),
    ),
  );

// Pinned outputs: name|share|pass|secret|nsec|npub|lnurlPub|cashuMnemonic|cashuSeed|meta|identity|contacts|cashu|transactions|messages
const FULL_VECTORS = [
  "cross-app share|item lilac academic academic armed dress review premium imply typical dominant daisy voting random agency bike dive being coastal rocky||000102030405060708090a0b0c0d0e0f|nsec13lzw09lv9pd6zqtfxykleu8ny8hh0ux37r7qedcghz82m7mmwqjsaj430k|npub1emlla45qgkxa0n6yj243m0uygv6332atrxckg7z5c4226lg3ke2qxdfpgk|023f6e95b4b09b3f85cd37caa78e3424d539986770ed3a96bfc0917cd1e2a43c8d|welcome trigger where when inflict token ready resist humble lift alert peanut cook place virus field banana smile oven hobby tail chair manage easily|650b25127a8e53204e5da804137f545a0cb1fa4497e5833b67768817b6aa50e6d34c28db7a47f79ba0582e3c009535a247f3cc953b37850683738197a1710f29|diet swift world sand heart donate squeeze never inner glove ability exist|license ball recipe unusual strike knock clarify wise paddle learn ladder rack|milk material jacket kite brand bubble enlist steel trend electric banner oyster|plug glow ivory track rookie biology round muscle define injury pen engine|patient edit uncle pudding hamster rare nature park capital board together bench|cactus rigid hard foil vacant wave tobacco tongue twelve atom cigar chase",
  "SLIP-0039 extendable vector|testify swimming academic academic column loyalty smear include exotic bedroom exotic wrist lobe cover grief golden smart junior estimate learn|TREZOR|1679b4516e0ee5954351d288a838f45e|nsec1zprh70eu6spgxgwc44qu7pw2n9x90hs2h2gzs88tc8lcnq7ttxns3q8e03|npub1yqrcj7msh8cjtwaehw8qa8q6rxm8vvhvm9dau9j85wt27v3ddnpswned2f|039387a7a6ce86e37a8df03eb1e251139ba1906a429357cfe07d36142eb62bc21a|lake company sunny cereal believe art spice voice tool tornado fetch route visit canyon enjoy bar exist plate van manual dial feel debate ribbon|484da4deeee476f4da394820cef20a77ae490c3e4d7b061783d957352473006c948e4875042fe7d1ea3a6a8be9287753a66a47af9531df10e0ae9df8eaf2c1dd|cost grief vendor sausage method thing fantasy report fruit remain robust silent|short police skin camera real exile shoot exclude cute weather resist myth|beauty describe favorite over reunion guide horn hover retire penalty argue shy|fancy develop burden elder throw depend plastic case shove follow cherry melt|bullet fruit dance special move excess dilemma pigeon good head umbrella ridge|accident consider shoulder walnut safe about post brain since dad spike antenna",
];
const ROLES = (
  ["meta", "identity", "contacts", "cashu", "transactions", "messages"] as const
).map((role) => ({ role }));

describe("identity", () => {
  it.each(FULL_VECTORS)("derives all pinned outputs (%s)", async (row) => {
    const [, raw = "", passStr = "", ...expected] = row.split("|");
    const share = await run(Id.parseSlip39Share(raw));
    const pass = makePass(passStr);
    const secret = await run(
      Id.recoverMasterSecretFromSlip39Share(share, pass),
    );
    const id = await runId(
      Id.MasterSecretProvider.fromSlip39Share(share, pass),
    );
    const owners = await run(
      Id.deriveOwnerMnemonicsFromMasterSecret(secret, ROLES),
    );
    expect([
      hex(secret),
      encodeNsec(id.nostrSigningKey),
      encodeNpub(id.nostrPublicKey),
      Id.deriveLnurlAuthPublicKeyHex(id.nostrSigningKey, "example.com"),
      await run(Id.deriveCashuMnemonicFromMasterSecret(secret)),
      hex(await run(id.cashuWalletSeed)),
      ...owners,
    ]).toEqual(expected);
  });

  it("matches BIP-39 vector, NFKD-normalizes, and rejects bad word counts", async () => {
    const seedHex = async (m: string, p?: string) =>
      hex(await run(Id.bip39MnemonicToSeed(m, p)));
    const ref =
      "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    expect(await seedHex(ref, "TREZOR")).toBe(
      "c55257c360c07c72029aebc1b53c05ed0362ada38ead3e3e9efa3708e53495531f09a6987599d18264c1e1c92f2cf141630c7a3c4ab7c81b2f001698e7463b04",
    );
    const m =
      "legal winner thank year wave sausage worth useful legal winner thank yellow";
    expect(await seedHex(m, "café")).toBe(await seedHex(m, "café"));
    expect(await seedHex(m, "café")).toBe(hex(mnemonicToSeedSync(m, "café")));
    await expect(
      run(Id.bip39MnemonicToSeed("abandon abandon abandon")),
    ).rejects.toThrow("Failed to derive the BIP-39 seed");
  });

  it("derives exact expected keys from the 64-byte regression seed", async () => {
    const seed = makeSecret(
      new Uint8Array(Array.from({ length: 64 }, (_, i) => (i + 1) % 256)),
    );
    const id = await runId(Layer.succeed(Id.MasterSecretProvider, seed));
    expect([
      hex(id.nostrSigningKey),
      id.nostrPublicKey,
      hex(await run(id.cashuWalletSeed)),
    ]).toEqual([
      "6467093d4ff55fb8d8158d578a44bb984a62513b9043b2d2ff8fc0820be877c7",
      "b402852069fe3caa7a74c19f5f8a363c9d0d6d1ae7b4acc7c5798aefd443d773",
      "79f289bb2ed0276d7f5ac120d499b46d6da6f181c030c3a3891e5c5eeacc1265b45791f7922816cf4bf685d12659f0c62a41c044d0a835a6de482ab4c5a7b4a4",
    ]);
  });

  it("validates, round-trips, normalizes, and rejects corrupt SLIP-39 shares", async () => {
    const parse = Id.parseSlip39Share;
    const recover = Id.recoverMasterSecretFromSlip39Share;
    await expect(run(parse("not a valid slip39 share"))).rejects.toThrow();
    const share = await run(Id.createSlip39Share());
    expect(Id.looksLikeSlip39Share(share)).toBe(true);
    const secret = await run(recover(share));
    expect(secret).toBeInstanceOf(Uint8Array);
    expect(secret.length >= 16 && secret.length <= 64).toBe(true);

    const ids = async (raw: string) => {
      const id = await runId(
        Id.MasterSecretProvider.fromSlip39Share(await run(parse(raw))),
      );
      return [
        id.nostrPublicKey,
        id.nostrSigningKey,
        await run(id.cashuWalletSeed),
      ];
    };
    const noisy = `  ${share.toUpperCase().replaceAll(" ", "   ")}  `;
    expect(await ids(noisy)).toEqual(await ids(share));

    const spy = vi
      .spyOn(Slip39, "recoverSecret")
      .mockResolvedValue([256, ...Array<number>(15).fill(0)]);
    try {
      await expect(run(recover(share))).rejects.toThrow(
        "Recovered SLIP-39 secret has invalid byte shape",
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("derives unlinkable normalized LNURL-auth keys and verifiable signatures", () => {
    const pub = Id.deriveLnurlAuthPublicKeyHex;
    const sign = Id.signLnurlAuthChallenge;
    const domain = "example.com";
    const alice = NostrSecretKey.make(new Uint8Array(32).fill(1));
    const bob = NostrSecretKey.make(new Uint8Array(32).fill(2));
    const challenge = hexToBytes(
      "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90",
    );
    const key = pub(alice, domain);
    expect(key).not.toBe(pub(alice, "other.example.com"));
    expect(key).not.toBe(pub(bob, domain));
    expect(pub(alice, "ExAmple.COM")).toBe(key);
    expect(pub(alice, " example.com. ")).toBe(key);
    const sig = sign({ challenge, domain, nostrSecretKey: alice });
    expect(sig.publicKeyHex).toBe(key);
    expect(sig.publicKeyHex).toMatch(/^0[23][0-9a-f]{64}$/);
    expect(
      secp256k1.verify(
        hexToBytes(sig.signatureHex),
        challenge,
        hexToBytes(key),
      ),
    ).toBe(true);
    expect(() =>
      sign({ challenge: new Uint8Array(31), domain, nostrSecretKey: alice }),
    ).toThrow();
  });
});
