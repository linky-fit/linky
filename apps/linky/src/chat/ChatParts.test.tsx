import { translations } from "@linky-fit/linky-core/i18n/index";
import { buildChatMessageViewModels } from "@linky-fit/linky-core/lib/chatMessageViewModels";
import { buildCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { serializePrivateImageMessage } from "@linky-fit/linky-core/lib/privateImageMessage";
import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { nip19 } from "nostr-tools";
import { createLinkyBankPaymentOfferEvent } from "@linky-fit/linky-core/testing/bankPaymentOfferEvent";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { BankOfferStatus } from "@linky-fit/proxy-payment";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buttonNamed, byTestId, press, typeInto } from "../../test/dom";
import { render } from "../../test/render";
import { ChatComposer, type ChatComposerProps } from "./ChatComposer";
import { ChatMessageRow, type ChatRowActions } from "./ChatMessageRow";
import type { GetContactInfo } from "./MessagePills";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";

const t = (key: keyof typeof translations.en) => translations.en[key];

const decrypt = vi.hoisted(() =>
  vi.fn(async () => "data:image/gif;base64,R0lGODlhAQABAAAAACw="),
);
vi.mock("@linky-fit/linky-core/lib/privateImageMessage", async (original) => ({
  ...(await original<
    typeof import("@linky-fit/linky-core/lib/privateImageMessage")
  >()),
  decryptPrivateImageDataUri: decrypt,
}));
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

const token = (
  fields: Partial<CashuTokenMessageInfo>,
): CashuTokenMessageInfo => ({
  amount: 21,
  isHiddenTestMint: false,
  isValid: true,
  memo: null,
  mintDisplay: "mint.test",
  mintUrl: "https://mint.test",
  received: false,
  sent: null,
  tokenRaw: "cashuBtoken",
  unit: "sat",
  ...fields,
});

const renderRows = async (
  messages: LocalNostrMessage[],
  {
    reactions = new Map<string, LocalNostrReaction[]>(),
    tokenInfo = () => null,
    rowActions = actions(),
    peerSeenUpToSec = 0,
    shown = true,
    contactInfo = () => null,
    groupAssignment = null,
    busy = false,
    balanceAfterMelt = 0,
  }: {
    reactions?: Map<string, LocalNostrReaction[]>;
    tokenInfo?: (text: string) => CashuTokenMessageInfo | null;
    rowActions?: ChatRowActions;
    peerSeenUpToSec?: number;
    shown?: boolean;
    contactInfo?: GetContactInfo;
    groupAssignment?: MessageContactsGroupAssignment | null;
    busy?: boolean;
    balanceAfterMelt?: number;
  } = {},
) => {
  const viewModels = buildChatMessageViewModels({
    bankPaymentOfferMessages: [],
    cashuBalanceAfterMelt: balanceAfterMelt,
    cashuIsBusy: busy,
    chatMessages: messages,
    chatOwnPubkeyHex: OWN,
    formatDisplayedAmountText: (amount) => `${amount} sat`,
    peerSeenSinceSec: peerSeenUpToSec > 0 ? 1 : 0,
    peerSeenUpToSec,
    reactionsByMessageId: reactions,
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
          shown={shown}
          locale="en-US"
          t={t}
          formatChatDayLabel={() => "Today"}
          formatDisplayedAmountText={(amount) => `${amount} sat`}
          getCashuTokenMessageInfo={tokenInfo}
          getMintIconUrl={() => ({
            failed: false,
            host: "mint.test",
            origin: null,
            url: null,
          })}
          getNpubMessageContactInfo={contactInfo}
          canOpenBankPaymentOfferDetails
          settleBankPaymentOfferDisabled={false}
          payPaymentRequestBusy={busy}
          actions={rowActions}
          contactsGroupAssignment={groupAssignment}
        />
      ))}
    </>,
  );
};

