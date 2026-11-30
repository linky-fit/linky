import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { act, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import {
  BankOfferId,
  encodeNpub,
  Listing,
  ListingAmount,
  ListingCurrency,
  parseSharedListingMessage,
  SharedListing,
  sharedListingMessageText,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import type { BankPaymentOfferInfo } from "@linky-fit/proxy-payment";
import type { CashuPaymentRequestMessageInfo } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { serializePrivateImageMessage } from "@linky-fit/linky-core/lib/privateImageMessage";
import type { CashuTokenMessageInfo } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import {
  ChatMessage,
  type MessageContactsGroupAssignment,
  type NpubMessageContactInfo,
} from "./ChatMessage";

vi.mock(
  "@linky-fit/linky-core/lib/privateImageMessage",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@linky-fit/linky-core/lib/privateImageMessage")
      >();
    return {
      ...actual,
      decryptPrivateImageMessage: vi.fn(
        async () => new Blob(["img"], { type: "image/jpeg" }),
      ),
    };
  },
);

vi.mock("../devtools/inspector", () => ({
  reportInspectorRows: vi.fn(),
}));

const { cycleDisplayCurrencyMock } = vi.hoisted(() => ({
  cycleDisplayCurrencyMock: vi.fn(),
}));

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock({
    allowedDisplayCurrencies: ["sat", "btc"],
    cycleDisplayCurrency: cycleDisplayCurrencyMock,
  }),
);
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock({
    allowedDisplayCurrencies: ["sat", "btc"],
    cycleDisplayCurrency: cycleDisplayCurrencyMock,
  }),
);

const makeMessage = (
  content: string,
  direction: "in" | "out" = "in",
): LocalNostrMessage => ({
  contactId: "contact-1",
  content,
  createdAtSec: 1_700_000_000,
  direction,
  id: "message-1",
  pubkey: "sender-pubkey",
  rumorId: "rumor-1",
  wrapId: "wrap-1",
  ...(content === "[deleted]" ? { deletedAtSec: 1_700_000_100 } : {}),
});

const contactInfo = (
  npub: string,
  isSaved = false,
): NpubMessageContactInfo => ({
  displayName: npub,
  isSaved,
  npub,
  pictureUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yw=",
});

interface RenderChatMessageOptions {
  bankPaymentOfferInfo?: BankPaymentOfferInfo | null;
  canReplyOrReact?: boolean;
  canSettleBankPaymentOffer?: boolean;
  direction?: "in" | "out";
  getCashuTokenMessageInfo?: (text: string) => CashuTokenMessageInfo | null;
  getNpubMessageContactInfo?: (npub: string) => NpubMessageContactInfo | null;
  onAddNpubContacts?: (npubs: readonly string[], messageId: string) => void;
  contactsGroupAssignment?: MessageContactsGroupAssignment | null;
  onSettleBankPaymentOffer?: (message: LocalNostrMessage) => Promise<void>;
  paymentRequestInfo?: CashuPaymentRequestMessageInfo | null;
  onOpenSharedListing?: ComponentProps<
    typeof ChatMessage
  >["onOpenSharedListing"];
  ownPubkey?: string | null;
}

const buttonWithText = (container: ParentNode, text: string) =>
  Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => button.textContent?.includes(text),
  ) ?? null;

