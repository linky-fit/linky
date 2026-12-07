import { createECDH } from "node:crypto";
import { blindMessage, OutputData } from "@cashu/cashu-ts";
import { describe, expect, it, vi } from "vitest";
import {
  createFastDeterministicOutput,
  fastBlindMessage,
  makeFastOutputDataCreator,
  type CreateEcdh,
} from "./fastBlind";

const nodeCreateEcdh: CreateEcdh = (curve) => createECDH(curve);

describe("fastBlind", () => {
  it("matches cashu-ts blindMessage bit-for-bit via OpenSSL ECDH", () => {
    const spy = vi.fn(nodeCreateEcdh);
    const secret = new TextEncoder().encode("deadbeef".repeat(8));
    const r =
      0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcden;

    const fast = fastBlindMessage(secret, r, spy);
    const ref = blindMessage(secret, r);

    expect(spy).toHaveBeenCalledWith("secp256k1");
    expect(fast.B_.toHex(true)).toBe(ref.B_.toHex(true));
    expect(fast.r).toBe(ref.r);
    expect(fast.secret).toEqual(ref.secret);
  });

  it("matches OutputData deterministic derivation for both v00 and v01 keysets", () => {
    const seed = new Uint8Array(64).fill(7);
    const keysets = [
      "009a1f293253e41e",
      "016236b07d9752d5e6c819034d2b4772e71562edacf62e15ec9cdeaeafa4841d78",
    ];
    for (const keysetId of keysets) {
      for (const counter of [1, 42, 631]) {
        const fast = createFastDeterministicOutput(
          16,
          seed,
          counter,
          keysetId,
          nodeCreateEcdh,
        );
        const ref = OutputData.createSingleDeterministicData(
          16,
          seed,
          counter,
          keysetId,
        );
        expect(fast.blindedMessage).toEqual(ref.blindedMessage);
        expect(fast.blindingFactor).toBe(ref.blindingFactor);
        expect(fast.secret).toEqual(ref.secret);
      }
    }
  });

  it("returns undefined OutputDataCreator when createECDH is unavailable", () => {
    expect(makeFastOutputDataCreator(null)).toBeUndefined();
  });

  it("builds deterministic and random outputs via OutputDataCreator", () => {
    const creator = makeFastOutputDataCreator(nodeCreateEcdh);
    expect(creator).toBeDefined();
    if (!creator) return;
    const seed = new Uint8Array(64).fill(9);
    const keyset = {
      id: "009a1f293253e41e",
      keys: {
        1: "02" + "11".repeat(32),
        2: "02" + "22".repeat(32),
        4: "02" + "33".repeat(32),
      },
    };
    const fastDet = creator.createDeterministicData(5, seed, 10, keyset);
    const refDet = OutputData.createDeterministicData(5, seed, 10, keyset);
    expect(fastDet.map((o) => o.blindedMessage)).toEqual(
      refDet.map((o) => o.blindedMessage),
    );
    const random = creator.createRandomData(3, keyset);
    expect(random).toHaveLength(2);
    expect(
      random
        .map((o) => o.blindedMessage.amount.toNumber())
        .sort((a, b) => a - b),
    ).toEqual([1, 2]);
  });
});
