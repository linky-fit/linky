import { createECDH } from "node:crypto";
import { blindMessage, OutputData } from "@cashu/cashu-ts";
import { describe, expect, it, vi } from "vitest";
import {
  createFastDeterministicOutput,
  fastBlindMessage,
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
});
