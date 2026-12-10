import { Effect } from "effect";
import {
  Amount,
  Receive,
  ReceiveDraft,
  runLinkshu,
  Send,
  SendDraft,
  Tokens,
  Validation,
} from "../../src";
import { allProofs, amountIn } from "../../src/testing/inventory";
import { claimExternally, fundToken, mintUrl, randomSeed } from "./helpers";

describe("validation vertical against the local mint", () => {
  it("closes an issued send once the recipient claims it", async () => {
    const funded = await fundToken(20);

    const { receipt, report, transfers, proofs } = await runLinkshu(
      { bip39Seed: randomSeed() },
      Effect.gen(function* () {
        const receive = yield* Receive;
        const send = yield* Send;
        const tokens = yield* Tokens;
        const validation = yield* Validation;
        yield* receive.receive(new ReceiveDraft({ text: funded }));
        const receipt = yield* send.send(
          new SendDraft({
            mint: mintUrl,
            amount: Amount.make(5),
            produceAs: "issued",
          }),
        );

        // Unclaimed: the send must survive the check untouched.
        const unclaimed = yield* validation.checkIssued;
        expect(unclaimed.claimed).toEqual([]);

        yield* Effect.promise(() => claimExternally(receipt.tokenText));

        const report = yield* validation.checkIssued;
        return {
          receipt,
          report,
          transfers: yield* tokens.transfers,
          proofs: yield* allProofs,
        };
      }),
    );

    expect(report.claimed).toEqual([
      expect.objectContaining({
        operationId: receipt.operationId,
        amount: receipt.amount,
      }),
    ]);
    expect(
      transfers.find((transfer) => transfer.id === receipt.operationId),
    ).toMatchObject({ kind: "send", status: "done" });

    const handedOut = proofs.filter(
      (proof) => proof.operationId === receipt.operationId,
    );
    expect(handedOut.length).toBeGreaterThan(0);
    expect(handedOut.every((proof) => proof.state === "spent")).toBe(true);
    // The change is untouched by an issued-token check.
    expect(amountIn(proofs, "available")).toBe(receipt.changeAmount);
  });
});
