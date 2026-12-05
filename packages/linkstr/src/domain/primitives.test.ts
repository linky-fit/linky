import { schnorr } from "@noble/curves/secp256k1";
import { Result, Schema } from "effect";
import { isPubkey, Pubkey, RelayUrl } from "./primitives";

describe("RelayUrl", () => {
  it.each([
    "wss://relay.example/path",
    "ws://localhost:7777",
    "ws://127.0.0.1:7777",
    "ws://[::1]:7777",
  ])("accepts %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(true);
  });
  it.each([
    "ws://relay.example",
    "https://relay.example",
    "relay.example",
    "ws://localhost.evil.test",
    "ws://192.168.1.1",
    "wss://user:secret@relay.example",
    "wss://relay.example/#fragment",
  ])("rejects %s", (url) => {
    expect(Schema.is(RelayUrl)(url)).toBe(false);
  });
});

describe("Pubkey", () => {
  // x = 5 has no point on secp256k1; x = 1 has one.
  const offCurve = "0".repeat(63) + "5";
  const onCurve = "0".repeat(63) + "1";

  const liftsX = (hex: string): boolean => {
    try {
      schnorr.utils.lift_x(BigInt(`0x${hex}`));
      return true;
    } catch {
      return false;
    }
  };
  const hexOf = (value: bigint) => value.toString(16).padStart(64, "0");
  const fieldPrime = 2n ** 256n - 2n ** 32n - 977n;

  it("accepts exactly the x coordinates BIP-340 lift_x accepts", () => {
    const random = Array.from({ length: 2_000 }, () =>
      Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex"),
    );
    const edges = [
      0n,
      1n,
      5n,
      fieldPrime - 1n,
      fieldPrime,
      fieldPrime + 1n,
      2n ** 256n - 1n,
    ].map(hexOf);
    for (const hex of [...edges, ...random])
      expect(isPubkey(hex), hex).toBe(liftsX(hex));
  });

  it.each(["abc", "zz".repeat(32), "", "a".repeat(65), "A".repeat(64)])(
    "fails %j as a schema issue when every check runs",
    (malformed) => {
      const result = Schema.decodeUnknownResult(Pubkey)(malformed, {
        errors: "all",
      });
      expect(Result.isFailure(result)).toBe(true);
    },
  );

  it("answers the same for a key it checked before", () => {
    for (let round = 0; round < 2; round += 1) {
      expect(isPubkey(onCurve)).toBe(true);
      expect(isPubkey(offCurve)).toBe(false);
    }
  });
});