const renderChatMessage = async (
  content: string,
  options: RenderChatMessageOptions = {},
) => {
  const { container } = await renderIntoDocument(
    <ChatMessage
      contactsGroupAssignment={options.contactsGroupAssignment ?? null}
      actionLabels={{
        copy: "copy",
        delete: "delete",
        deleted: "Message deleted",
        edit: "edit",
        edited: "edited",
        emojiGroups: {
          smileysAndPeople: "Smileys & People",
          animalsAndNature: "Animals & Nature",
          foodAndDrink: "Food & Drink",
          activities: "Activities",
          travelAndPlaces: "Travel & Places",
          objects: "Objects",
          symbols: "Symbols",
          flags: "Flags",
        },
        menu: "Message actions",
        emojiSearch: "Search emoji",
        emojiSearchClear: "Clear search",
        emojiSearchEmpty: "No emoji found",
        moreEmojis: "More emojis",
        react: "react",
        reply: "reply",
        save: "save",
        share: "share",
      }}
      bankPaymentOfferInfo={options.bankPaymentOfferInfo ?? null}
      bankPaymentOfferPeerNotice={null}
      canOpenBankPaymentOfferDetails={true}
      canSettleBankPaymentOffer={options.canSettleBankPaymentOffer ?? false}
      canActOnPaymentRequest={false}
      canDelete={false}
      canEdit={false}
      canReplyOrReact={options.canReplyOrReact ?? false}
      chatPendingLabel="pending"
      chatSeenLabel="seen"
      declineInfo={null}
      formatChatDayLabel={() => "day"}
      getCashuTokenMessageInfo={
        options.getCashuTokenMessageInfo ?? (() => null)
      }
      getMintIconUrl={() => ({
        failed: false,
        host: null,
        origin: null,
        url: null,
      })}
      getNpubMessageContactInfo={
        options.getNpubMessageContactInfo ?? ((npub) => contactInfo(npub))
      }
      isSeen={false}
      locale="en"
      message={makeMessage(content, options.direction)}
      nextMessage={null}
      onAddNpubContacts={options.onAddNpubContacts ?? (() => undefined)}
      onCopy={() => undefined}
      onDeclinePaymentRequest={() => undefined}
      onDelete={() => undefined}
      onEdit={() => undefined}
      onMintIconError={() => undefined}
      onOpenBankPaymentOfferDetails={() => undefined}
      onOpenNpubContact={() => undefined}
      onOpenSharedListing={options.onOpenSharedListing ?? (() => undefined)}
      ownPubkey={options.ownPubkey ?? null}
      onPayPaymentRequest={() => undefined}
      onReact={() => undefined}
      onReply={() => undefined}
      onSettleBankPaymentOffer={
        options.onSettleBankPaymentOffer ?? (async () => undefined)
      }
      payPaymentRequestBusy={false}
      payPaymentRequestDisabled={false}
      paymentRequestInfo={options.paymentRequestInfo ?? null}
      paymentRequestStatus={null}
      previousMessage={null}
      reactions={[]}
      replyQuoteText={null}
      settleBankPaymentOfferBusy={false}
      sharedListing={parseSharedListingMessage(content)}
    />,
  );

  return container;
};

describe("ChatMessage contact actions", () => {
  it("adds all unique unsaved contacts from an incoming message", async () => {
    const onAddNpubContacts = vi.fn();
    const container = await renderChatMessage("npub1aaaa npub1cccc npub1aaaa", {
      onAddNpubContacts,
    });
    const button = buttonWithText(container, "addAllContacts");

    expect(button).not.toBeNull();

    await act(async () => {
      button?.click();
    });

    expect(onAddNpubContacts).toHaveBeenCalledOnce();
    expect(onAddNpubContacts).toHaveBeenCalledWith(
      ["npub1aaaa", "npub1cccc"],
      "message-1",
    );
  });

  it("offers a group picker in place of Add all once the contacts are saved", async () => {
    const onAssign = vi.fn();
    const container = await renderChatMessage("npub1aaaa npub1cccc", {
      contactsGroupAssignment: {
        contactCount: 2,
        groupNames: ["Friends"],
        messageId: "message-1",
        onAssign,
        onDismiss: () => undefined,
      },
      getNpubMessageContactInfo: (npub) => contactInfo(npub, true),
    });

    expect(buttonWithText(container, "addAllContacts")).toBeNull();
    expect(buttonWithText(container, "Friends")).toBeNull();

    await act(async () => {
      buttonWithText(container, "addToGroupAction")?.click();
    });

    const pill = buttonWithText(container, "Friends");
    expect(pill).not.toBeNull();

    await act(async () => {
      pill?.click();
    });

    expect(onAssign).toHaveBeenCalledWith("Friends");
  });

  it("does not show Add all unless two unsaved contacts are incoming", async () => {
    const oneUnsaved = await renderChatMessage("npub1aaaa npub1cccc", {
      getNpubMessageContactInfo: (npub) =>
        contactInfo(npub, npub === "npub1cccc"),
    });
    const outgoing = await renderChatMessage("npub1aaaa npub1cccc", {
      direction: "out",
    });

    expect(buttonWithText(oneUnsaved, "addAllContacts")).toBeNull();
    expect(buttonWithText(outgoing, "addAllContacts")).toBeNull();
  });
});

