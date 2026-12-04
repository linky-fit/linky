import { Amount, MintUrl, QuoteId } from "@linky-fit/linkshu";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LightningInvoiceQuoteState } from "@linky-fit/linky-core/state/shell/confirmations";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import { LightningInvoiceConfirmModal } from "./LightningInvoiceConfirmModal";

const templates: Partial<Record<I18nKey, string>> = {
  mintMoveEstimateFailed: "fee estimate failed",
  payFeeEstimating: "estimating the fee",
  paymentRequestFees: "fees up to {fee}",
};
const t = (key: I18nKey) => templates[key] ?? key;

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock({
    t: (key) => t(key),
  }),
);

const confirmation = {
  invoice: "lnbc-mock",
  amountSat: 5_000,
  description: "Lunch",
  expiresAtSec: null,
};

const render = async (
  quote: LightningInvoiceQuoteState["outcome"] | null,
  expiresAtSec: number | null = null,
  cashuBalance = 21_000,
) => {
  const rendered = await renderIntoDocument(
    <LightningInvoiceConfirmModal
      cashuBalance={cashuBalance}
      cashuIsBusy={false}
      confirmation={{ ...confirmation, expiresAtSec }}
      onClose={vi.fn()}
      onConfirm={vi.fn(async () => {})}
      quote={quote}
      t={t}
    />,
  );
  const dialogText = () =>
    document.querySelector('[role="dialog"]')?.textContent ?? "";
  const payDisabled = () =>
    Array.from(document.querySelectorAll("button")).find(
      (button) => button.textContent === "paySend",
    )?.disabled;
  return { ...rendered, dialogText, payDisabled };
};

afterEach(() => {
  document.body.innerHTML = "";
});

const quoted = {
  _tag: "Quoted",
  amount: 5_000,
  fee: 52,
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  maxTotal: Amount.make(5_052),
} as const;

describe("LightningInvoiceConfirmModal", () => {
  it("shows the fee as a maximum once the invoice is priced", async () => {
    const view = await render(quoted);
    expect(view.dialogText()).toContain("fees up to 52 sat");
    expect(view.dialogText()).not.toContain("5052");
    await view.unmount();
  });

  it("counts the invoice down only once it expires within five minutes", async () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const later = await render(null, nowSec + 30 * 60);
    expect(later.dialogText()).not.toMatch(/\d+m \d+s/);
    await later.unmount();

    const soon = await render(null, nowSec + 2 * 60);
    expect(soon.dialogText()).toMatch(/1m \d+s/);
    await soon.unmount();
  });

  it("says the fee is being estimated, and when the estimate failed", async () => {
    const pending = await render("pending");
    expect(pending.dialogText()).toContain("estimating the fee");
    await pending.unmount();

    const failed = await render({ _tag: "NetworkError" });
    expect(failed.dialogText()).toContain("fee estimate failed");
    expect(failed.dialogText()).not.toContain("fees up to");
    await failed.unmount();
  });

  it("enables Pay whether or not the fee is known", async () => {
    for (const quote of [
      null,
      "pending",
      { _tag: "NetworkError" },
      { _tag: "Failed", detail: "mint said no" },
      quoted,
    ] as const) {
      const view = await render(quote);
      expect(view.payDisabled()).toBe(false);
      expect(view.dialogText()).not.toContain("payInsufficient");
      await view.unmount();
    }
  });

  it("says why Pay is off when no single mint can pay the invoice", async () => {
    const view = await render({ _tag: "Insufficient" });
    expect(view.payDisabled()).toBe(true);
    expect(view.dialogText()).toContain("payInsufficient");
    await view.unmount();
  });

  it("says why Pay is off when the invoice is above the balance", async () => {
    const view = await render("pending", null, 4_999);
    expect(view.payDisabled()).toBe(true);
    expect(view.dialogText()).toContain("payInsufficient");
    await view.unmount();
  });
});
