import { createECDH } from "node:crypto";
import { OutputData } from "@cashu/cashu-ts";
import { describe, expect, it } from "vitest";
import { createFastDeterministicOutput } from "./fastBlind";
import type { CreateEcdh } from "./nativeSecp256k1";

const nodeCreateEcdh: CreateEcdh = (curve) => createECDH(curve);

describe("fastBlind", () => {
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
