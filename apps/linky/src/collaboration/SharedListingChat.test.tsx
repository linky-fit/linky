import {
  encodeNsec,
  Listing,
  ListingAmount,
  ListingCurrency,
  SharedListing,
  sharedListingMessageText,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { translations } from "@linky-fit/linky-core/i18n/index";
import { buildChatMessageViewModels } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import {
  makeTestAppRegistry,
  signedInSession,
} from "@linky-fit/linky-core/testing/appRegistry";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { ChatComposer, type ChatComposerProps } from "../chat/ChatComposer";
import { ChatMessageRow, type ChatRowActions } from "../chat/ChatMessageRow";

const t = (key: keyof typeof translations.en) => translations.en[key];
const me = makeIdentity();
const PEER = makeIdentity().pubkey;

const eggs = new Listing({
  id: "eggs",
  side: "offer",
  title: "Garden eggs",
  amount: ListingAmount.make("90"),
  currency: ListingCurrency.make("CZK"),
  unit: "per 10",
  description: "Free range.",
});

const signedIn = () =>
  makeTestAppRegistry({
    session: signedInSession({ nsec: encodeNsec(me.secretKey) }),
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

const sharedMessage = (shared: SharedListing, note: string) => ({
  id: "m1",
  contactId: "contact-1",
  direction: "in" as const,
  content: sharedListingMessageText(shared, note),
  wrapId: "w1",
  rumorId: "r".repeat(64),
  pubkey: PEER,
  createdAtSec: 1_790_000_000,
  status: "sent" as const,
});

const renderRow = async (
  message: LocalNostrMessage,
  rowActions: ChatRowActions,
) => {
  const [viewModel] = buildChatMessageViewModels({
    bankPaymentOfferMessages: [],
    cashuBalanceAfterMelt: 0,
    cashuIsBusy: false,
    chatMessages: [message],
    chatOwnPubkeyHex: me.pubkey,
    formatDisplayedAmountText: (amount) => `${amount} sat`,
    peerSeenSinceSec: 0,
    peerSeenUpToSec: 0,
    reactionsByMessageId: new Map(),
    receivedSatByRequestId: new Map(),
    t,
  });
  if (viewModel === undefined) throw new Error("no row");
  return render(
    <ChatMessageRow
      viewModel={viewModel}
      firstUnread={false}
      shown
      locale="en-US"
      t={t}
      formatChatDayLabel={() => "Today"}
      formatDisplayedAmountText={(amount) => `${amount} sat`}
      getCashuTokenMessageInfo={() => null}
      contactsGroupAssignment={null}
      getMintIconUrl={() => ({
        failed: false,
        host: null,
        origin: null,
        url: null,
      })}
      getNpubMessageContactInfo={() => null}
      canOpenBankPaymentOfferDetails
      settleBankPaymentOfferDisabled={false}
      payPaymentRequestBusy={false}
      actions={rowActions}
    />,
    signedIn(),
  );
};

const composerProps = (
  fields: Partial<ChatComposerProps> = {},
): ChatComposerProps => ({
  draft: "",
  setDraft: vi.fn(),
  sendBusy: false,
  onSend: vi.fn(async () => {}),
  canSend: true,
  replyContext: null,
  replyPreviewText: "",
  onCancelReply: vi.fn(),
  editContext: null,
  onCancelEdit: vi.fn(),
  mentionContacts: [],
  ownNpub: null,
  listing: { attached: null, mentionable: [], attach: vi.fn(), clear: vi.fn() },
  payment: {
    canPay: true,
    canRequest: true,
    canStartPay: true,
    busy: false,
    isFeedbackContact: false,
    pay: vi.fn(),
    request: vi.fn(),
  },
  attachments: {
    files: [],
    canAttach: true,
    add: vi.fn(),
    remove: vi.fn(),
    paste: vi.fn(),
  },
  getCashuTokenMessageInfo: () => null,
  getMintIconUrl: () => ({
    failed: false,
    host: null,
    origin: null,
    url: null,
  }),
  getNpubMessageContactInfo: () => null,
  ...fields,
});

describe("a shared listing in a chat", () => {
  it("shows the copy as a card above the note, without the lines for older clients, and opens it", async () => {
    const shared = new SharedListing({ author: PEER, listing: eggs });
    const rowActions = actions();
    const container = await renderRow(
      sharedMessage(shared, "Any left?"),
      rowActions,
    );
    const card = byTestId(container, "chat-shared-listing");
    expect(card?.textContent).toContain("Garden eggs");
    expect(card?.textContent).toContain("per 10");
    expect(
      byTestId(container, "chat-shared-listing-description")?.textContent,
    ).toBe("Free range.");
    expect(container.textContent).toContain("Any left?");
    expect(container.textContent).not.toContain("linky:listing:v1:");
    expect(container.textContent).not.toContain("nostr:npub");
    await press(card);
    expect(rowActions.onOpenSharedListing).toHaveBeenCalledWith(
      expect.objectContaining({ id: "m1" }),
      shared,
    );
  });

  it("calls the user's own listing theirs, whoever sent it", async () => {
    const container = await renderRow(
      sharedMessage(
        new SharedListing({ author: me.pubkey, listing: eggs }),
        "",
      ),
      actions(),
    );
    expect(byTestId(container, "chat-shared-listing")?.textContent).toContain(
      t("listingYours"),
    );
  });
});

describe("the composer with a listing", () => {
  it("shows the attached listing, offers send without text and drops it on dismiss", async () => {
    const props = composerProps({
      listing: {
        attached: new SharedListing({ author: PEER, listing: eggs }),
        mentionable: [],
        attach: vi.fn(),
        clear: vi.fn(),
      },
    });
    const container = await render(<ChatComposer {...props} />);
    expect(byTestId(container, "chat-compose")?.textContent).toContain(
      "Garden eggs",
    );
    await press(byTestId(container, "chat-send"));
    expect(props.onSend).toHaveBeenCalledOnce();
    await press(
      container.querySelector<HTMLElement>(
        `[aria-label="${t("chatListingRemove")}"]`,
      ),
    );
    expect(props.listing.clear).toHaveBeenCalledOnce();
  });

  it("offers matching listings after the contacts and attaches the pick in place of the @query", async () => {
    const setDraft = vi.fn();
    const shared = new SharedListing({ author: PEER, listing: eggs });
    const props = composerProps({
      draft: "hi @egg",
      setDraft,
      listing: {
        attached: null,
        mentionable: [{ authorName: "Alice Smith", shared }],
        attach: vi.fn(),
        clear: vi.fn(),
      },
    });
    const container = await render(<ChatComposer {...props} />);
    const area = container.querySelector("textarea");
    await act(async () => {
      area?.setSelectionRange(7, 7);
      area?.dispatchEvent(new Event("select", { bubbles: true }));
    });
    const suggestion = byTestId(container, "chat-mention-listing");
    expect(suggestion?.textContent).toContain("Garden eggs");
    expect(suggestion?.textContent).toContain("Alice");
    await press(suggestion);
    expect(setDraft).toHaveBeenCalledWith("hi ");
    expect(props.listing.attach).toHaveBeenCalledExactlyOnceWith(shared);
  });
});
