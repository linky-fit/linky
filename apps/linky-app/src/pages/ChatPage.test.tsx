import {
  encodePaymentRequestPayload,
  PaymentRequestId,
} from "@linky-fit/linkshu/payment-request";
import { encode } from "cbor-x";
import {
  derivePubkey,
  encodeNprofile,
  encodeNpub,
  Listing,
  ListingAmount,
  ListingCurrency,
  NostrSecretKey,
  SharedListing,
  type Pubkey,
} from "@linky-fit/linkstr";
import { act, createRef, memo, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
} from "@linky-fit/linky-core/types/appTypes";
import { buildCashuPaymentRequestMessage } from "@linky-fit/linky-core/lib/paymentRequestMessage";
import { renderIntoDocument } from "../testUtils/renderIntoDocument";
import { encodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { ChatComposer, ChatNearbyBanner, ChatPage } from "./ChatPage";

const nearby = vi.hoisted(() => ({
  states: new Map<string, "nearby" | "buy" | "sell">(),
}));

vi.mock("../app/hooks/useBeacon", () => ({
  useNearbyContact: (pubkey: Pubkey | null) =>
    (pubkey && nearby.states.get(pubkey)) ?? null,
}));

vi.mock("../app/hooks/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);
vi.mock("@linky-fit/linky-core/react/shell", async () =>
  (await import("../testUtils/shellHooks")).shellHooksMock(),
);

const rows = vi.hoisted(() => {
  const canDelete = new Map<string, boolean>();
  const payDisabled = new Map<string, boolean>();
  const rendered: string[] = [];
  const requestStatus = new Map<string, string | null>();
  return { canDelete, payDisabled, rendered, requestStatus };
});

vi.mock("../components/ChatMessage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../components/ChatMessage")>()),
  ChatMessage: memo(function ChatMessageProbe({
    canDelete,
    message,
    payPaymentRequestDisabled,
    paymentRequestStatus,
  }: {
    canDelete: boolean;
    message: LocalNostrMessage;
    payPaymentRequestDisabled: boolean;
    paymentRequestStatus: string | null;
  }) {
    rows.canDelete.set(message.id, canDelete);
    rows.payDisabled.set(message.id, payPaymentRequestDisabled);
    rows.requestStatus.set(message.id, paymentRequestStatus);
    rows.rendered.push(message.id);
    return null;
  }),
}));

type Props = ComponentProps<typeof ChatComposer>;

const setup = async (overrides: Partial<Props> = {}) => {
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  let props: Props = {
    attachedListing: null,
    mentionListings: [],
    onAttachListing: vi.fn(),
    onRemoveListing: vi.fn(),
    canPayThisContact: false,
    canRequestThisContact: false,
    canStartPay: false,
    addChatAttachments: vi.fn(),
    cashuIsBusy: false,
    chatAttachments: [],
    chatDraft: "First message",
    chatSendIsBusy: false,
    composeInputRef: createRef<HTMLDivElement>(),
    editContext: null,
    getCashuTokenMessageInfo: () => null,
    getMintIconUrl: () => ({
      failed: false,
      host: null,
      origin: null,
      url: null,
    }),
    getNpubMessageContactInfo: () => null,
    hasUnknownPubkeyHex: true,
    isFeedbackContact: false,
    mentionContacts: [],
    npub: null,
    onCancelEdit: vi.fn(),
    onCancelReply: vi.fn(),
    openContactPay: vi.fn(),
    replyContext: null,
    replyPreviewText: "",
    selectedContact: { id: "contact" },
    sendChatImage: vi.fn(async () => true),
    sendChatMessage: vi.fn(async () => {}),
    removeChatAttachment: vi.fn(),
    setChatDraft: vi.fn(),
    t: (key) => key,
    ...overrides,
  };
  const rendered = await renderIntoDocument(<ChatComposer {...props} />);
  const editor =
    rendered.container.querySelector<HTMLDivElement>("[role=textbox]");
  if (!editor) throw new Error("Missing editor");
  return {
    ...rendered,
    editor,
    props,
    update: async (next: Partial<Props>) => {
      props = { ...props, ...next };
      await rendered.rerender(<ChatComposer {...props} />);
    },
    type: async (text: string) => {
      await act(async () => {
        editor.textContent = text;
        editor.dispatchEvent(
          new InputEvent("input", { bubbles: true, inputType: "insertText" }),
        );
      });
    },
    sendButton: () =>
      rendered.container.querySelector<HTMLButtonElement>(
        '[data-guide="chat-send"]',
      ),
  };
};

