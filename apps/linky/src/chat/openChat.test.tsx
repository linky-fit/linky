import { encodeNpub } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { SEEN_RECEIPT_RETRY_DELAYS_MS } from "@linky-fit/linky-core/lib/seenReceiptSender";
import { kvSentSeenReceipts } from "@linky-fit/linky-core/lib/sentSeenReceipts";
import { memoryKv } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { createId, makeConversationsRepository } from "@linky-fit/linksync";
import { Effect } from "effect";
import { act, useEffect, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { setTestRouteFocused } from "../../test/route";
import { useObserveOpenChat, useOpenChatReadSync } from "./openChat";

const receipts = vi.hoisted((): number[] => []);
const recipientFirst = vi.hoisted((): Array<boolean | undefined> => []);
const nextSend = vi.hoisted(
  (): {
    /** The next send connects to a relay once this resolves. */
    connecting: Promise<void> | null;
    /** The next send waits for this after publishing, before it settles. */
    held: Promise<void> | null;
    /** The next send's copy to the peer is rejected. */
    fails: boolean;
  } => ({ connecting: null, held: null, fails: false }),
);

/** One object, as the real hook keeps one per registry. */
const commands = vi.hoisted(() => ({
  sendLatestSeenReceipt: async (
    draftNow: () => { seenUpToSec: number; recipientFirst?: boolean } | null,
  ) => {
    const { Exit } = await import("effect");
    const { connecting, held, fails } = nextSend;
    Object.assign(nextSend, { connecting: null, held: null, fails: false });
    await connecting;
    const draft = draftNow();
    if (draft === null) return Exit.succeed(null);
    receipts.push(draft.seenUpToSec);
    recipientFirst.push(draft.recipientFirst);
    await held;
    return fails ? Exit.fail("rejected") : Exit.succeed("published");
  },
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => commands,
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

  const sentReceipts = kvSentSeenReceipts(memoryKv().kv, makeIdentity().pubkey);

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
      sentReceipts,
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
  Object.assign(nextSend, { connecting: null, held: null, fails: false });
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

  it("reports the position as it stands once a relay is connected, held by an older message that arrived while the send waited", async () => {
    let connect = () => {};
    nextSend.connecting = new Promise((resolve) => {
      connect = resolve;
    });
    const chat = await mount([incoming(300)]);
    await chat.onScreen("m-300");
    await chat.arrive([incoming(300), incoming(150)]);

    await act(async () => connect());
    await settle();
    expect(receipts).toEqual([]);

    await chat.onScreen("m-150");
    expect(receipts).toEqual([300]);
  });

  it(
    "sends again from the rows seen since, a while after a send fails, while the chat stays open",
    { timeout: 10_000 },
    async () => {
      let release = () => {};
      nextSend.held = new Promise((resolve) => {
        release = resolve;
      });
      nextSend.fails = true;
      const chat = await mount([incoming(100), incoming(200)]);
      await chat.onScreen("m-100");
      await chat.onScreen("m-200");
      await act(async () => release());
      await settle();
      expect(receipts).toEqual([100]);

      await vi.waitFor(() => expect(receipts).toEqual([100, 200]), {
        timeout: SEEN_RECEIPT_RETRY_DELAYS_MS[0] + 1_000,
      });
    },
  );

  it("reads nothing before a row is on screen", async () => {
    const chat = await mount([incoming(100)]);

    expect(await chat.readCursor()).toBeNull();
    expect(receipts).toEqual([]);
  });
});
