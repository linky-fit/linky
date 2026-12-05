import { BankOfferId, Pubkey, RumorId } from "@linky-fit/linkstr";
import { createIdFromString } from "@linky-fit/linksync";
import {
  Amount,
  CurrencyUnit,
  MintUrl,
  NonNegativeAmount,
  OperationId,
  SendReceipt,
  TokenText,
} from "@linky-fit/linkshu";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { BankPaymentOffer } from "@linky-fit/proxy-payment";
import { act, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type {
  PayContactOutcome,
  PaymentsCommands,
} from "@linky-fit/linky-core/state/wallet/payments";
import {
  useContactPayments as useCoreContactPayments,
  type UseContactPaymentsParams,
} from "@linky-fit/linky-core/react/wallet/useContactPayments";

const { commandsRef, navigateTo } = vi.hoisted(() => {
  const commandsRef: { current: PaymentsCommands | null } = { current: null };
  return { commandsRef, navigateTo: vi.fn() };
});

/** The payments opening a chat or a Lightning address payment through `navigateTo`. */
const useContactPayments = ({
  route,
  ...params
}: Omit<
  UseContactPaymentsParams,
  "openChat" | "openLnAddressPay" | "routeKind"
> & {
  route: { readonly kind: string };
}) =>
  useCoreContactPayments({
    ...params,
    openChat: (id) => navigateTo({ id, route: "chat" }),
    openLnAddressPay: (lnAddress) =>
      navigateTo({ route: "lnAddressPay", lnAddress }),
    routeKind: route.kind,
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

const CONTACT_ID = createIdFromString<"Contact">("contact");
const contact = { id: CONTACT_ID, name: "Alice", npub: "npub1alice" };

const receipt = new SendReceipt({
  operationId: OperationId.make("send-op"),
  tokenText: TokenText.make("cashuBtoken"),
  proofs: [],
  mint: MintUrl.make("https://mint.example"),
  unit: CurrencyUnit.make("sat"),
  amount: Amount.make(600),
  lockTo: null,
  changeAmount: NonNegativeAmount.make(0),
  feePaid: NonNegativeAmount.make(0),
});

const commandsPaying = (outcome: PayContactOutcome) => {
  const payContact = vi.fn<PaymentsCommands["payContact"]>(
    async (_payment, options) => {
      options?.onSending?.();
      return outcome;
    },
  );
  commandsRef.current = {
    fundsFor: vi.fn(async () => ({ _tag: "Covered" }) as const),
    payContact,
    payLightningAddress: vi.fn(),
    payLightningInvoice: vi.fn(),
    payPaymentRequest: vi.fn(),
    quoteLightningInvoice: vi.fn(),
    quotePaymentRequest: vi.fn(),
  };
  return payContact;
};

const render = async (
  settlement: Partial<
    Pick<
      UseContactPaymentsParams,
      | "getBankPaymentOfferForSettlement"
      | "respondToBankPaymentOfferWithGroupState"
      | "settleOnlyEnqueuedTokens"
    >
  > = {},
) => {
  const ui = {
    dismissPaymentSending: vi.fn(),
    pushToast: vi.fn(),
    rememberFirstPayment: vi.fn(),
    reportShortfall: vi.fn(),
    setStatus: vi.fn(),
    showPaidOverlay: vi.fn(),
    showPaymentSending: vi.fn(),
  };
  const hook: { current: ReturnType<typeof useContactPayments> | null } = {
    current: null,
  };
  const Probe = () => {
    const payments = useContactPayments({
      ...ui,
      cashuBalance: 1_000,
      contactPayMethod: "cashu",
      contacts: [contact],
      formatDisplayedAmountParts: (amount) => ({
        approxPrefix: "",
        amountText: String(amount),
        unitLabel: "sat",
      }),
      getBankPaymentOfferForSettlement: () => null,
      isBankPaymentOfferCanceled: () => false,
      payAmount: "600",
      respondToBankPaymentOfferWithGroupState: async () => true,
      route: { kind: "wallet" },
      selectedContact: null,
      setLnAddressPay: () => {},
      t: (key) => key,
      walletOpRunning: false,
      ...settlement,
    });
    useEffect(() => {
      hook.current = payments;
    }, [payments]);
    return null;
  };
  const view = await renderIntoDocument(<Probe />);
  const pay = () =>
    act(() =>
      hook.current?.payContactWithCashuMessage({ amountSat: 600, contact }),
    );
  const settle = (message: LocalNostrMessage) =>
    act(() => hook.current?.settleBankPaymentOffer(message));
  return { ...ui, pay, settle, view };
};

afterEach(() => {
  commandsRef.current = null;
  vi.clearAllMocks();
});

describe("useContactPayments", () => {
  it("shows a sent payment and opens the chat", async () => {
    const payContact = commandsPaying({
      _tag: "Sent",
      receipt,
      contactId: CONTACT_ID,
      queued: false,
      publishErrors: [],
    });
    const ui = await render();

    expect(await ui.pay()).toBe(true);
    expect(payContact).toHaveBeenCalledOnce();
    expect(ui.showPaymentSending).toHaveBeenCalledWith(
      expect.objectContaining({ amountSat: 600, direction: "out" }),
    );
    expect(ui.showPaidOverlay).toHaveBeenCalledWith(
      "paidSentTo",
      expect.objectContaining({ amountSat: 600 }),
    );
    expect(ui.rememberFirstPayment).toHaveBeenCalled();
    expect(navigateTo).toHaveBeenCalledWith({ id: CONTACT_ID, route: "chat" });
    await ui.view.unmount();
  });

  it("toasts publish errors of a queued payment and shows it queued", async () => {
    commandsPaying({
      _tag: "Sent",
      receipt,
      contactId: CONTACT_ID,
      queued: true,
      publishErrors: ["LinkstrNotConfigured"],
    });
    const ui = await render();

    expect(await ui.pay()).toBe(true);
    expect(ui.pushToast).toHaveBeenCalledWith(
      "payFailed: LinkstrNotConfigured",
    );
    expect(ui.showPaidOverlay).toHaveBeenCalledWith(
      "paidQueuedTo",
      expect.anything(),
    );
    await ui.view.unmount();
  });

  it.each<[PayContactOutcome, string]>([
    [{ _tag: "Insufficient" }, "payInsufficient"],
    [
      { _tag: "Failed", detail: "Insufficient funds", insufficient: true },
      "payInsufficient",
    ],
    [
      { _tag: "Failed", detail: "mint down", insufficient: false },
      "payFailed: mint down",
    ],
    [{ _tag: "NetworkError" }, "payNetworkError"],
    [{ _tag: "MissingIdentity" }, "profileMissingNpub"],
    [{ _tag: "MissingContactNpub" }, "chatMissingContactNpub"],
    [{ _tag: "AuthorizationChanged" }, "payApprovalChanged"],
  ])("reports %o as %s", async (outcome, status) => {
    commandsPaying(outcome);
    const ui = await render();

    expect(await ui.pay()).toBe(false);

    expect(ui.setStatus).toHaveBeenCalledWith(status);
    expect(ui.showPaidOverlay).not.toHaveBeenCalled();
    expect(ui.dismissPaymentSending).toHaveBeenCalled();
    await ui.view.unmount();
  });

  it("refuses a payment while the wallet is not ready", async () => {
    const ui = await render();

    expect(await ui.pay()).toBe(false);
    expect(ui.setStatus).toHaveBeenCalledWith(
      "errorPrefix: Cashu storage is not ready",
    );
    await ui.view.unmount();
  });
});

describe("settleBankPaymentOffer", () => {
  const peer = Pubkey.make("ab".repeat(32));
  const offer: BankPaymentOffer = {
    acceptedAtSec: 1,
    amountSat: 600,
    amountText: "250 CZK",
    bankDetailsSentAtSec: 1,
    bankPaidAtSec: 2,
    clientId: null,
    content: "{}",
    createdAtSec: 1,
    currency: null,
    expiresAtSec: null,
    extensionSec: null,
    initiatedAtSec: 1,
    offerId: BankOfferId.make("offer-1"),
    offererPublicKey: peer,
    peer,
    snapshotId: RumorId.make("cd".repeat(32)),
    spdPayload: null,
    status: "bank_paid",
    statusUpdatedAtSec: 2,
    text: "",
  };
  const message: LocalNostrMessage = {
    contactId: CONTACT_ID,
    content: "{}",
    createdAtSec: 2,
    direction: "in",
    id: "offer-message",
    pubkey: peer,
    rumorId: null,
    wrapId: "wrap",
  };
  const settling = (settleOnlyEnqueuedTokens?: boolean) => {
    const respond = vi.fn(async () => true);
    return {
      respond,
      render: () =>
        render({
          getBankPaymentOfferForSettlement: () => offer,
          respondToBankPaymentOfferWithGroupState: respond,
          ...(settleOnlyEnqueuedTokens === undefined
            ? {}
            : { settleOnlyEnqueuedTokens }),
        }),
    };
  };
  const sent = (queued: boolean): PayContactOutcome => ({
    _tag: "Sent",
    receipt,
    contactId: CONTACT_ID,
    queued,
    publishErrors: queued ? ["LinkstrNotConfigured"] : [],
  });

  it.each([undefined, true])(
    "settles a token the outbox took (settleOnlyEnqueuedTokens: %s)",
    async (settleOnlyEnqueuedTokens) => {
      commandsPaying(sent(false));
      const { respond, render } = settling(settleOnlyEnqueuedTokens);
      const ui = await render();

      await ui.settle(message);

      expect(respond).toHaveBeenCalledWith(message, "settled");
      await ui.view.unmount();
    },
  );

  it("settles a token the outbox did not take unless only enqueued tokens settle", async () => {
    commandsPaying(sent(true));
    const { respond, render } = settling();
    const ui = await render();

    await ui.settle(message);

    expect(respond).toHaveBeenCalledWith(message, "settled");
    await ui.view.unmount();
  });

  it("keeps the offer open and tells the user when only enqueued tokens settle and the outbox did not take the token", async () => {
    commandsPaying(sent(true));
    const { respond, render } = settling(true);
    const ui = await render();

    await ui.settle(message);

    expect(respond).not.toHaveBeenCalled();
    expect(ui.setStatus).toHaveBeenCalledWith("bankPaymentOfferSettleNotSent");
    await ui.view.unmount();
  });
});
