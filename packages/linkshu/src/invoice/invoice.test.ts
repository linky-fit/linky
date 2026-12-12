import { bech32 } from "@scure/base";
import { describe, expect, it } from "vitest";
import * as I from "./index";

const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const toWords = (n: number, min = 0) => {
  const out: number[] = [];
  let r = n;
  do {
    out.unshift(r % 32);
    r = Math.floor(r / 32);
  } while (r > 0);
  while (out.length < min) out.unshift(0);
  return out;
};
const tag = (ch: string, data: number[]) => [
  CHARSET.indexOf(ch),
  ...toWords(data.length, 2),
  ...data,
];
const validInvoice =
  "lnbc20u1pvjluezhp58yjmdan79s6qqdhdzgynm4zwqd5d7xmw5fk98klysy043l2ahrqspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqfppqw508d6qejxtdg4y5r3zarvary0c5xw7kxqrrsssp5m6kmam774klwlh4dhmhaatd7al02m0h0m6kmam774klwlh4dhmhs9qypqqqcqpf3cwux5979a8j28d4ydwahx00saa68wq3az7v9jdgzkghtxnkf3z5t7q5suyq2dl9tqwsap8j0wptc82cpyvey9gf6zyylzrm60qtcqsq7egtsq";
const decoded = bech32.decodeUnsafe(validInvoice, 5000);
assert(decoded !== undefined);
const withAmount = (a: string) =>
  bech32.encode(`lnbc${a}`, decoded.words, 5000);

describe("invoice preview, payable validation, and amount fallbacks", () => {
  it("reads preview fields and handles large pico-BTC amounts without rounding", () => {
    const inv = bech32.encode(
      "lnbc25u",
      [
        ...toWords(1_700_000_000, 7),
        ...tag("d", bech32.toWords(new TextEncoder().encode("Coffee beans"))),
        ...tag("x", toWords(7200)),
        ...new Array<number>(104).fill(0),
      ],
      5_000,
    );
    expect(I.getLightningInvoicePreview(inv)).toEqual({
      amountSat: 2500,
      description: "Coffee beans",
      expiresAtSec: 1_700_007_200,
      invoice: inv,
    });
    expect(I.parseBolt11AmountMsat("lnbc9999999999999999p1test")).toBeNull();
    expect(I.parseBolt11AmountMsat("lnbc20000000000000010p1test")).toBe(
      2_000_000_000_000_001,
    );
    expect(I.parseBolt11AmountMsat("lnbcrt10n1test")).toBe(1000);
  });
  it("validates payable invoices and rejects invalid/amountless/corrupt ones", () => {
    expect(I.getPayableLightningInvoice(validInvoice)).toMatchObject({
      amountSat: 2000,
      expiresAtSec: 1496318258,
    });
    expect(I.getPayableLightningInvoice(withAmount("10p"))?.amountSat).toBe(1);
    expect(I.getPayableLightningInvoice(withAmount("10010p"))?.amountSat).toBe(
      2,
    );
    for (const bad of [
      "lnbc20u1invalid",
      withAmount(""),
      withAmount("0"),
      withAmount("1p"),
      "lnbc" + "q".repeat(5000),
      validInvoice.slice(0, -1) + "p",
    ]) {
      expect(I.getPayableLightningInvoice(bad)).toBeNull();
    }
  });
  it("builds fee-reserve and shortage fallback ladders", () => {
    expect(I.buildPaymentAmountAttempts(10, 10)).toEqual([10, 9, 8, 7, 5, 2]);
    expect(
      I.getPaymentAmountShortage("Insufficient funds (need 101, have 100)"),
    ).toBe(1);
    expect(
      I.buildPaymentFailureAmountAttempts(
        150,
        "MintOperationError: not enough inputs provided for melt. Provided: 150, needed: 151",
      ),
    ).toEqual([149, 148, 147, 145, 142, 137, 129]);
    expect(I.isRetryablePaymentAmountFailure("Invoice missing")).toBe(false);
  });
});
