import { getDecodedToken } from "@cashu/cashu-ts";
import { Effect } from "effect";
import {
  Autoswap,
  AutoswapDraft,
  Receive,
  ReceiveDraft,
  runLinkshu,
} from "../../src";
import {
  availableTotalOf,
  durableStorage,
  fundToken,
  loadMintWallet,
  mintUrl,
  pendingOperations,
  randomSeed,
  targetMintUrl,
  toCashuProofs,
  tokenOf,
} from "./helpers";

describe("autoswap between local mints", () => {
  it("moves the source balance into spendable proofs at another mint", async () => {
    expect(targetMintUrl).not.toBe(mintUrl);
    const { proofs, operations, layers } = durableStorage();
    const funded = await fundToken(256);

    const { receipt, funding } = await runLinkshu(
      { bip39Seed: randomSeed(), ...layers },
      Effect.gen(function* () {
        const funding = yield* (yield* Receive).receive(
          new ReceiveDraft({ text: funded }),
        );
        const receipt = yield* (yield* Autoswap).claim(
          new AutoswapDraft({ sourceMint: mintUrl, targetMint: targetMintUrl }),
        );
        return { receipt, funding };
      }),
    );

    expect(receipt.sourceMint).toBe(mintUrl);
    expect(receipt.targetMint).toBe(targetMintUrl);
    expect(receipt.movedAmount).toBeGreaterThan(0);

    const stored = await Effect.runPromise(proofs.all);
    const target = stored.filter((proof) => proof.mint === targetMintUrl);
    expect(target.length).toBeGreaterThan(0);
    expect(target.every((proof) => proof.state === "available")).toBe(true);
    expect(availableTotalOf(target)).toBe(receipt.movedAmount);

    const source = stored.filter((proof) => proof.mint === mintUrl);
    expect(availableTotalOf(source)).toBeLessThan(16);
    // Nothing is held: the melt closed and its inputs are spent on record.
    expect(
      stored.every(
        (proof) => proof.state === "available" || proof.state === "spent",
      ),
    ).toBe(true);

    const available = availableTotalOf(stored);
    expect(available).toBeGreaterThanOrEqual(receipt.movedAmount);
    expect(funding.amount - available).toBeGreaterThanOrEqual(receipt.feePaid);
    expect(funding.amount - available).toBeLessThanOrEqual(16);
    expect(await pendingOperations(operations, "autoswap")).toEqual([]);
    expect(
      (await Effect.runPromise(operations.loadAll)).find(
        (operation) => operation.id === receipt.operationId,
      ),
    ).toMatchObject({
      kind: "autoswap",
      status: "done",
      mint: targetMintUrl,
      sourceMint: mintUrl,
    });

    const sourceWallet = await loadMintWallet();
    const sourceStates = await sourceWallet.checkProofsStates(
      getDecodedToken(funding.tokenText, [sourceWallet.keysetId]).proofs,
    );
    expect(sourceStates.every((proof) => proof.state === "SPENT")).toBe(true);

    const receiver = await loadMintWallet(targetMintUrl);
    expect(receiver.keysetId).not.toBe(sourceWallet.keysetId);
    const targetProofs = toCashuProofs(target);
    const before = await receiver.checkProofsStates(targetProofs);
    expect(before.every((proof) => proof.state === "UNSPENT")).toBe(true);
    const received = await receiver.receive(
      tokenOf(targetProofs, targetMintUrl),
      undefined,
      { type: "random" },
    );
    const receivedAmount = received.reduce(
      (sum, proof) => sum + proof.amount.toNumber(),
      0,
    );
    expect(receivedAmount).toBeGreaterThan(0);
    expect(receivedAmount).toBeLessThanOrEqual(receipt.movedAmount);
    expect(receipt.movedAmount - receivedAmount).toBeLessThanOrEqual(2);
    const after = await receiver.checkProofsStates(targetProofs);
    expect(after.every((proof) => proof.state === "SPENT")).toBe(true);
  });
});
