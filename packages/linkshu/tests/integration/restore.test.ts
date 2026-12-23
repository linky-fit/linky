import { Effect } from "effect";
import {
  Receive,
  ReceiveDraft,
  Restore,
  RestoreDraft,
  runLinkshu,
} from "../../src";
import { allProofs } from "../../src/testing/inventory";
import {
  availableTotalOf,
  fundToken,
  mintUrl,
  randomSeed,
  targetMintUrl,
  loadMintWallet,
  tokenOf,
} from "./helpers";

describe("restore vertical against the local mint", () => {
  it("refreshes recovered balances across both mints", async () => {
    const seed = randomSeed();
    const sourceToken = await fundToken(16);
    const targetWallet = await loadMintWallet(targetMintUrl);
    const quote = await targetWallet.createMintQuoteBolt11(16);
    const targetToken = tokenOf(
      await targetWallet.mintProofsBolt11(16, quote, undefined, {
        type: "random",
      }),
      targetMintUrl,
    );
    await runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        const receive = yield* Receive;
        yield* receive.receive(new ReceiveDraft({ text: sourceToken }));
        yield* receive.receive(new ReceiveDraft({ text: targetToken }));
      }),
    );

    const { result, proofs } = await runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        const result = yield* (yield* Restore).restoreAndReclaim(
          new RestoreDraft({ mints: [mintUrl, targetMintUrl] }),
        );
        return { result, proofs: yield* allProofs };
      }),
    );
    expect(result.restore.scannedMints).toEqual([mintUrl, targetMintUrl]);
    expect(result.restore.unavailableMints).toEqual([]);
    expect(result.reclaim.unresolvedProofs).toEqual([]);
    expect(result.reclaim.reclaimedAmount).toBeGreaterThan(0);
    expect(availableTotalOf(proofs)).toBe(result.reclaim.reclaimedAmount);
    expect(
      new Set(
        proofs
          .filter((proof) => proof.state === "available")
          .map((proof) => proof.mint),
      ),
    ).toEqual(new Set([mintUrl, targetMintUrl]));
  });
});
