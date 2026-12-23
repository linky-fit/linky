import { useLightningPayments } from "@linky-fit/linky-core/react/wallet/useLightningPayments";
import type * as PaymentUi from "@linky-fit/linky-core/react/wallet/paymentUi";
import type { PaymentsCommands } from "@linky-fit/linky-core/state/wallet/payments";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import {
  invoiceTimestamp,
  makeLightningInvoice,
} from "@linky-fit/linky-core/testing/lightningInvoice";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";

const payments = vi.hoisted(() => ({
  payLightningInvoice: vi.fn<PaymentsCommands["payLightningInvoice"]>(),
}));
vi.mock(
  "@linky-fit/linky-core/react/wallet/paymentUi",
  async (importOriginal) => ({
    ...(await importOriginal<typeof PaymentUi>()),
    usePaymentsCommands: () => payments,
  }),
);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(invoiceTimestamp * 1000);
  payments.payLightningInvoice.mockReset();
});
afterEach(() => vi.useRealTimers());

const setup = async () => {
  const setStatus = vi.fn();
  const showPaymentSending = vi.fn(() => 1);
  const hookRef: { current: ReturnType<typeof useLightningPayments> | null } = {
    current: null,
  };
  function Probe() {
    const lightning = useLightningPayments({
      dismissPaymentSending: vi.fn(),
      formatDisplayedAmountParts: (amountSat) => ({
        approxPrefix: "",
        amountText: String(amountSat),
        unitLabel: "sat",
      }),
      leaveToWallet: vi.fn(),
      rememberFirstPayment: vi.fn(),
      reportShortfall: vi.fn(),
      routeKind: "wallet",
      setStatus,
      showPaidOverlay: vi.fn(),
      showPaymentSending,
      t: (key) => key,
    });
    useEffect(() => {
      hookRef.current = lightning;
    });
    return null;
  }
  await render(<Probe />, makeTestAppRegistry());
  if (hookRef.current === null) throw new Error("the hook did not mount");
  return { hook: hookRef.current, setStatus, showPaymentSending };
};

it("refuses an expired invoice, as a scan under the auto-pay limit hands it on", async () => {
  const { hook, setStatus, showPaymentSending } = await setup();
  vi.setSystemTime((invoiceTimestamp + 3_600 + 60) * 1000);
  expect(await hook.payLightningInvoiceWithCashu(makeLightningInvoice())).toBe(
    "notSent",
  );
  expect(setStatus).toHaveBeenCalledExactlyOnceWith("lightningInvoiceExpired");
  expect(showPaymentSending).not.toHaveBeenCalled();
  expect(payments.payLightningInvoice).not.toHaveBeenCalled();
});
