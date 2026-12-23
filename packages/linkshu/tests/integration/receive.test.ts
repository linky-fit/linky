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
});
