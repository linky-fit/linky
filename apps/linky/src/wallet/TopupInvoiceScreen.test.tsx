import {
  Amount,
  Bolt11Invoice,
  MintUrl,
  QuoteId,
  TopupQuote,
} from "@linky-fit/linkshu";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { receiveMethodAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import {
  activeTopupAtom,
  topupAmountAtom,
  topupInvoiceBusyAtom,
  topupInvoiceCashuRequestAtom,
  topupInvoiceErrorAtom,
  topupInvoiceQrPayloadAtom,
} from "@linky-fit/linky-core/state/wallet/topup";
import * as Clipboard from "expo-clipboard";
import { Redirect } from "expo-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";

vi.mock("@linky-fit/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/ui")>()),
  QRCode: ({ value }: { value: string }) => <div data-testid="qr">{value}</div>,
}));

import { TopupInvoiceScreen } from "./TopupInvoiceScreen";
import { topupInvoiceRequestAtom } from "./topupInvoiceRequest";

const INVOICE = "lnbc210n1invoice";

const registryWith = ({
  amount = "21",
  busy = false,
  error = null,
  receiveMethod = "universal",
  cashuRequest = "creqArequest",
}: {
  amount?: string;
  busy?: boolean;
  error?: string | null;
  receiveMethod?: "universal" | "cashu" | "lightning";
  cashuRequest?: string | null;
} = {}) => {
  const registry = makeTestAppRegistry();
  registry.set(topupAmountAtom, amount);
  registry.set(topupInvoiceRequestAtom, amount ? Number(amount) : null);
  registry.set(topupInvoiceBusyAtom, busy);
  registry.set(topupInvoiceErrorAtom, error);
  registry.set(receiveMethodAtom, receiveMethod);
  registry.set(activeTopupAtom, {
    amountSat: 21,
    mint: "https://mint.example",
    note: null,
    quote: new TopupQuote({
      quoteId: QuoteId.make("quote-1"),
      mint: MintUrl.make("https://mint.example"),
      amount: Amount.make(21),
      invoice: Bolt11Invoice.make(INVOICE),
      expiresAt: null,
      locked: false,
    }),
    requestId: PaymentRequestId.make("request-1"),
  });
  registry.set(topupInvoiceCashuRequestAtom, cashuRequest);
  registry.set(
    topupInvoiceQrPayloadAtom,
    `bitcoin:?lightning=${INVOICE}&creq=${cashuRequest}`,
  );
  return registry;
};

const qrValue = (container: HTMLElement) =>
  byTestId(container, "qr")?.textContent ?? null;

describe("TopupInvoiceScreen", () => {
  beforeEach(() => {
    vi.mocked(Clipboard.setStringAsync).mockClear();
    vi.mocked(Redirect).mockClear();
  });

  it("keeps showing a top-up the mint paid before the screen first rendered", async () => {
    const registry = registryWith();
    registry.set(topupAmountAtom, "");
    registry.set(activeTopupAtom, null);
    const container = await render(<TopupInvoiceScreen />, registry);
    expect(Redirect).not.toHaveBeenCalled();
    expect(container.textContent).toContain("21");
  });

  it("stays on the invoice under Strict Mode's remount", async () => {
    const registry = registryWith();
    const container = await render(<TopupInvoiceScreen />, registry, {
      strict: true,
    });
    expect(Redirect).not.toHaveBeenCalled();
    expect(registry.get(topupInvoiceRequestAtom)).toBe(21);
    expect(qrValue(container)).not.toBeNull();
  });

  it("returns to the amount entry when opened without a request, as after a restart", async () => {
    await render(<TopupInvoiceScreen />, registryWith({ amount: "" }));
    expect(vi.mocked(Redirect).mock.calls[0]?.[0]).toEqual({
      href: "/wallet/topup",
    });
  });

  it("shows loading instead of a stale QR while a fresh invoice is asked for", async () => {
    const container = await render(
      <TopupInvoiceScreen />,
      registryWith({ busy: true }),
    );
    expect(qrValue(container)).toBeNull();
    expect(container.textContent).toContain("Fetching invoice…");
  });

  it("shows the universal QR and copies the bare invoice by default", async () => {
    const container = await render(<TopupInvoiceScreen />, registryWith());
    expect(qrValue(container)).toBe(
      `bitcoin:?lightning=${INVOICE}&creq=creqArequest`,
    );
    await press(byTestId(container, "topup-invoice-copy"));
    expect(Clipboard.setStringAsync).toHaveBeenCalledWith(INVOICE);
  });

  it("shows the cashu request, or the invoice, for those receive methods", async () => {
    const cashu = await render(
      <TopupInvoiceScreen />,
      registryWith({ receiveMethod: "cashu" }),
    );
    expect(qrValue(cashu)).toBe("creqArequest");
    const lightning = await render(
      <TopupInvoiceScreen />,
      registryWith({ receiveMethod: "lightning" }),
    );
    expect(qrValue(lightning)).toBe(INVOICE.toUpperCase());
  });

  it("falls back to the universal QR when the cashu request is missing", async () => {
    const container = await render(
      <TopupInvoiceScreen />,
      registryWith({ receiveMethod: "cashu", cashuRequest: null }),
    );
    expect(qrValue(container)).toContain("bitcoin:?lightning=");
  });

  it("says why the invoice could not be made", async () => {
    const registry = registryWith({ error: "Top-up failed: offline" });
    registry.set(activeTopupAtom, null);
    registry.set(topupInvoiceQrPayloadAtom, null);
    const container = await render(<TopupInvoiceScreen />, registry);
    expect(container.textContent).toContain("Top-up failed: offline");
  });
});