describe("ChatMessage image message actions", () => {
  const imageMessageContent = serializePrivateImageMessage({
    encryptedSha256: "a".repeat(64),
    encryptedSize: 4,
    encryptionAlgorithm: "aes-gcm",
    fileType: "image/jpeg",
    height: 10,
    key: "b".repeat(64),
    nonce: "c".repeat(24),
    originalSha256: "d".repeat(64),
    storageEncoding: "base64",
    type: "linky.private_image.v1",
    url: "https://example.com/blob",
    width: 10,
  });
  const share = vi.fn<(data?: ShareData) => Promise<void>>(
    async () => undefined,
  );

  beforeEach(() => {
    share.mockClear();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:test"),
      writable: true,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
      writable: true,
    });
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: share,
      writable: true,
    });
  });

  // The image button is pressable once its image has loaded.
  const loadedImageButton = async (container: HTMLElement) => {
    await act(async () => {
      container
        .querySelector('[aria-label="chatImageOpen"] img')
        ?.dispatchEvent(new Event("load"));
    });
    return container.querySelector<HTMLButtonElement>(
      '[aria-label="chatImageOpen"]',
    );
  };

  const openMenu = async (container: HTMLElement) => {
    const menuButton = container.querySelector<HTMLButtonElement>(
      '[aria-label="Message actions"]',
    );
    await act(async () => {
      menuButton?.click();
    });
  };

  const menuItemLabels = (): string[] =>
    Array.from(
      document.body.querySelectorAll('[data-testid="message-action"]'),
    ).map((item) => item.textContent ?? "");

  it("offers share and save instead of copy once the image is decrypted", async () => {
    const container = await renderChatMessage(imageMessageContent);
    await openMenu(container);

    expect(menuItemLabels()).toEqual(["share", "save"]);
  });

  it("shares the decrypted image as a file through the system share", async () => {
    const container = await renderChatMessage(imageMessageContent);
    await openMenu(container);

    const shareItem = Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        '[data-testid="message-action"]',
      ),
    ).find((item) => item.textContent === "share");
    await act(async () => {
      shareItem?.click();
    });

    expect(share).toHaveBeenCalledTimes(1);
    const shared = share.mock.calls[0]?.[0];
    const sharedFile = shared?.files?.[0];
    expect(sharedFile?.name).toBe("linky-image.jpg");
    expect(sharedFile?.type).toBe("image/jpeg");
    expect(shared && "url" in shared).toBe(false);
    expect(shared && "text" in shared).toBe(false);
  });

  it("leaves a placeholder without actions where a deleted message was", async () => {
    const container = await renderChatMessage("[deleted]", {
      canReplyOrReact: true,
    });
    const bubble = container.querySelector('[data-testid="chat-message"]');

    expect(bubble?.getAttribute("data-deleted")).toBe("true");
    expect(bubble?.textContent).toContain("Message deleted");
    expect(bubble?.textContent).not.toContain("[deleted]");
    expect(
      container.querySelector('[aria-label="Message actions"]'),
    ).toBeNull();
    await act(async () => {
      bubble?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
      );
    });
    expect(
      document.body.querySelector('[data-testid="message-action"]'),
    ).toBeNull();
  });

  it("keeps copy for plain text messages", async () => {
    const container = await renderChatMessage("hello there");
    await openMenu(container);

    expect(menuItemLabels()).toEqual(["copy"]);
  });

  it("opens the viewer on a plain tap", async () => {
    const container = await renderChatMessage(imageMessageContent, {
      canReplyOrReact: true,
    });
    const imageButton = await loadedImageButton(container);

    await act(async () => {
      imageButton?.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(
      document.body.querySelector('[data-testid="attachment-viewer"]'),
    ).not.toBeNull();
  });

  it("swallows the click synthesized after a long-press", async () => {
    vi.useFakeTimers();
    try {
      const container = await renderChatMessage(imageMessageContent, {
        canReplyOrReact: true,
      });
      const imageButton = await loadedImageButton(container);
      expect(imageButton).not.toBeNull();

      const touchEvent = (type: string): MouseEvent => {
        const event = new MouseEvent(type, { bubbles: true });
        Object.defineProperty(event, "pointerType", { value: "touch" });
        return event;
      };

      await act(async () => {
        imageButton?.dispatchEvent(touchEvent("pointerdown"));
      });
      await act(async () => {
        vi.advanceTimersByTime(500);
      });

      expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();

      await act(async () => {
        imageButton?.dispatchEvent(touchEvent("pointerup"));
        imageButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });

      expect(
        document.body.querySelector('[data-testid="attachment-viewer"]'),
      ).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("ChatMessage cashu token pill", () => {
  const tokenInfo = (): CashuTokenMessageInfo => ({
    amount: 21,
    isHiddenTestMint: false,
    isValid: true,
    memo: null,
    mintDisplay: "mint.example",
    mintUrl: "https://mint.example",
    sent: null,
    received: false,
    tokenRaw: "cashuBtoken",
    unit: "sat",
  });

  it("switches the display unit on a tap, like the wallet balance", async () => {
    const container = await renderChatMessage("cashuBtoken", {
      getCashuTokenMessageInfo: () => tokenInfo(),
    });

    const pill = container.querySelector<HTMLElement>(
      '[data-testid="cashu-token-pill"]',
    );
    expect(pill?.textContent).toContain("21 sat");
    await act(async () => {
      pill?.click();
    });
    expect(cycleDisplayCurrencyMock).toHaveBeenCalledOnce();
  });
});

describe("ChatMessage payment request card", () => {
  const requestInfo = (
    description: string | null,
    amount: number | null = 21,
  ): CashuPaymentRequestMessageInfo => ({
    amount,
    description,
    encodedRequest: "creqA",
    lockTo: null,
    mintUrls: [],
    mintsAdvisory: false,
    outsideMintFee: 0,
    preferredTransport: null,
    requestId: PaymentRequestId.make("request-1"),
    transportNprofile: null,
    transportPostUrl: null,
    transportPubkeyHex: null,
    transportRelays: [],
    unit: "sat",
  });

  it("shows the request's note under the amount", async () => {
    const container = await renderChatMessage("creqA", {
      paymentRequestInfo: requestInfo("lunch"),
    });

    expect(
      container.querySelector('[data-testid="chat-payment-request-card"]')
        ?.textContent,
    ).toContain("lunch");
  });

  it.each([
    [21, "21", "paymentRequestAnyAmount"],
    [null, "paymentRequestAnyAmount", "21"],
  ])(
    "for an amount of %s shows %s and not %s",
    async (amount, shown, hidden) => {
      const container = await renderChatMessage("creqA", {
        paymentRequestInfo: requestInfo(null, amount),
      });
      const card = container.querySelector(
        '[data-testid="chat-payment-request-card"]',
      )?.textContent;

      expect(card).toContain(shown);
      expect(card).not.toContain(hidden);
    },
  );

  it("renders no note line for a request without one", async () => {
    const container = await renderChatMessage("creqA", {
      paymentRequestInfo: requestInfo(null),
    });

    expect(
      container.querySelector('[data-testid="chat-payment-request-card"]')
        ?.textContent,
    ).not.toContain("lunch");
  });
});

describe("ChatMessage bank payment offer actions", () => {
  it("settles a paid offer from the chat card", async () => {
    const onSettleBankPaymentOffer = vi.fn(async () => undefined);
    const bankPaymentOfferInfo: BankPaymentOfferInfo = {
      amountSat: 10,
      amountText: "10 sat",
      bankPaidAtSec: 1_700_000_000,
      currency: null,
      expiresAtSec: 1_700_000_300,
      extensionSec: null,
      initiatedAtSec: 1_699_999_900,
      offerId: BankOfferId.make("offer-1"),
      offererPublicKey: makeIdentity().pubkey,
      spdPayload: null,
      status: "bank_paid",
      statusUpdatedAtSec: 1_700_000_000,
      text: "Bank payment marked paid",
    };
    const container = await renderChatMessage("offer", {
      bankPaymentOfferInfo,
      canSettleBankPaymentOffer: true,
      direction: "out",
      onSettleBankPaymentOffer,
    });
    const detailsButton = buttonWithText(container, "details");
    const settleButton = buttonWithText(container, "bankPaymentOfferMarkDone");

    expect(detailsButton).toBeDefined();
    expect(settleButton).toBeDefined();

    await act(async () => {
      settleButton?.click();
    });

    expect(onSettleBankPaymentOffer).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "message-1" }),
    );
  });

  it.each([
    ["accepted_by_other", null, "bankPaymentOfferStatusAcceptedByOther"],
    ["canceled", null, "bankPaymentOfferStatusCanceled"],
    ["settled", null, "bankPaymentOfferStatusAcceptedByOther"],
  ] as const)(
    "hides the amount of a %s offer this peer did not pay",
    async (status, bankPaidAtSec, statusLabel) => {
      const container = await renderChatMessage("offer", {
        bankPaymentOfferInfo: {
          amountSat: 10,
          amountText: "10 sat",
          bankPaidAtSec,
          currency: null,
          expiresAtSec: null,
          extensionSec: null,
          initiatedAtSec: 1_699_999_900,
          offerId: BankOfferId.make("offer-1"),
          offererPublicKey: makeIdentity().pubkey,
          spdPayload: null,
          status,
          statusUpdatedAtSec: 1_700_000_000,
          text: "offer",
        },
        direction: "out",
      });
      const card = container.querySelector(
        '[data-testid="chat-bank-payment-offer-card"]',
      );
      expect(card?.textContent).toContain(statusLabel);
      expect(card?.textContent).not.toContain("10");
    },
  );

  it("keeps the amount of a settled offer this peer paid", async () => {
    const container = await renderChatMessage("offer", {
      bankPaymentOfferInfo: {
        amountSat: 10,
        amountText: "10 sat",
        bankPaidAtSec: 1_700_000_000,
        currency: null,
        expiresAtSec: null,
        extensionSec: null,
        initiatedAtSec: 1_699_999_900,
        offerId: BankOfferId.make("offer-1"),
        offererPublicKey: makeIdentity().pubkey,
        spdPayload: null,
        status: "settled",
        statusUpdatedAtSec: 1_700_000_100,
        text: "offer",
      },
      direction: "out",
    });
    const card = container.querySelector(
      '[data-testid="chat-bank-payment-offer-card"]',
    );
    expect(card?.textContent).toContain("bankPaymentOfferStatusSettled");
    expect(card?.textContent).toContain("10");
  });

  it("shows the bank transfer's currency next to an incoming offer's amount", async () => {
    const container = await renderChatMessage("offer", {
      bankPaymentOfferInfo: {
        amountSat: 10,
        amountText: "10 sat",
        bankPaidAtSec: null,
        currency: "CZK",
        expiresAtSec: null,
        extensionSec: null,
        initiatedAtSec: 1_699_999_900,
        offerId: BankOfferId.make("offer-1"),
        offererPublicKey: makeIdentity().pubkey,
        spdPayload: null,
        status: "offered",
        statusUpdatedAtSec: 1_700_000_000,
        text: "offer",
      },
      direction: "in",
    });

    expect(
      container.querySelector(
        '[data-testid="chat-bank-payment-offer-currency"]',
      )?.textContent,
    ).toBe("CZK");
  });
});

describe("ChatMessage shared listing", () => {
  const author = makeIdentity().pubkey;
  const listing = new Listing({
    id: "eggs",
    side: "offer",
    title: "Garden eggs",
    amount: ListingAmount.make("90"),
    currency: ListingCurrency.make("CZK"),
    unit: "per 10",
  });
  const shared = new SharedListing({
    author,
    listing: new Listing({
      ...listing,
      description: "Free range.\nPick up in Brno.",
    }),
  });
  const content = sharedListingMessageText(shared, "Still available?");
  const card = (container: HTMLElement) =>
    container.querySelector<HTMLElement>('[data-testid="chat-shared-listing"]');
  const description = (container: HTMLElement) =>
    container.querySelector<HTMLElement>(
      '[data-testid="chat-shared-listing-description"]',
    );

  it("shows the card under the author's first name and the note without the lines for older clients", async () => {
    const container = await renderChatMessage(content, {
      getNpubMessageContactInfo: (npub) => ({
        ...contactInfo(npub, true),
        displayName: "Alice Novak",
      }),
    });

    expect(card(container)?.textContent).toContain("chatListingOf");
    expect(card(container)?.textContent).toContain("Garden eggs");
    expect(card(container)?.textContent).toContain("listingSideOffer");
    expect(description(container)?.textContent).toBe(
      "Free range.\nPick up in Brno.",
    );
    expect(container.textContent).toContain("Still available?");
    expect(container.textContent).not.toContain("linky:listing:v1:");
    expect(container.textContent).not.toContain(encodeNpub(author));
  });

  it("shows no description line for a listing without one", async () => {
    const container = await renderChatMessage(
      sharedListingMessageText(new SharedListing({ author, listing }), ""),
    );

    expect(card(container)).not.toBeNull();
    expect(description(container)).toBeNull();
  });

  it("calls the author's own listing theirs, whoever sent it", async () => {
    const container = await renderChatMessage(content, { ownPubkey: author });

    expect(card(container)?.textContent).toContain("listingYours");
  });

  it("opens the copy the message holds", async () => {
    const onOpenSharedListing = vi.fn();
    const container = await renderChatMessage(content, {
      onOpenSharedListing,
    });

    await act(async () => card(container)?.click());

    expect(onOpenSharedListing).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "message-1" }),
      parseSharedListingMessage(content),
    );
  });
});