describe("ChatComposer", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([true, false])(
    "preserves the next draft when the first send clears its draft, busy=%s",
    async (stillBusy) => {
      const composer = await setup();
      await act(async () => composer.sendButton()?.click());
      expect(composer.props.sendChatMessage).toHaveBeenCalledOnce();
      await composer.update({ chatSendIsBusy: true });
      await composer.type("Second message");
      expect(composer.props.setChatDraft).not.toHaveBeenCalled();
      expect(composer.sendButton()?.disabled).toBe(true);

      await composer.update({ chatDraft: "", chatSendIsBusy: stillBusy });
      expect(composer.editor.textContent).toBe("Second message");
      await composer.update({ chatSendIsBusy: false });
      expect(composer.editor.textContent).toBe("Second message");
      expect(composer.sendButton()?.disabled).toBe(false);
      await act(async () => composer.sendButton()?.click());
      expect(composer.props.setChatDraft).toHaveBeenCalledWith(
        "Second message",
      );
      await composer.update({ chatDraft: "Second message" });
      expect(composer.props.sendChatMessage).toHaveBeenCalledTimes(2);
      await composer.unmount();
    },
  );

  it("moves the payment actions behind the + while there is a draft", async () => {
    const composer = await setup({
      canPayThisContact: true,
      canRequestThisContact: true,
      canStartPay: true,
      chatDraft: "",
    });
    const query = (selector: string) =>
      composer.container.querySelector<HTMLButtonElement>(selector);
    const menuButton = () => query('button[aria-label="chatMoreActions"]');
    const menuItem = (label: string) =>
      [
        ...composer.container.querySelectorAll<HTMLButtonElement>(
          '[role=group][aria-label="chatMoreActions"] button',
        ),
      ].find((button) => button.textContent === label);
    expect(query('[data-guide="chat-pay"]')).not.toBeNull();
    expect(query('[data-guide="chat-request"]')).not.toBeNull();
    expect(menuButton()).toBeNull();

    await composer.type("Hello");
    expect(query('[data-guide="chat-pay"]')).toBeNull();
    expect(query('[data-guide="chat-request"]')).toBeNull();
    expect(menuItem("pay")).toBeUndefined();

    await act(async () => menuButton()?.click());
    expect(menuButton()?.getAttribute("aria-expanded")).toBe("true");
    // The menu is drawn above the input but must follow the + in tab order.
    expect(
      menuButton()?.compareDocumentPosition(menuItem("pay") ?? document.body),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    await act(async () => menuItem("pay")?.click());
    expect(composer.props.openContactPay).toHaveBeenCalledWith("contact", true);
    expect(menuButton()?.getAttribute("aria-expanded")).toBe("false");

    await act(async () => menuButton()?.click());
    await composer.type("");
    expect(menuButton()).toBeNull();
    expect(query('[data-guide="chat-pay"]')).not.toBeNull();
    await composer.type("Again");
    expect(menuButton()?.getAttribute("aria-expanded")).toBe("false");
    await composer.unmount();
  });

  it("clears the sent draft if it has not changed", async () => {
    const composer = await setup({ chatSendIsBusy: true });
    await composer.update({ chatDraft: "" });
    expect(composer.editor.textContent).toBe("");
    expect(composer.sendButton()).toBeNull();
    await composer.unmount();
  });

  it("applies an external draft and clears a cancelled edit", async () => {
    const composer = await setup();
    await composer.type("Unsent text");
    await composer.update({
      chatDraft: "Original message",
      editContext: {
        messageId: "message",
        originalContent: "Original message",
        rumorId: "rumor",
      },
    });
    expect(composer.editor.textContent).toBe("Original message");
    await composer.type("Edited text");
    await composer.update({ chatDraft: "", editContext: null });
    expect(composer.editor.textContent).toBe("");
    await composer.unmount();
  });

  const shared = new SharedListing({
    author: derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(3))),
    listing: new Listing({
      id: "eggs",
      side: "offer",
      title: "Garden eggs",
      amount: ListingAmount.make("90"),
      currency: ListingCurrency.make("CZK"),
      unit: "per 10",
    }),
  });

  it("sends an attached listing without text and lets the user remove it", async () => {
    const composer = await setup({ attachedListing: shared, chatDraft: "" });
    expect(composer.container.textContent).toContain("Garden eggs");
    await act(async () => composer.sendButton()?.click());
    expect(composer.props.sendChatMessage).toHaveBeenCalledOnce();

    const remove = composer.container.querySelector<HTMLButtonElement>(
      '[aria-label="chatListingRemove"]',
    );
    await act(async () => remove?.click());
    expect(composer.props.onRemoveListing).toHaveBeenCalledOnce();
    await composer.unmount();
  });

  it("offers matching listings after the contacts and attaches the pick in place of the @query", async () => {
    const composer = await setup({
      chatDraft: "",
      mentionContacts: [
        { groupName: null, name: "Garry", npub: "npub1garry", statusNames: [] },
      ],
      mentionListings: [
        { authorName: "Alice Novak", shared },
        {
          authorName: null,
          shared: new SharedListing({
            ...shared,
            listing: new Listing({ ...shared.listing, title: "Bike" }),
          }),
        },
      ],
    });
    await composer.type("Hi @gar");
    const rows = Array.from(
      composer.container.querySelectorAll<HTMLElement>("[role=list] button"),
    );
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Garry"),
      expect.stringContaining("Garden eggs"),
    ]);
    expect(rows[1]?.textContent).toContain("Alice");
    expect(rows[1]?.textContent).not.toContain("Novak");

    await act(async () => rows[1]?.click());
    expect(composer.props.onAttachListing).toHaveBeenCalledExactlyOnceWith(
      shared,
    );
    expect(composer.editor.textContent).toBe("Hi ");
    await composer.unmount();
  });

  it("offers emojis for a :query and puts the pick in its place", async () => {
    const composer = await setup({ chatDraft: "" });
    await composer.type("Super :10");
    const suggestions = () =>
      Array.from(
        composer.container.querySelectorAll<HTMLElement>(
          '[aria-label="chatEmojiSuggestions"] [aria-label]',
        ),
      );
    await vi.waitFor(() => expect(suggestions()[0]?.textContent).toBe("💯"));

    await act(async () => suggestions()[0]?.click());
    expect(composer.editor.textContent).toBe("Super 💯 ");
    expect(suggestions()).toEqual([]);
    await composer.unmount();
  });
});

