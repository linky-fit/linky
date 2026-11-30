import { encodeNpub, type SeenReceiptDraft } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { createId, makeConversationsRepository } from "@linky-fit/linksync";
import { Effect, Exit } from "effect";
import { act, useEffect, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { useObserveOpenChat, useOpenChatReadSync } from "./openChat";

const receipts = vi.hoisted((): number[] => []);
const recipientFirst = vi.hoisted((): Array<boolean | undefined> => []);
/** The next send waits for this before it succeeds. */
const nextSend = vi.hoisted((): { held: Promise<void> | null } => ({
  held: null,
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    sendSeenReceipt: async (draft: SeenReceiptDraft) => {
      receipts.push(draft.seenUpToSec);
      recipientFirst.push(draft.recipientFirst);
      const { held } = nextSend;
      nextSend.held = null;
      await held;
      return Exit.void;
    },
  }),
}));

const PEER = makeIdentity().pubkey;
const incoming = (
  createdAtSec: number,
  direction: "in" | "out" = "in",
): LocalNostrMessage => ({
  id: `m-${createdAtSec}`,
  direction,
  contactId: "c",
  content: "hi",
  createdAtSec,
  pubkey: PEER,
  rumorId: `r-${createdAtSec}`,
  wrapId: `w-${createdAtSec}`,
});

/** The focused conversation's screen and the messaging engine's read sync, over an in-memory store. */
const mount = async (initial: ReadonlyArray<LocalNostrMessage>) => {
  const { store } = makeTestLinkyStore();
  const conversations = makeConversationsRepository(store);
  const contactId = createId<"Contact">();
  const handles: {
    setMessages: (next: ReadonlyArray<LocalNostrMessage>) => void;
    onScreen: (keys: ReadonlyArray<string>) => void;
  } = { setMessages: () => {}, onScreen: () => {} };

  function App() {
    const [messages, setMessages] = useState(initial);
    const onScreen = useObserveOpenChat(contactId);
    useEffect(() => {
      handles.setMessages = setMessages;
      handles.onScreen = onScreen;
    }, [onScreen]);
    useOpenChatReadSync({
      chatMessages: messages,
      conversations,
      documentVisible: true,
      hydrated: true,
      route: { kind: "chat", id: contactId },
      seenReceiptsEnabledAtSec: 1,
      selectedContact: {
        id: contactId,
        chatLastSeenAtSec: null,
        npub: encodeNpub(PEER),
      },
      sentUpToSecByPubkeyRef: useRef(new Map<string, number>()),
    });
    return null;
  }

  await render(<App />);
  await settle();
  const step = async (change: () => void) => {
    await act(async () => change());
    await settle();
  };
  return {
    arrive: (next: ReadonlyArray<LocalNostrMessage>) =>
      step(() => handles.setMessages(next)),
    onScreen: (...ids: ReadonlyArray<string>) =>
      step(() => handles.onScreen(ids)),
    step,
    readCursor: async () =>
      (await Effect.runPromise(conversations.forContact(contactId)))
        ?.lastSeenAtSec ?? null,
  };
};

const setPageVisible = (visible: boolean) => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: visible ? "visible" : "hidden",
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

beforeEach(() => {
  receipts.length = 0;
  recipientFirst.length = 0;
  nextSend.held = null;
  setPageVisible(true);
});

describe("the focused conversation's read state", () => {
  it("leaves a message that arrives while scrolled back unread and unreported until its row is on screen", async () => {
    const earlier = [incoming(100), incoming(200)];
    const chat = await mount(earlier);
    await chat.onScreen("m-100", "m-200");
    expect(await chat.readCursor()).toBe(200);
    expect(receipts).toEqual([200]);

    const arrived = [...earlier, incoming(300)];
    await chat.arrive(arrived);
    expect(await chat.readCursor()).toBe(200);
    expect(receipts).toEqual([200]);

    await chat.onScreen("m-300");
    expect(await chat.readCursor()).toBe(300);
    expect(receipts).toEqual([200, 300]);
  });

  it("reports neither of two messages that arrive off screen, the later one older", async () => {
    const chat = await mount([incoming(100)]);
    await chat.onScreen("m-100");
    await chat.arrive([incoming(100), incoming(300)]);
    await chat.arrive([incoming(100), incoming(300), incoming(200)]);

    expect(receipts).toEqual([100]);
    expect(await chat.readCursor()).toBe(100);
  });

  it("does not report an older message never on screen after our reply, while the reply still marks it read", async () => {
    const chat = await mount([
      incoming(100),
      incoming(200, "out"),
      incoming(300),
    ]);
    await chat.onScreen("m-300", "m-200");

    expect(receipts).toEqual([]);
    expect(await chat.readCursor()).toBe(300);
  });

  it("reads a long unread conversation as far as the rows it has shown", async () => {
    const messages = Array.from({ length: 200 }, (_, index) =>
      incoming(1_000 + index),
    );
    const chat = await mount(messages);

    await chat.onScreen(...messages.slice(0, 60).map(({ id }) => id));

    expect(await chat.readCursor()).toBe(1_059);
    expect(receipts).toEqual([1_059]);
  });

  it("reports a position reached while a receipt was sending once that send settles, once", async () => {
    let release = () => {};
    nextSend.held = new Promise((resolve) => {
      release = resolve;
    });
    const chat = await mount([incoming(100), incoming(200), incoming(300)]);
    await chat.onScreen("m-100");
    await chat.onScreen("m-200");
    await chat.onScreen("m-300");
    expect(receipts).toEqual([100]);

    await act(async () => release());
    await settle();

    expect(receipts).toEqual([100, 300]);
  });

  it.each([
    ["leaving the chat", (focused: boolean) => setTestRouteFocused(focused)],
    ["the app going to the background", setPageVisible],
  ])(
    "drops the rows seen before %s and starts again from the rows on screen on return",
    async (_, setWatching) => {
      const chat = await mount([incoming(100), incoming(200)]);
      await chat.onScreen("m-200");
      expect(receipts).toEqual([]);

      await chat.step(() => setWatching(false));
      await chat.onScreen("m-100");
      expect(receipts).toEqual([]);

      await chat.step(() => setWatching(true));
      expect(receipts).toEqual([100]);
      await chat.onScreen("m-200");
      expect(receipts).toEqual([100, 200]);
    },
  );

  it("sends its seen receipts recipient first, so their echo proves the peer's copy landed", async () => {
    const chat = await mount([incoming(100)]);
    await chat.onScreen("m-100");

    expect(recipientFirst).toEqual([true]);
  });

  it("reads nothing before a row is on screen", async () => {
    const chat = await mount([incoming(100)]);

    expect(await chat.readCursor()).toBeNull();
    expect(receipts).toEqual([]);
  });
});
