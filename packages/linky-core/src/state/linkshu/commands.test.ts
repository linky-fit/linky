import * as L from "@linky-fit/linkshu";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { normalizeMintUrl } from "../../utils";
import { storedSourceMint } from "../linkshu";
describe("storedSourceMint", () => {
  it("reads a stored mint back from the app's spelling of it", async () => {
    const mint = "https://Mint.Example.com";
    const proofs = L.makeInMemoryProofStore();
    const proof = Schema.decodeUnknownSync(L.NewProof)({
      mint,
      unit: "sat",
      keysetId: "009a1f293253e41e",
      amount: 64,
      secret: `s-${mint}`,
      C: `02${"ab".repeat(32)}`,
      dleq: null,
      state: "available",
      operationId: null,
    });
    Effect.runSync(proofs.write({ insert: [proof] }));
    const app = normalizeMintUrl(mint);
    expect(app).not.toBe(mint);
    const svc = L.linkshuServices({
      bip39Seed: L.Bip39Seed.make(new Uint8Array(64)),
      proofStore: Layer.succeed(L.ProofStore, proofs),
    });
    expect(
      await Effect.runPromise(storedSourceMint(app).pipe(Effect.provide(svc))),
    ).toBe(mint);
  });
});
