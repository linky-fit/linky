import { decodePaymentRequest, parseBip321Uri } from "@linky-fit/linkshu";
import { encodeNprofile, Pubkey } from "@linky-fit/linkstr";
import { describe, expect, it } from "vitest";
import { createIdFromString } from "@linky-fit/domain";
import {
  buildBitcoinPaymentUri,
  buildCashuRequest,
  type IncomingCashu,
  minimumBitcoinSats,
  paymentNamedBy,
  withMintedPaid,
} from "./bitcoin";
import { CzkAmount, Sats } from "./money";
import { canHideFromHistory, historyEntries } from "./history";
import type { Payment } from "./records";
import { VariableSymbol } from "./variableSymbol";

const mint = "http://localhost:3338";
const nprofile = encodeNprofile(Pubkey.make("a".repeat(64)), [
  "ws://localhost:7777",
]);
const invoice = "lnbc100n1fakeinvoice";

const id = (name: string) => createIdFromString<"Transaction">(name);

const payment = (
  name: string,
  overrides: { readonly mintUrl?: string; readonly bitcoin?: null } = {},
): Payment => ({
  id: id(name),
  amountCzk: CzkAmount.make(100),
  tipCzk: null,
  vs: VariableSymbol.make("1234567890"),
  status: "pending",
  method: null,
  createdAtSec: 1_000,
  paidAtSec: null,
  bitcoin:
    overrides.bitcoin === null
      ? null
      : {
          sats: Sats.make(100),
          czkPerBtc: 2_000_000,
          mintUrl: overrides.mintUrl ?? mint,
          paymentRequest: "creqA",
          quoteId: null,
          invoice: null,
        },
  cashuReceive: null,
  payerPubkey: null,
  hiddenAtSec: null,
});

const token = (
  amount: number,
  overrides: Partial<IncomingCashu> = {},
): IncomingCashu => ({
  mint,
  amount,
  unit: "sat",
  requestId: null,
  memo: null,
  ...overrides,
});

describe("buildCashuRequest", () => {
  it("asks for the sats at the shop mint over Nostr, under the payment id", () => {
    const request = buildCashuRequest({
      sats: Sats.make(2_100),
      mintUrl: mint,
      deviceNprofile: nprofile,
      paymentId: "payment-1",
    });
    expect(decodePaymentRequest(request)).toMatchObject({
      amount: 2_100,
      unit: "sat",
      singleUse: true,
      mints: [mint],
      id: "payment-1",
      transports: [{ type: "nostr", target: nprofile, tags: [["n", "17"]] }],
    });
  });

  it("puts both legs into one BIP-321 URI", () => {
    const creq = buildCashuRequest({
      sats: Sats.make(21),
      mintUrl: mint,
      deviceNprofile: nprofile,
      paymentId: "payment-1",
    });
    const uri = buildBitcoinPaymentUri(invoice, creq);
    expect(uri.startsWith("bitcoin:?")).toBe(true);
    expect(parseBip321Uri(uri)).toMatchObject({ lightning: invoice, creq });
  });
});

describe("paymentNamedBy", () => {
  const payments = [
    payment("p1"),
    payment("other-mint", { mintUrl: "https://cashu.cz" }),
    payment("bank-only", { bitcoin: null }),
  ];

  it("finds the payment a payload names by its request id, whatever its amount, a missing unit meaning sat", () => {
    expect(paymentNamedBy(token(1, { requestId: id("p1") }), payments)).toBe(
      payments[0],
    );
    expect(
      paymentNamedBy(token(100, { unit: null, requestId: id("p1") }), payments),
    ).toBe(payments[0]);
  });

  it("finds none by amount alone, in another unit, from another mint or naming no Bitcoin request", () => {
    expect(paymentNamedBy(token(100), payments)).toBeNull();
    expect(
      paymentNamedBy(
        token(100, { unit: "usd", requestId: id("p1") }),
        payments,
      ),
    ).toBeNull();
    for (const name of ["other-mint", "bank-only", "missing"]) {
      expect(
        paymentNamedBy(token(100, { requestId: id(name) }), payments),
      ).toBeNull();
    }
  });
});

describe("minimumBitcoinSats", () => {
  it("is a floor of 10 sat, scaled for mints charging over a sat per proof", () => {
    expect(minimumBitcoinSats(null)).toBe(10);
    expect(minimumBitcoinSats(100)).toBe(10);
    expect(minimumBitcoinSats(1_000)).toBe(10);
    expect(minimumBitcoinSats(2_500)).toBe(30);
  });
});

describe("withMintedPaid", () => {
  const quoted = (name: string, quoteId: string, mintUrl = mint): Payment => {
    const sale = payment(name, { mintUrl });
    return { ...sale, bitcoin: sale.bitcoin && { ...sale.bitcoin, quoteId } };
  };
  const sale = quoted("sale", "quote-1");
  const minted = new Set([
    { paymentId: sale.id, quoteId: "quote-1", mintUrl: mint },
  ]);

  it("counts a minted sale once but allows hiding it only after it is recorded", () => {
    const shown = withMintedPaid([sale], minted);
    expect(shown[0]).toMatchObject({
      status: "paid",
      method: "lightning",
      awaitingSave: true,
    });
    const entries = historyEntries(shown, []);
    expect(entries.map((entry) => entry.receivedCzk)).toEqual([sale.amountCzk]);
    expect(entries.map(canHideFromHistory)).toEqual([false]);
    const paid = { ...sale, status: "paid", method: "lightning" } as const;
    expect(
      historyEntries(withMintedPaid([paid], minted), []).map(
        canHideFromHistory,
      ),
    ).toEqual([true]);
  });

  it("leaves other sales, replacement quotes and settled rows alone", () => {
    const rows: Payment[] = [
      quoted("other-sale", "quote-1"),
      quoted("sale", "quote-2"),
      quoted("sale", "quote-1", "https://mint.example"),
      { ...sale, status: "paid", method: "bank" },
      { ...sale, status: "cancelled" },
    ];
    expect(withMintedPaid(rows, minted)).toEqual(rows);
  });
});