describe("ChatNearbyBanner", () => {
  const peer = derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(3)));
  const npub = encodeNpub(peer);

  afterEach(() => nearby.states.clear());

  it.each([
    ["nearby", "nearby"],
    ["buy", "nearbyBuys"],
    ["sell", "nearbySells"],
  ] as const)("shows a %s peer as %s", async (state, label) => {
    nearby.states.set(peer, state);
    const { container, unmount } = await renderIntoDocument(
      <ChatNearbyBanner npub={npub} t={(key) => key} />,
    );
    expect(container.querySelector('[role="status"]')?.textContent).toBe(label);
    await unmount();
  });

  it("shows nothing while the peer is not nearby", async () => {
    const { container, unmount } = await renderIntoDocument(
      <ChatNearbyBanner npub={npub} t={(key) => key} />,
    );
    expect(container.querySelector('[role="status"]')).toBeNull();
    await unmount();
  });
});

describe("ChatPage message rows", () => {
  type PageProps = ComponentProps<typeof ChatPage>;

  const message = (id: string, createdAtSec: number): LocalNostrMessage => ({
    contactId: "contact",
    content: `text ${id}`,
    createdAtSec,
    direction: "in",
    id,
    pubkey: "peer",
    rumorId: `rumor-${id}`,
    wrapId: `wrap-${id}`,
  });

  const chatMessageElByIdRef = { current: new Map<string, HTMLDivElement>() };
  const chatMessagesRef = createRef<HTMLDivElement>();

  const pageProps = (
    chatMessages: LocalNostrMessage[],
    reactionsByMessageId: ReadonlyMap<string, LocalNostrReaction[]>,
    cashuIsBusy: boolean,
  ): PageProps => ({
    attachedListing: null,
    mentionListings: [],
    onAttachListing: vi.fn(),
    onRemoveListing: vi.fn(),
    addChatAttachments: vi.fn(),
    bankPaymentOfferMessages: [],
    cashuBalance: 100,
    cashuBalanceAfterMelt: 100,
    cashuIsBusy,
    chatAttachments: [],
    chatDraft: "",
    chatMessageElByIdRef,
    chatMessages,
    chatMessagesRef,
    chatOwnPubkeyHex: null,
    chatSendIsBusy: false,
    contactsGroupAssignment: null,
    editContext: null,
    feedbackContactNpub: "",
    getCashuTokenMessageInfo: () => null,
    getMintIconUrl: () => ({
      failed: false,
      host: null,
      origin: null,
      url: null,
    }),
    getNpubMessageContactInfo: () => null,
    lang: "en",
    markMintIconFailed: vi.fn(),
    mentionContacts: [],
    onAddNpubContacts: vi.fn(),
    onAddUnknownContact: vi.fn(async () => {}),
    onBlockUnknownContact: vi.fn(async () => {}),
    onCancelEdit: vi.fn(),
    onCancelReply: vi.fn(),
    onCopy: vi.fn(),
    onDeclinePaymentRequest: vi.fn(async () => {}),
    onDelete: vi.fn(),
    onEdit: vi.fn(),
    onOpenNpubContact: vi.fn(),
    onPayPaymentRequest: vi.fn(async () => {}),
    onReact: vi.fn(),
    onReply: vi.fn(),
    onSettleBankPaymentOffer: vi.fn(async () => {}),
    openContactPay: vi.fn(),
    payWithCashuEnabled: false,
    reactionsByMessageId,
    receivedSatByRequestId: new Map(),
    removeChatAttachment: vi.fn(),
    replyContext: null,
    selectedContact: { id: "contact", unknownPubkeyHex: "a".repeat(64) },
    sendChatImage: vi.fn(async () => true),
    sendChatMessage: vi.fn(async () => {}),
    setChatDraft: vi.fn(),
  });

  afterEach(() => {
    rows.canDelete.clear();
    rows.payDisabled.clear();
    rows.requestStatus.clear();
    rows.rendered = [];
    vi.unstubAllGlobals();
  });

  it("re-renders only the rows whose content or neighbours changed", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const first = message("first", 100);
    const second = message("second", 200);
    const reactions = new Map([
      [
        "rumor-first",
        [
          {
            createdAtSec: 150,
            emoji: "👍",
            id: "reaction",
            messageId: "rumor-first",
            reactorPubkey: "peer",
            status: "sent" as const,
            wrapId: "reaction-wrap",
          },
        ],
      ],
    ]);
    const { rerender, unmount } = await renderIntoDocument(
      <ChatPage {...pageProps([first, second], reactions, false)} />,
    );
    expect(rows.rendered).toEqual(["first", "second"]);
    rows.rendered = [];

    // Fresh callbacks, getters, reaction map and wallet state, as every parent render brings.
    await rerender(
      <ChatPage {...pageProps([first, second], new Map(reactions), true)} />,
    );
    expect(rows.rendered).toEqual([]);

    await rerender(
      <ChatPage
        {...pageProps([first, second, message("third", 300)], reactions, true)}
      />,
    );
    expect(rows.rendered).toEqual(["second", "third"]);
    await unmount();
  });

  it("keeps a typed draft with its chat when another chat opens", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const saveDraftOfA = vi.fn();
    const chatA = {
      ...pageProps([], new Map(), false),
      selectedContact: { id: "a", unknownPubkeyHex: "a".repeat(64) },
      setChatDraft: saveDraftOfA,
    };
    const chatB = {
      ...pageProps([], new Map(), false),
      selectedContact: { id: "b", unknownPubkeyHex: "b".repeat(64) },
    };
    const view = await renderIntoDocument(<ChatPage {...chatA} />);
    const editor = () =>
      view.container.querySelector<HTMLDivElement>("[role=textbox]");
    await act(async () => {
      const input = editor();
      if (!input) throw new Error("Missing editor");
      input.textContent = "For A only";
      input.dispatchEvent(
        new InputEvent("input", { bubbles: true, inputType: "insertText" }),
      );
    });

    await view.rerender(<ChatPage {...chatB} />);
    expect(editor()?.textContent).toBe("");
    expect(saveDraftOfA).toHaveBeenCalledWith("For A only");
    expect(chatB.setChatDraft).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("offers Delete only on messages that carry no payment", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const request = {
      ...message("request", 200),
      content: buildCashuPaymentRequestMessage({
        amount: 21,
        mintUrls: [],
        recipientNprofile: encodeNprofile(
          derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1))),
          [],
        ),
        requestId: PaymentRequestId.make("request-1"),
      }),
    };
    const { unmount } = await renderIntoDocument(
      <ChatPage
        {...pageProps([message("plain", 100), request], new Map(), false)}
      />,
    );

    expect(Object.fromEntries(rows.canDelete)).toEqual({
      plain: true,
      request: false,
    });
    await unmount();
  });

  it.each([
    [21, "paid"],
    [20, "requested"],
  ])(
    "with %i sats received for a payload naming its request id marks a 21 sat request %s",
    async (receivedSat, status) => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      const requestId = PaymentRequestId.make("request-1");
      const request = {
        ...message("request", 100),
        direction: "out" as const,
        content: buildCashuPaymentRequestMessage({
          amount: 21,
          mintUrls: [],
          recipientNprofile: encodeNprofile(
            derivePubkey(NostrSecretKey.make(new Uint8Array(32).fill(1))),
            [],
          ),
          requestId,
        }),
      };
      const payment = {
        ...message("payment", 200),
        content: encodePaymentRequestPayload({
          id: requestId,
          mint: "https://mint.example",
          unit: "sat",
          proofs: [
            { id: "009a1f293253e41e", amount: 21, secret: "s", C: "02" },
          ],
        }),
      };
      const { unmount } = await renderIntoDocument(
        <ChatPage
          {...pageProps([request, payment], new Map(), false)}
          receivedSatByRequestId={new Map([[requestId, receivedSat]])}
        />,
      );

      expect(rows.requestStatus.get("request")).toBe(status);
      await unmount();
    },
  );

  it.each([
    [100, false],
    [0, true],
  ])(
    "with %i sats left disables paying an amountless request: %s",
    async (cashuBalanceAfterMelt, disabled) => {
      vi.stubGlobal("matchMedia", () => ({ matches: false }));
      const request = {
        ...message("request", 100),
        content: `creqA${encodeBase64Url(encode({ u: "sat", m: [] }))}`,
      };
      const { unmount } = await renderIntoDocument(
        <ChatPage
          {...pageProps([request], new Map(), false)}
          cashuBalanceAfterMelt={cashuBalanceAfterMelt}
        />,
      );

      expect(rows.payDisabled.get("request")).toBe(disabled);
      await unmount();
    },
  );

  it("re-renders a row showing a token or an npub when its getter changes", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const plain = message("plain", 100);
    const token = { ...message("token", 200), content: "cashuBtoken" };
    const npub = { ...message("npub", 300), content: "hi nostr:npub1abc" };
    const props = pageProps([plain, token, npub], new Map(), false);
    const { rerender, unmount } = await renderIntoDocument(
      <ChatPage {...props} />,
    );
    rows.rendered = [];

    const getCashuTokenMessageInfo = () => null;
    await rerender(
      <ChatPage
        {...props}
        getCashuTokenMessageInfo={getCashuTokenMessageInfo}
      />,
    );
    expect(rows.rendered).toEqual(["token"]);
    rows.rendered = [];

    await rerender(
      <ChatPage
        {...props}
        getCashuTokenMessageInfo={getCashuTokenMessageInfo}
        getNpubMessageContactInfo={() => null}
      />,
    );
    expect(rows.rendered).toEqual(["npub"]);
    await unmount();
  });

  it("offers a jump to the latest message only while scrolled up", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const { container, unmount } = await renderIntoDocument(
      <ChatPage {...pageProps([message("only", 100)], new Map(), false)} />,
    );
    const list = chatMessagesRef.current;
    if (!list) throw new Error("chat list not rendered");
    Object.defineProperty(list, "scrollHeight", { value: 2000 });
    Object.defineProperty(list, "clientHeight", { value: 500 });
    const scrollTo = vi.fn();
    list.scrollTo = scrollTo;
    const button = () =>
      container.querySelector<HTMLElement>(
        'button[aria-label="chatScrollToLatest"]',
      );
    const scrollToTop = async (top: number) => {
      list.scrollTop = top;
      await act(async () => {
        list.dispatchEvent(new Event("scroll"));
      });
    };

    expect(button()).toBeNull();
    await scrollToTop(200);
    await act(async () => button()?.click());
    expect(scrollTo).toHaveBeenCalledWith({ top: 2000, behavior: "smooth" });

    await scrollToTop(1400);
    expect(button()).toBeNull();
    await unmount();
  });

  it("keeps the opening scroll to the latest message when the chat first sizes itself", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
      frames.push(frame),
    );
    const clientHeight = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(500);
    const { unmount } = await renderIntoDocument(
      <ChatPage {...pageProps([message("only", 100)], new Map(), false)} />,
    );
    const list = chatMessagesRef.current;
    if (!list) throw new Error("chat list not rendered");

    list.scrollTop = 1500;
    for (const frame of frames.splice(0)) frame(0);

    expect(list.scrollTop).toBe(1500);
    clientHeight.mockRestore();
    await unmount();
  });
});
