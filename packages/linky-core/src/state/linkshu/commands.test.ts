import * as L from "@linky-fit/linkshu";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vitest";
import { normalizeMintUrl } from "../../utils/mint";
import { storedSourceMint } from "./commands";
describe("storedSourceMint", () => {
  it("reads a stored mint back from the app's spelling of it", async () => {
    const mint = "https://Mint.Example.com";
    const proofs = L.makeInMemoryProofStore();
    Effect.runSync(
      proofs.write({
        insert: [
          Schema.decodeUnknownSync(L.NewProof)({
            mint,
            unit: "sat",
            keysetId: "009a1f293253e41e",
            amount: 64,
            secret: `s-${mint}`,
            C: "02" + "ab".repeat(32),
            dleq: null,
            state: "available",
            operationId: null,
          }),
        ],
      }),
    );
    const app = normalizeMintUrl(mint);
    expect(app).not.toBe(mint);
    const src = await Effect.runPromise(
      storedSourceMint(app).pipe(
        Effect.provide(
          L.linkshuServices({
            bip39Seed: L.Bip39Seed.make(new Uint8Array(64)),
            proofStore: Layer.succeed(L.ProofStore, proofs),
          }),
        ),
      ),
    );
    expect(src).toBe(mint);
  });
});
