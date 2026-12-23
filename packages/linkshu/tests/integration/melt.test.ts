import { Effect } from "effect";
import {
  Amount,
  Melt,
  MeltDraft,
  Receive,
  ReceiveDraft,
  Restore,
  RestoreDraft,
  runLinkshu,
  Send,
  SendDraft,
  Tokens,
} from "../../src";
import { allProofs } from "../../src/testing/inventory";
import {
  availableTotalOf,
  fundToken,
  invoiceFor,
  loadMintWallet,
  mintUrl,
  randomSeed,
  toCashuProofs,
} from "./helpers";

describe("melt vertical against the local mint", () => {
  it("pays a bolt11 invoice with correct fee and change accounting, and restore reproduces the state", async () => {
    const seed = randomSeed();
    const funded = await fundToken(64);
    const invoice = await invoiceFor(21);
    const draft = new MeltDraft({ mint: mintUrl, invoice });

    const paid = await runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        const receive = yield* Receive;
        const melt = yield* Melt;
        const tokens = yield* Tokens;
        const funding = yield* receive.receive(
          new ReceiveDraft({ text: funded }),
        );
        const quoted = yield* melt.quote(draft);
        const receipt = yield* melt.melt(draft);
        return {
          funding,
          quoted,
          receipt,
          proofs: yield* allProofs,
          operations: yield* tokens.operations,
        };
      }),
    );

    expect(paid.quoted.mint).toBe(mintUrl);
    expect(paid.quoted.amount).toBe(21);
    expect(paid.receipt.paidAmount).toBe(21);
    expect(paid.receipt.feeReserve).toBe(paid.quoted.feeReserve);

    // The inputs transitioned: nothing is held any more, the melt is closed
    // as paid, and only available change/remainder plus spent inputs remain.
    expect(paid.proofs.some((proof) => proof.state === "held")).toBe(false);
    expect(
      paid.proofs.every(
        (proof) => proof.state === "available" || proof.state === "spent",
      ),
    ).toBe(true);
    expect(
      paid.operations.find((operation) => operation.kind === "melt"),
    ).toMatchObject({ status: "paid", quoteId: paid.receipt.quoteId });

    // Funds conservation: everything the wallet lost is the invoice, the
    // melt fee, and a small swap fee (input_fee_ppk = 100 on this mint).
    const availableTotal = availableTotalOf(paid.proofs);
    const swapFee =
      paid.funding.amount -
      availableTotal -
      paid.receipt.paidAmount -
      paid.receipt.feePaid;
    expect(swapFee).toBeGreaterThanOrEqual(0);
    expect(swapFee).toBeLessThanOrEqual(2);
    // The melt fee stays within the reserve plus the inputs' own input fee.
    expect(paid.receipt.feePaid).toBeLessThanOrEqual(
      paid.receipt.feeReserve + 2,
    );

    // Restore from seed alone (fresh stores) reproduces the wallet state:
    // deterministic blank-output accounting means the melt change and the
    // swap remainder come back, and the counters land past every used slot,
    // so a follow-up spend does not collide.
    const restored = await runLinkshu(
      { bip39Seed: seed },
      Effect.gen(function* () {
        const report = yield* (yield* Restore).restore(
          new RestoreDraft({ mints: [mintUrl] }),
        );
        const sent = yield* (yield* Send).send(
          new SendDraft({
            mint: mintUrl,
            amount: Amount.make(2),
            produceAs: "issued",
          }),
        );
        return { report, sent };
      }),
    );
    expect(restored.report.restoredAmount).toBe(availableTotal);
    expect(restored.sent.amount).toBe(2);
  });

  it.each([
    ["an unreadable reply", 200, "<html>"],
    [
      "an output collision",
      400,
      '{"code":11003,"detail":"outputs have already been signed before"}',
    ],
  ])(
    "finishes as paid with its change when the mint paid but answered with %s",
    async (_, status, body) => {
      const funded = await fundToken(64);
      const invoice = await invoiceFor(21);
      const realFetch = globalThis.fetch;
      let meltRequests = 0;
      let mintAnswer: unknown;
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockImplementation(async (input, init) => {
          const response = await realFetch(input, init);
          const url = input instanceof Request ? input.url : String(input);
          if (init?.method !== "POST" || !url.endsWith("/v1/melt/bolt11"))
            return response;
          meltRequests += 1;
          if (meltRequests > 1) return response;
          mintAnswer = await response.json();
          return new Response(body, { status });
        });

      const { receipt, proofs } = await runLinkshu(
        { bip39Seed: randomSeed() },
        Effect.gen(function* () {
          yield* (yield* Receive).receive(new ReceiveDraft({ text: funded }));
          const receipt = yield* (yield* Melt).melt(
            new MeltDraft({ mint: mintUrl, invoice }),
          );
          return { receipt, proofs: yield* allProofs };
        }),
      ).finally(() => fetchSpy.mockRestore());

      expect(mintAnswer).toMatchObject({ state: "PAID" });
      expect(meltRequests).toBe(1);
      expect(receipt.paidAmount).toBe(21);
      expect(receipt.changeAmount).toBeGreaterThan(0);
      expect(proofs.some((proof) => proof.state === "held")).toBe(false);
      const wallet = await loadMintWallet();
      const states = await wallet.checkProofsStates(
        toCashuProofs(proofs.filter((proof) => proof.state === "available")),
      );
      expect(states.every(({ state }) => state === "UNSPENT")).toBe(true);
    },
  );
});
