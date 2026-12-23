import { MintUrl } from "@linky-fit/linkshu";
import { Pubkey } from "@linky-fit/linkstr";
import { paysOutsideChat } from "@linky-fit/linky-core/lib/chatPaymentRequestAuthorization";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import type { PaymentRequestQuote } from "@linky-fit/linky-core/state/wallet/payments";
import { needsPaymentRequestConfirmation } from "@linky-fit/linky-core/react/wallet/useCashuPaymentRequestConfirmation";

const direct = (amount: number, fee = 0): PaymentRequestQuote => ({
  _tag: "Direct",
  amount,
  fee,
  mint: MintUrl.make("https://mint.example"),
  methodFee: 0,
});

const overLightning = (addsMint: boolean): PaymentRequestQuote => ({
  _tag: "Lightning",
  amount: 100,
  fee: 5,
  sourceMint: MintUrl.make("https://source.example"),
  targetMint: "https://target.example",
  addsMint,
  moveAmount: 101,
});

it("treats a chat request that posts the money to a web address as paying outside the chat", () => {
  const pubkey = Pubkey.make(getPublicKey(createSecretKey(1)));
  const contact = { npub: nip19.npubEncode(pubkey) };
  const request = { transportPubkeyHex: pubkey };
  expect(
    paysOutsideChat({ ...request, preferredTransport: "nostr" }, contact),
  ).toBe(false);
  expect(
    paysOutsideChat({ ...request, preferredTransport: "post" }, contact),
  ).toBe(true);
});

describe("needsPaymentRequestConfirmation", () => {
  const needs = (
    overrides: Partial<Parameters<typeof needsPaymentRequestConfirmation>[0]>,
  ) =>
    needsPaymentRequestConfirmation({
      autoPayLimit: 100,
      approval: "scan",
      quote: direct(100),
      recipientDiffers: false,
      ...overrides,
    });

  it("holds a scan to the limit over the amount plus fees", () => {
    expect(needs({ quote: direct(100) })).toBe(false);
    expect(needs({ quote: direct(99, 2) })).toBe(true);
  });

  it("always asks for an amount, another recipient or a new mint", () => {
    expect(needs({ quote: null, approval: "tap" })).toBe(true);
    expect(needs({ recipientDiffers: true, approval: "tap" })).toBe(true);
    expect(needs({ quote: overLightning(true), approval: "tap" })).toBe(true);
  });

  it("asks after a tap when the request adds its own fee to the amount it showed", () => {
    const quote = { ...direct(21, 100), methodFee: 100 };
    expect(needs({ quote, approval: "tap" })).toBe(true);
    expect(needs({ quote: direct(21, 1), approval: "tap" })).toBe(false);
  });

  it("asks before a scan moves funds between mints the user already has", () => {
    const quote = overLightning(false);
    expect(needs({ quote, autoPayLimit: 1_000 })).toBe(true);
    expect(needs({ quote, approval: "tap" })).toBe(false);
  });
});
