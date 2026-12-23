import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { BankOfferId, encodeNprofile, Pubkey } from "@linky-fit/linkstr";
import { buildChatMessageViewModels } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { lnAddressPayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { walletBalancesOf } from "@linky-fit/linky-core/testing/walletFakes";
import { getPublicKey } from "nostr-tools";
import type { ComponentProps } from "react";
import { expect, it, vi } from "vitest";
import { act } from "react";
import { byTestId } from "../../test/dom";
import { render } from "../../test/render";
import { ChatMessageRow } from "../chat/ChatMessageRow";
import { BankOfferCard } from "../proxy/BankOfferCard";
import { LnAddressPayScreen } from "./LnAddressPayScreen";
import { CashuTokenEmitScreen } from "./tokens/CashuTokenEmitScreen";

vi.mock(
  "@linky-fit/linky-core/react/wallet/useWalletInventory",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@linky-fit/linky-core/react/wallet/useWalletInventory")
      >();
    const useWalletInventory = () => ({
      ...original.useWalletInventory(),
      balances: walletBalancesOf({
        "https://one.example": 100,
        "https://two.example": 80,
      }),
      loaded: true,
    });
    return {
      ...original,
      useWalletInventory,
      useWalletBalance: () => original.useWalletBalanceOf(useWalletInventory()),
    };
  },
);

const t = (key: string) => key;
const amountText = (amount: number) => `${amount} sat`;
const pubkey = Pubkey.make(getPublicKey(createSecretKey(2)));

/** Two taps before the first one's payment settles. */
const doubleTap = (button: HTMLElement | null) =>
  act(async () => {
    button?.click();
    button?.click();
  });

it("pays a chat request once from an automatically chosen mint", async () => {
  const onPayPaymentRequest = vi.fn(() => new Promise<void>(() => {}));
  const [viewModel] = buildChatMessageViewModels({
    bankPaymentOfferMessages: [],
    cashuBalanceAfterMelt: 100,
    cashuIsBusy: false,
    chatMessages: [
      {
        contactId: "contact-1",
        content: buildCashuPaymentRequestMessage({
          amount: 10,
          mintUrls: [],
          recipientNprofile: encodeNprofile(pubkey, []),
          requestId: PaymentRequestId.make("request-1"),
        }),
        createdAtSec: 1_800_000_000,
        direction: "in",
        id: "request",
        pubkey,
        rumorId: "rumor",
        status: "sent",
        wrapId: "wrap",
      },
    ],
    chatOwnPubkeyHex: null,
    formatDisplayedAmountText: amountText,
    lang: "en",
    peerSeenSinceSec: 0,
    peerSeenUpToSec: 0,
    reactionsByMessageId: new Map(),
    receivedSatByRequestId: new Map(),
    t,
  });
  if (!viewModel) throw new Error("no view model");
  const nothing = () => {};
  const props: ComponentProps<typeof ChatMessageRow> = {
    viewModel,
    firstUnread: false,
    t,
    formatDisplayedAmountText: amountText,
    getCashuTokenMessageInfo: () => null,
    getMintIconUrl: () => ({ url: null, host: "", origin: "", failed: false }),
    getNpubMessageContactInfo: () => null,
    canOpenBankPaymentOfferDetails: true,
    settleBankPaymentOfferDisabled: false,
    payPaymentRequestBusy: false,
    contactsGroupAssignment: null,
    shownIds: { has: () => true, subscribe: () => nothing },
    actions: {
      onOpenActions: nothing,
      onReact: nothing,
      onReply: nothing,
      onShowMessage: nothing,
      onOpenNpubContact: nothing,
      onAddNpubContacts: nothing,
      onCycleDisplayUnit: undefined,
      onMintIconError: nothing,
      onPayPaymentRequest,
      onDeclinePaymentRequest: nothing,
      onOpenBankPaymentOffer: nothing,
      onSettleBankPaymentOffer: async () => {},
      onOpenSharedListing: nothing,
    },
  };
  const screen = await render(<ChatMessageRow {...props} />);
  expect(byTestId(screen, "pay-mint-picker")).toBeNull();
  await doubleTap(byTestId(screen, "chat-payment-request-pay"));
  expect(onPayPaymentRequest).toHaveBeenCalledExactlyOnceWith(
    viewModel.message,
    viewModel.paymentRequestInfo,
  );
});

it("settles a proxy payment once from an automatically chosen mint", async () => {
  const onSettle = vi.fn(() => new Promise<void>(() => {}));
  const screen = await render(
    <BankOfferCard
      info={{
        amountSat: 40,
        amountText: "1 CZK",
        bankPaidAtSec: null,
        currency: "CZK",
        expiresAtSec: null,
        extensionSec: null,
        initiatedAtSec: null,
        offerId: BankOfferId.make("offer-1"),
        offererPublicKey: null,
        spdPayload: null,
        status: "bank_paid",
        statusUpdatedAtSec: null,
        text: "",
      }}
      isOut
      createdAtSec={1_800_000_000}
      peerNotice={null}
      canOpenDetails
      canSettle
      settleDisabled={false}
      formatDisplayedAmountText={amountText}
      t={t}
      onOpenDetails={() => {}}
      onSettle={onSettle}
    />,
  );
  expect(byTestId(screen, "pay-mint-picker")).toBeNull();
  await doubleTap(byTestId(screen, "chat-bank-payment-offer-settle"));
  expect(onSettle).toHaveBeenCalledOnce();
});

it("hides the mint choice when paying and keeps it when issuing a token", async () => {
  const registry = makeTestAppRegistry();
  registry.set(lnAddressPayTargetAtom, "alice@example.com");
  const pay = await render(<LnAddressPayScreen />, registry);
  expect(pay.textContent).toContain("Available: 100 sat");
  expect(byTestId(pay, "pay-mint-picker")).toBeNull();

  const issue = await render(<CashuTokenEmitScreen />, registry);
  expect(byTestId(issue, "pay-mint-picker")).not.toBeNull();
});
