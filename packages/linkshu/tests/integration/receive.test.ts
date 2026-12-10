import { parseTokenText } from "../../src";
import {
  availableTotalOf,
  fundProofs,
  inputFee,
  mintUrl,
  randomSeed,
  receiveOnce,
  tokenOf,
} from "./helpers";

describe("receive vertical against the local mint", () => {
  it("accepts a funded token as available proofs, net of the mint's input fee", async () => {
    const funded = await fundProofs(10);
    const token = tokenOf(funded);
    const { receipt, proofs } = await receiveOnce(randomSeed(), token);

    expect(receipt.mint).toBe(mintUrl);
    expect(receipt.unit).toBe("sat");
    expect(receipt.amount).toBe(10 - inputFee(funded.length));

    // Fresh proofs signed at the mint, owned by no operation.
    expect(proofs.length).toBeGreaterThan(0);
    expect(
      proofs.every(
        (proof) =>
          proof.state === "available" &&
          proof.operationId === null &&
          proof.mint === mintUrl,
      ),
    ).toBe(true);
    expect(availableTotalOf(proofs)).toBe(receipt.amount);
    expect(receipt.tokenText).not.toBe(token);
    expect(parseTokenText(receipt.tokenText)?.amount).toBe(receipt.amount);
  });

  it("recovers a deliberately stale counter and still accepts", async () => {
    const seed = randomSeed();
    const first = await fundProofs(8);
    const second = await fundProofs(8);

    const run1 = await receiveOnce(seed, tokenOf(first));
    expect(run1.receipt.amount).toBe(8 - inputFee(first.length));

    // A fresh runtime forgets the counter (in-memory KV): the second receive
    // re-derives outputs the mint already signed and must recover via the
    // restore-window scan.
    const run2 = await receiveOnce(seed, tokenOf(second));
    expect(run2.receipt.amount).toBe(8 - inputFee(second.length));
    expect(run2.proofs.every((proof) => proof.state === "available")).toBe(
      true,
    );
    expect(availableTotalOf(run2.proofs)).toBe(run2.receipt.amount);
    expect(run2.receipt.tokenText).not.toBe(run1.receipt.tokenText);
  });
});
