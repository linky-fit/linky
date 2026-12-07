import type { LightningInvoicePayment } from "@linky-fit/linky-core/state/wallet/walletCommands";
import {
  Amount,
  MeltReceipt,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  PaymentPending,
  QuoteId,
} from "@linky-fit/linkshu";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type {
  PayInvoiceOutcome,
  PayLightningAddressOutcome,
  PaymentsCommands,
  QuoteLightningInvoiceOutcome,
} from "@linky-fit/linky-core/state/wallet/payments";
import {
  useLightningPayments as useCoreLightningPayments,
  type UseLightningPaymentsParams,
} from "@linky-fit/linky-core/react/wallet/useLightningPayments";

const { commandsRef, navigateTo } = vi.hoisted(() => {
  const commandsRef: { current: PaymentsCommands | null } = { current: null };
  return { commandsRef, navigateTo: vi.fn() };
});

/** The payments returning to the wallet through `navigateTo`. */
const useLightningPayments = (
  params: Omit<UseLightningPaymentsParams, "leaveToWallet">,
) =>
  useCoreLightningPayments({
    ...params,
    leaveToWallet: () => navigateTo({ route: "wallet" }),
  });
vi.mock(
  "@linky-fit/linky-core/react/wallet/paymentUi",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@linky-fit/linky-core/react/wallet/paymentUi")
    >()),
    usePaymentsCommands: () => commandsRef.current,
  }),
);

const receipt = new MeltReceipt({
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  paidAmount: Amount.make(40),
  feeReserve: NonNegativeAmount.make(2),
  feePaid: NonNegativeAmount.make(1),
  changeAmount: NonNegativeAmount.make(1),
});

const pending = new PaymentPending({
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  operationId: OperationId.make("op-1"),
  amount: Amount.make(40),
});

const quoted = {
  _tag: "Quoted",
  amount: 40,
  fee: 3,
  mint: MintUrl.make("https://mint.example"),
  quoteId: QuoteId.make("quote-1"),
  maxTotal: Amount.make(43),
} as const;

const preview = {
  invoice: "lnbc-mock",
  amountSat: 40,
  description: null,
  expiresAtSec: null,
};

const commandsAnswering = ({
  invoice = { _tag: "Paid", receipt },
  address = {
    _tag: "Paid",
    receipt,
    lightningAddress: "alice@example.com",
    successAction: null,
  },
  quote = quoted,
}: {
  invoice?: PayInvoiceOutcome;
  address?: PayLightningAddressOutcome;
  quote?: QuoteLightningInvoiceOutcome | Promise<QuoteLightningInvoiceOutcome>;
}) => {
  commandsRef.current = {
    fundsFor: vi.fn(),
    payContact: vi.fn(),
    quoteLightningInvoice: vi.fn(async () => quote),
    payLightningAddress: vi.fn(async (_args, options) => {
      options?.onSending?.();
      return address;
    }),
    payLightningInvoice: vi.fn(async (_invoice, options) => {
      options?.onSending?.();
      return invoice;
    }),
    payPaymentRequest: vi.fn(),
    quotePaymentRequest: vi.fn(),
  };
};

const render = async (routeKind: string = "manualPay") => {
  const ui = {
    dismissPaymentSending: vi.fn(),
    rememberFirstPayment: vi.fn(),
    reportShortfall: vi.fn(),
    setStatus: vi.fn(),
    showPaidOverlay: vi.fn(),
    showPaymentSending: vi.fn(),
  };
  const hook: { current: ReturnType<typeof useLightningPayments> | null } = {
    current: null,
  };
  const Probe = () => {
    const payments = useLightningPayments({
      ...ui,
      formatDisplayedAmountParts: (amount) => ({
        approxPrefix: "",
        amountText: String(amount),
        unitLabel: "sat",
      }),
      routeKind,
      t: (key) => key,
    });
    useEffect(() => {
      hook.current = payments;
    }, [payments]);
    return null;
  };
  const view = await renderIntoDocument(<Probe />);
  const current = () => {
    if (hook.current === null) throw new Error("hook not rendered");
    return hook.current;
  };
  return { ...ui, current, view };
};

afterEach(() => {
  commandsRef.current = null;
  vi.clearAllMocks();
});

describe("useLightningPayments", () => {
  it("pays the confirmed invoice with the quote the dialog showed", async () => {
    commandsAnswering({});
    const ui = await render();
    await act(async () => {
      ui.current().setPendingLightningInvoiceConfirmation(preview);
    });

    await act(() => ui.current().confirmLightningInvoicePayment());

    expect(commandsRef.current?.payLightningInvoice).toHaveBeenCalledWith(
      "lnbc-mock",
      { quote: quoted },
    );
    expect(ui.current().pendingLightningInvoiceConfirmation).toBeNull();
    await ui.view.unmount();
  });

  it("pays an amountless invoice with the entered amount and returns to the wallet from its page", async () => {
    commandsAnswering({});
    const ui = await render("lnInvoicePay");

    expect(
      await act(() => ui.current().payLightningInvoiceWithCashu("lnbc", 25)),
    ).toBe("paid");
    expect(commandsRef.current?.payLightningInvoice).toHaveBeenCalledWith(
      "lnbc",
      { amountSat: 25 },
    );
    expect(ui.showPaymentSending).toHaveBeenCalledWith({
      direction: "out",
      amountSat: 25,
    });
    expect(navigateTo).toHaveBeenCalledWith({ route: "wallet" });
    await ui.view.unmount();
  });

  it("says an invoice payment ending insufficient was not sent", async () => {
    commandsAnswering({ invoice: { _tag: "Insufficient" } });
    const ui = await render();
    expect(
      await act(() => ui.current().payLightningInvoiceWithCashu("lnbc")),
    ).toBe("notSent");
    await ui.view.unmount();
  });

  it.each<[PayInvoiceOutcome, string | null, LightningInvoicePayment]>([
    [{ _tag: "Pending", pending }, "payPending", "unknown"],
    [{ _tag: "Busy" }, null, "notSent"],
  ])("maps %o to its status", async (invoice, status, paid) => {
    commandsAnswering({ invoice });
    const ui = await render("wallet");

    expect(
      await act(() => ui.current().payLightningInvoiceWithCashu("lnbc")),
    ).toBe(paid);
    if (status === null) expect(ui.setStatus).not.toHaveBeenCalled();
    else expect(ui.setStatus).toHaveBeenCalledWith(status);
    expect(ui.dismissPaymentSending).toHaveBeenCalled();
    expect(navigateTo).not.toHaveBeenCalled();
    await ui.view.unmount();
  });

  it("hands a shortfall to the mint move confirmation", async () => {
    const shortfall = {
      _tag: "NeedsMintMove",
      fromMint: MintUrl.make("https://foreign.example"),
      toMint: MintUrl.make("https://mint.example"),
      amountSat: 100,
    } as const;
    commandsAnswering({ invoice: shortfall });
    const ui = await render();

    await act(() => ui.current().payLightningInvoiceWithCashu("lnbc"));

    expect(ui.reportShortfall).toHaveBeenCalledWith(shortfall);
    await ui.view.unmount();
  });
});
