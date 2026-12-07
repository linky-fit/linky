import { translations } from "@linky-fit/linky-core/i18n/index";
import { buildChatMessageViewModels } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";

const t = (key: keyof typeof translations.en) => translations.en[key];

const BOB = "b".repeat(64);
const AT = 1_790_000_000;

const message = (
  id: string,
  fields: Partial<LocalNostrMessage> = {},
): LocalNostrMessage => ({
  id,
  contactId: "contact-1",
  direction: "in",
  content: `text of ${id}`,
  wrapId: `wrap-${id}`,
  rumorId: id.padEnd(64, "0"),
  pubkey: BOB,
  createdAtSec: AT,
  status: "sent",
  ...fields,
});

const OWN = makeIdentity().pubkey;
const PEER = makeIdentity().pubkey;

/** The chat row of one offer thread, as the offer state builds it. */
const offerRow = (
  status: BankOfferStatus,
  offerer: string,
  fields: { bankPaidAtSec?: number } = {},
) =>
  message(`offer-${status}`, {
    content: createLinkyBankPaymentOfferEvent({
      amountText: "250 CZK",
      amountSat: 4200,
      clientId: "offer-1",
      createdAt: AT,
      currency: "CZK",
      offerId: "offer-1",
      offererPublicKey: offerer,
      recipientPublicKey: offerer === OWN ? PEER : OWN,
      senderPublicKey: offerer,
      status,
      ...fields,
    }).content,
    direction: offerer === OWN ? "out" : "in",
    localOnly: true,
  });

const actions = (): ChatRowActions => ({
  onOpenActions: vi.fn(),
  onReact: vi.fn(),
  onReply: vi.fn(),
  onOpenNpubContact: vi.fn(),
  onAddNpubContacts: vi.fn(),
  onCycleDisplayUnit: undefined,
  onMintIconError: vi.fn(),
  onPayPaymentRequest: vi.fn(),
  onDeclinePaymentRequest: vi.fn(),
  onOpenBankPaymentOffer: vi.fn(),
  onSettleBankPaymentOffer: vi.fn(async () => {}),
  onOpenSharedListing: vi.fn(),
});

const renderRows = async (
  messages: LocalNostrMessage[],
  rowActions: ChatRowActions = actions(),
) => {
  const viewModels = buildChatMessageViewModels({
    bankPaymentOfferMessages: [],
    cashuBalanceAfterMelt: 0,
    cashuIsBusy: false,
    chatMessages: messages,
    chatOwnPubkeyHex: OWN,
    formatDisplayedAmountText: (amount) => `${amount} sat`,
    peerSeenSinceSec: 0,
    peerSeenUpToSec: 0,
    reactionsByMessageId: new Map(),
    receivedSatByRequestId: new Map(),
    t,
  });
  return render(
    <>
      {viewModels.map((viewModel, index) => (
        <ChatMessageRow
          key={viewModel.message.id}
          viewModel={viewModel}
          firstUnread={index === 1}
          shown
          locale="en-US"
          t={t}
          formatChatDayLabel={() => "Today"}
          formatDisplayedAmountText={(amount) => `${amount} sat`}
          getCashuTokenMessageInfo={() => null}
          getMintIconUrl={() => ({
            failed: false,
            host: "mint.test",
            origin: null,
            url: null,
          })}
          getNpubMessageContactInfo={() => null}
          contactsGroupAssignment={null}
          canOpenBankPaymentOfferDetails
          settleBankPaymentOfferDisabled={false}
          payPaymentRequestBusy={false}
          actions={rowActions}
        />
      ))}
    </>,
  );
};

describe("ChatMessageRow", () => {
  it("settles a paid offer of mine once for a double tap", async () => {
    let finish = () => {};
    const rowActions = {
      ...actions(),
      onSettleBankPaymentOffer: vi.fn(
        () => new Promise<void>((resolve) => (finish = resolve)),
      ),
    };
    const container = await renderRows(
      [offerRow("bank_paid", OWN, { bankPaidAtSec: AT })],
      rowActions,
    );
    const settle = byTestId(container, "chat-bank-payment-offer-settle");
    await press(settle);
    await press(settle);
    expect(rowActions.onSettleBankPaymentOffer).toHaveBeenCalledTimes(1);
    await act(async () => finish());
  });

  it("shows a payer whose offer someone else took only that, without its amount", async () => {
    const container = await renderRows([offerRow("accepted_by_other", PEER)]);
    const card = byTestId(container, "chat-bank-payment-offer-card");
    expect(card?.getAttribute("data-status")).toBe("accepted_by_other");
    expect(card?.textContent).not.toContain("4200");
    expect(byTestId(container, "chat-bank-payment-offer-details")).toBeNull();
  });
});
