import { Effect } from "effect";
import {
  Amount,
  parseTokenText,
  Receive,
  ReceiveDraft,
  runLinkshu,
  Send,
  SendDraft,
  Tokens,
} from "../../src";
import { allProofs, amountIn, secretsOf } from "../../src/testing/inventory";
import {
  availableTotalOf,
  fundToken,
  inputFee,
  mintUrl,
  randomSeed,
  receiveOnce,
} from "./helpers";

describe("send vertical against the local mint", () => {
  it("sends an amount as a token another wallet can receive, keeping change", async () => {
    const funded = await fundToken(20);

    // Wallet A funds itself and sends 5 in one runtime (in-memory stores).
    const a = await runLinkshu(
      { bip39Seed: randomSeed() },
      Effect.gen(function* () {
        const receive = yield* Receive;
        const send = yield* Send;
        const tokens = yield* Tokens;
        const funding = yield* receive.receive(
          new ReceiveDraft({ text: funded }),
        );
        const receipt = yield* send.send(
          new SendDraft({
            mint: mintUrl,
            amount: Amount.make(5),
            produceAs: "issued",
          }),
        );
        return {
          funding,
          receipt,
          transfers: yield* tokens.transfers,
          proofs: yield* allProofs,
        };
      }),
    );

    expect(a.receipt.mint).toBe(mintUrl);
    expect(a.receipt.unit).toBe("sat");
    expect(a.receipt.amount).toBe(5);
    // Nothing leaks: funding = sent + kept change + swap fee.
    expect(a.funding.amount).toBe(
      5 + a.receipt.changeAmount + a.receipt.feePaid,
    );
    expect(parseTokenText(a.receipt.tokenText)?.amount).toBe(5);

    // The send is a transfer in the drafted status carrying the token; its
    // proofs are handed out under it, the change is available, and the
    // consumed inputs stay on record as spent.
    expect(
      a.transfers.find((transfer) => transfer.id === a.receipt.operationId),
    ).toMatchObject({
      kind: "send",
      status: "issued",
      tokenText: a.receipt.tokenText,
      amount: 5,
    });
    const handedOut = a.proofs.filter(
      (proof) => proof.operationId === a.receipt.operationId,
    );
    expect(handedOut.every((proof) => proof.state === "handedOut")).toBe(true);
    expect(secretsOf(handedOut)).toEqual(secretsOf(a.receipt.proofs));
    expect(amountIn(a.proofs, "handedOut")).toBe(5);
    expect(amountIn(a.proofs, "available")).toBe(a.receipt.changeAmount);
    expect(amountIn(a.proofs, "held")).toBe(0);

    // Wallet B (separate seed and storage) receives the produced token.
    const b = await receiveOnce(randomSeed(), a.receipt.tokenText);
    expect(b.receipt.amount).toBe(5 - inputFee(a.receipt.proofs.length));
    expect(b.proofs.every((proof) => proof.state === "available")).toBe(true);
    expect(availableTotalOf(b.proofs)).toBe(b.receipt.amount);
  });
});