describe("ChatMessageRow", () => {
  it("shows an incoming offer with its amount, currency and countdown, and opens its screen", async () => {
    const rowActions = actions();
    const container = await renderRows([offerRow("offered", PEER)], {
      rowActions,
    });
    const card = byTestId(container, "chat-bank-payment-offer-card");
    expect(card?.getAttribute("data-status")).toBe("offered");
    expect(card?.textContent).toContain("4200 sat");
    expect(
      byTestId(container, "chat-bank-payment-offer-currency")?.textContent,
    ).toBe("CZK");
    // Its phase started at AT, long gone, so the countdown has run out.
    expect(card?.textContent).toContain(t("bankPaymentOfferExpired"));
    expect(buttonNamed(container, t("bankPaymentOfferMarkDone"))).toBeNull();
    await press(byTestId(container, "chat-bank-payment-offer-details"));
    expect(rowActions.onOpenBankPaymentOffer).toHaveBeenCalledWith(
      expect.objectContaining({ id: "offer-offered" }),
      expect.objectContaining({ offerId: "offer-1" }),
    );
  });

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
      { rowActions },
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

  it("shows the day once, the unread divider before the first unread message, and delivery and seen state", async () => {
    const container = await renderRows(
      [
        message("m1", { direction: "out", createdAtSec: AT }),
        message("m2", { createdAtSec: AT + 10 }),
        message("m3", {
          direction: "out",
          status: "pending",
          createdAtSec: AT + 20,
        }),
      ],
      { peerSeenUpToSec: AT + 5 },
    );
    expect(container.textContent?.match(/Today/g)).toHaveLength(1);
    expect(byTestId(container, "chat-unread-divider")?.textContent).toBe(
      t("chatUnreadDivider"),
    );
    const bubbles = container.querySelectorAll("[data-testid=chat-message]");
    expect(bubbles[0]?.getAttribute("data-seen")).toBe("true");
    expect(bubbles[2]?.getAttribute("data-pending")).toBe("true");
    expect(bubbles[2]?.textContent).toContain(t("chatPendingShort"));
  });

  const contactInfo =
    (saved: (npub: string) => boolean = () => false): GetContactInfo =>
    (npub) => ({
      displayName: npub,
      isSaved: saved(npub),
      npub,
      pictureUrl: null,
    });

  it("adds all unique unsaved contacts from an incoming message", async () => {
    const rowActions = actions();
    const container = await renderRows(
      [message("m1", { content: "npub1aaaa npub1cccc npub1aaaa" })],
      { rowActions, contactInfo: contactInfo() },
    );
    await press(buttonNamed(container, t("addAllContacts")));
    expect(rowActions.onAddNpubContacts).toHaveBeenCalledExactlyOnceWith(
      ["npub1aaaa", "npub1cccc"],
      "m1",
    );
  });

  it("does not offer Add all unless two unsaved contacts are incoming", async () => {
    const oneUnsaved = await renderRows(
      [message("m1", { content: "npub1aaaa npub1cccc" })],
      { contactInfo: contactInfo((npub) => npub === "npub1cccc") },
    );
    expect(byTestId(oneUnsaved, "chat-add-all-contacts")).toBeNull();
    const outgoing = await renderRows(
      [message("m2", { content: "npub1aaaa npub1cccc", direction: "out" })],
      { contactInfo: contactInfo() },
    );
    expect(byTestId(outgoing, "chat-add-all-contacts")).toBeNull();
  });

  it("offers a group picker in place of Add all once the contacts are saved", async () => {
    const onAssign = vi.fn();
    const onDismiss = vi.fn();
    const container = await renderRows(
      [message("m1", { content: "npub1aaaa npub1cccc" })],
      {
        contactInfo: contactInfo(() => true),
        groupAssignment: {
          contactCount: 2,
          groupNames: ["Friends"],
          messageId: "m1",
          onAssign,
          onDismiss,
        },
      },
    );
    expect(byTestId(container, "chat-add-all-contacts")).toBeNull();
    expect(buttonNamed(container, "Friends")).toBeNull();

    await press(buttonNamed(container, t("addToGroupAction")));
    expect(container.textContent).toContain("Add 2 contacts to a group:");
    await press(buttonNamed(container, "Friends"));
    expect(onAssign).toHaveBeenLastCalledWith("Friends");

    await typeInto(
      container.querySelector<HTMLInputElement>(
        `[placeholder="${t("groupPlaceholder")}"]`,
      ),
      "  Family ",
    );
    await press(buttonNamed(container, t("add")));
    expect(onAssign).toHaveBeenLastCalledWith("Family");

    await press(
      container.querySelector<HTMLElement>(`[aria-label="${t("close")}"]`),
    );
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it("tells the payer when an incoming payment request was changed, and not its sender", async () => {
    const request = buildCashuPaymentRequestMessage({
      amount: 21,
      description: null,
      mintUrls: ["https://mint.example"],
      recipientNprofile: nip19.nprofileEncode({
        pubkey:
          "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
      }),
      requestId: PaymentRequestId.make("request-1"),
    });
    const changed = await renderRows([
      message("m1", { content: request, isEdited: true }),
      message("m2", { content: request }),
      message("m3", { content: request, isEdited: true, direction: "out" }),
    ]);
    const cards = [
      ...changed.querySelectorAll('[data-testid="chat-payment-request-card"]'),
    ].map((card) => card.textContent?.includes(t("paymentRequestChanged")));
    expect(cards).toEqual([true, false, false]);
  });

  it("replies to a message swiped right with a finger, and not to a deleted one", async () => {
    const rowActions = actions();
    const container = await renderRows(
      [message("m1"), message("m2", { deletedAtSec: AT + 30 })],
      { rowActions },
    );
    const swipe = (target: Element | null | undefined) =>
      act(async () => {
        [0, 20, 40, 60, 80].forEach((dx, index, steps) => {
          const point = { identifier: 1, pageX: 100 + dx, pageY: 300 };
          const type =
            index === 0
              ? "touchstart"
              : index === steps.length - 1
                ? "touchend"
                : "touchmove";
          const event = new Event(type, { bubbles: true });
          Object.defineProperties(event, {
            timeStamp: { value: performance.now() + index * 10 },
            touches: { value: type === "touchend" ? [] : [point] },
            changedTouches: { value: [point] },
          });
          target?.dispatchEvent(event);
        });
      });
    const texts = [...container.querySelectorAll("*")].filter(
      (element) => element.children.length === 0,
    );
    await swipe(texts.find((element) => element.textContent === "text of m1"));
    expect(rowActions.onReply).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "m1" }),
    );
    await swipe(
      texts.find((element) => element.textContent === t("chatMessageDeleted")),
    );
    expect(rowActions.onReply).toHaveBeenCalledOnce();
  });

  it("shows the wallet paying on a request's Pay button, and a short balance as its tooltip", async () => {
    const request = buildCashuPaymentRequestMessage({
      amount: 21,
      description: null,
      mintUrls: ["https://mint.example"],
      recipientNprofile: nip19.nprofileEncode({
        pubkey:
          "1b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f",
      }),
      requestId: PaymentRequestId.make("request-1"),
    });
    const pay = (container: HTMLElement) =>
      byTestId(container, "chat-payment-request-pay");
    const short = await renderRows([message("m1", { content: request })], {
      balanceAfterMelt: 20,
    });
    expect(pay(short)?.getAttribute("aria-disabled")).toBe("true");
    expect(pay(short)?.getAttribute("title")).toBe(t("payInsufficient"));
    const busy = await renderRows([message("m2", { content: request })], {
      balanceAfterMelt: 100,
      busy: true,
    });
    expect(pay(busy)?.getAttribute("title")).toBeNull();
    expect(pay(busy)?.getAttribute("aria-busy")).toBe("true");
    const ready = await renderRows([message("m3", { content: request })], {
      balanceAfterMelt: 100,
    });
    expect(pay(ready)?.getAttribute("aria-disabled")).toBeNull();
    expect(pay(ready)?.getAttribute("title")).toBeNull();
  });

  it("quotes the replied message, marks an edit and leaves a placeholder for a deletion", async () => {
    const first = message("m1");
    const container = await renderRows([
      first,
      message("m2", {
        direction: "out",
        replyToId: first.rumorId,
        isEdited: true,
      }),
      message("m3", { deletedAtSec: AT + 30 }),
    ]);
    expect(byTestId(container, "chat-reply-quote")?.textContent).toBe(
      "text of m1",
    );
    expect(container.textContent).toContain(t("chatEdited"));
    expect(
      container
        .querySelector("[data-deleted=true]")
        ?.textContent?.includes(t("chatMessageDeleted")),
    ).toBe(true);
  });

  it("shows a link and a token pill with its state inside the text, and a reaction chip that reacts again", async () => {
    const rowActions = actions();
    const reacted = message("m1", {
      content: "see https://linky.fit and cashuBtoken",
    });
    const container = await renderRows([reacted], {
      rowActions,
      tokenInfo: (text) =>
        text === "cashuBtoken"
          ? token({ isValid: false, received: true })
          : null,
      reactions: new Map([
        [
          reacted.rumorId ?? "",
          [
            {
              id: "r1",
              messageId: reacted.rumorId ?? "",
              reactorPubkey: BOB,
              emoji: "👍",
              createdAtSec: AT,
              wrapId: "w",
              status: "sent",
            },
          ],
        ],
      ]),
    });
    expect(container.querySelector("a")?.getAttribute("href")).toBe(
      "https://linky.fit/",
    );
    expect(byTestId(container, "cashu-token-pill")?.textContent).toContain(
      t("cashuAccepted"),
    );
    await press(buttonNamed(container, "👍"));
    expect(rowActions.onReact).toHaveBeenCalledWith(reacted, "👍");
  });

  it("shows a link carrying a token as the token's pill, not as a link", async () => {
    const container = await renderRows(
      [
        message("m1", {
          content: "take https://linky.fit/cashu/#cashuBtoken.",
        }),
      ],
      {
        tokenInfo: (text) =>
          text.includes("cashuBtoken") ? token({ amount: 21 }) : null,
      },
    );

    expect(container.querySelector("a")).toBeNull();
    expect(byTestId(container, "cashu-token-pill")?.textContent).toContain(
      "21 sat",
    );
    expect(container.textContent).not.toContain("linky.fit");
  });

  const attachment = (
    fields: Partial<Parameters<typeof serializePrivateImageMessage>[0]>,
  ) =>
    serializePrivateImageMessage({
      encryptedSha256: "a".repeat(64),
      encryptedSize: 4,
      encryptionAlgorithm: "aes-gcm",
      fileName: "receipt.pdf",
      fileType: "application/pdf",
      key: "k".repeat(43),
      nonce: "n".repeat(16),
      originalSha256: "b".repeat(64),
      storageEncoding: "raw",
      type: "linky.private_image.v1",
      url: "https://blossom.test/file",
      ...fields,
    });

  it("downloads nothing of an attachment before its message was on screen, and names it", async () => {
    const container = await renderRows(
      [message("m1", { content: attachment({}) })],
      { shown: false },
    );
    expect(container.textContent).toContain("receipt.pdf");
    expect(container.textContent).toContain(t("chatPdfDecrypting"));
    expect(decrypt).not.toHaveBeenCalled();
  });

  it("decrypts an image once its message was on screen and offers to open it", async () => {
    const container = await renderRows([
      message("m1", {
        content: attachment({
          fileName: "photo.jpg",
          fileType: "image/jpeg",
          width: 4,
          height: 3,
          url: "https://blossom.test/image",
        }),
      }),
    ]);
    await vi.waitFor(() =>
      expect(
        container.querySelector(`[aria-label="${t("chatImageOpen")}"]`),
      ).not.toBeNull(),
    );
    expect(decrypt).toHaveBeenCalledOnce();
  });

  it("fetches a link's preview through Linky's endpoint only once its message was on screen", async () => {
    const fetchMock = vi.fn(async () =>
      Response.json({
        title: "Linky",
        siteName: "linky.fit",
        url: "https://linky.fit/",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      await renderRows(
        [message("m1", { content: "see https://linky.fit/hidden" })],
        { shown: false },
      );
      expect(fetchMock).not.toHaveBeenCalled();

      const container = await renderRows([
        message("m2", { content: "see https://linky.fit/shown" }),
      ]);
      await vi.waitFor(() => expect(container.textContent).toContain("Linky"));
      expect(fetchMock.mock.calls).toEqual([
        [
          `/api/link-preview?url=${encodeURIComponent("https://linky.fit/shown")}`,
          { headers: { Accept: "application/json" } },
        ],
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const composerProps = (
  fields: Partial<ChatComposerProps> = {},
): ChatComposerProps => ({
  draft: "",
  setDraft: vi.fn(),
  sendBusy: false,
  onSend: vi.fn(async () => {}),
  canSend: false,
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

describe("ChatComposer", () => {
  afterEach(() => vi.restoreAllMocks());

  it("offers pay and request while nothing is typed, and send once there is text", async () => {
    const empty = composerProps();
    const container = await render(<ChatComposer {...empty} />);
    await press(byTestId(container, "chat-pay"));
    expect(empty.payment.pay).toHaveBeenCalled();
    expect(byTestId(container, "chat-send")).toBeNull();

    const typed = composerProps({ draft: "Hi", canSend: true });
    const withText = await render(<ChatComposer {...typed} />);
    expect(byTestId(withText, "chat-pay")).toBeNull();
    await press(byTestId(withText, "chat-send"));
    expect(typed.onSend).toHaveBeenCalledTimes(1);
  });

  it("lets send take presses from the touch area around it", async () => {
    const container = await render(
      <ChatComposer {...composerProps({ draft: "Hi", canSend: true })} />,
    );
    expect(
      byTestId(container, "chat-send")?.querySelector(
        ":scope > div[aria-hidden]",
      ),
    ).not.toBeNull();
  });

  it("shows the reply in progress and cancels it", async () => {
    const props = composerProps({
      replyContext: {
        replyToId: "r".repeat(64),
        rootMessageId: null,
        replyToContent: "the question",
      },
      replyPreviewText: "the question",
    });
    const container = await render(<ChatComposer {...props} />);
    expect(container.textContent).toContain(t("chatReplyingTo"));
    expect(container.textContent).toContain("the question");
    await press(
      container.querySelector<HTMLElement>(`[aria-label="${t("close")}"]`),
    );
    expect(props.onCancelReply).toHaveBeenCalled();
  });

  it("suggests the contacts an @ mention names and inserts the chosen one's npub", async () => {
    const setDraft = vi.fn();
    const npub = `npub1${"q".repeat(58)}`;
    const container = await render(
      <ChatComposer
        {...composerProps({
          draft: "hello @ali",
          setDraft,
          mentionContacts: [
            {
              name: "Alice",
              npub,
              groupName: null,
              groupNames: [],
              statusNames: [],
            },
          ],
        })}
      />,
    );
    const area = container.querySelector("textarea");
    await act(async () => {
      area?.setSelectionRange(10, 10);
      area?.dispatchEvent(new Event("select", { bubbles: true }));
    });
    await press(byTestId(container, "chat-mention-suggestion"));
    expect(setDraft).toHaveBeenCalledWith(`hello ${npub} `);
  });
});
