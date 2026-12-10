import { describe, expect, it } from "vitest";
import { buildCashuToken } from "../testing/cashuToken";
import {
  extractCashuTokenFromText,
  isStandaloneCashuTokenMessage,
} from "./tokenText";

describe("extractCashuTokenFromText", () => {
  it("normalizes cashu.me legacy proof bundles into claimable tokens", () => {
    const bundle = JSON.stringify({
      id: "cashu-me-export",
      mint: "https://cashu.cz",
      unit: "sat",
      proofs: [
        [
          {
            amount: 2,
            C: "02dd3b2ff2dc98425b2d9095ab73d71bd03a0a2402c905b8320afc67ab5b08634a",
            id: "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104",
            secret:
              "fa3d7de4eec37277a345e14716e00803abca7740f638c5cda8f3f11cb2452080",
          },
          {
            amount: 3,
            C: "03a76110ee8a28d8cd62184d371161302ade073a7bd12dfe862aec7c36fa4d6731",
            id: "01ba87f253ad005f869fbd4828d14bb912c907c266202d34ff4cab9e761ce39104",
            secret:
              "5bd0339128d0001e17b469e3063dee386b6706289b05e4ed069cdf82e1ff295c",
          },
        ],
      ],
    });

    const token = extractCashuTokenFromText(bundle);

    expect(token).toMatch(/^cashuA/);
    expect(extractCashuTokenFromText(bundle)).toBe(token);
    expect(isStandaloneCashuTokenMessage(bundle)).toBe(true);
  });

  it("does not treat bank payment offers as Cashu tokens", () => {
    const bankOffer = JSON.stringify({
      amountSat: 76,
      amountText: "76 sat",
      offerId: "offer-1",
      offererPublicKey: "pubkey",
      status: "offered",
      statusUpdatedAtSec: 1,
      text: "Nabízím platbu za 76 sat",
      type: "linky.bank_payment_offer",
      version: 1,
    });

    expect(extractCashuTokenFromText(bankOffer)).toBeNull();
  });

  it("extracts a scanned cashu deep link token", () => {
    const token = buildCashuToken();

    expect(extractCashuTokenFromText(`cashu://${token}`)).toBe(token);
    expect(extractCashuTokenFromText(`web+cashu://${token}`)).toBe(token);
  });
});
