import { encodeNpub, type SeenReceiptDraft } from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr-react/testing";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { createId, makeConversationsRepository } from "@linky-fit/linksync";
import { Effect, Exit } from "effect";
import { act, useEffect, useRef, useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import {
  readUpToSec,
  usePublishOpenChat,
  useOpenChatReadSync,
} from "./openChat";

const receipts = vi.hoisted((): number[] => []);
/** The next send waits for this before it succeeds. */
const nextSend = vi.hoisted((): { held: Promise<void> | null } => ({
  held: null,
}));

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  useLinkstrCommands: () => ({
    sendSeenReceipt: async (draft: SeenReceiptDraft) => {
      receipts.push(draft.seenUpToSec);
      const { held } = nextSend;
      nextSend.held = null;
      await held;
      return Exit.void;
    },
  }),
}));

const PEER = makeIdentity().pubkey;
const incoming = (createdAtSec: number): LocalNostrMessage => ({
  id: `m-${createdAtSec}`,
  contactId: "c",
  content: "hi",
  createdAtSec,
  direction: "in",
  pubkey: PEER,
  rumorId: `r-${createdAtSec}`,
  wrapId: `w-${createdAtSec}`,
});

interface Shown {
  readonly messages: ReadonlyArray<LocalNostrMessage>;
  /** The newest message time among the rows the conversation's screen has on screen. */
  readonly shownUpToSec: number;
}

/** The focused conversation's screen and the messaging engine's read sync, over an in-memory store. */
const mount = async (initial: Shown) => {
  const { store } = makeTestLinkyStore();
  const conversations = makeConversationsRepository(store);
  const contactId = createId<"Contact">();
  const update: { current: (next: Shown) => void } = { current: () => {} };

  function App() {
    const [shown, setShown] = useState(initial);
    useEffect(() => {
      update.current = setShown;
    }, []);
    usePublishOpenChat(contactId, shown.shownUpToSec);
    useOpenChatReadSync({
      chatMessages: [...shown.messages],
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
  return {
    show: async (next: Shown) => {
      await act(async () => update.current(next));
      await settle();
    },
    readCursor: async () =>
      (await Effect.runPromise(conversations.forContact(contactId)))
        ?.lastSeenAtSec ?? null,
  };
};

beforeEach(() => {
  receipts.length = 0;
  nextSend.held = null;
});

describe("the focused conversation's read state", () => {
  it("leaves a message that arrives while scrolled back unread and unreported until its row is on screen", async () => {
    const earlier = [incoming(100), incoming(200)];
    const chat = await mount({ messages: earlier, shownUpToSec: 200 });
    expect(await chat.readCursor()).toBe(200);
    expect(receipts).toEqual([200]);

    const arrived = [...earlier, incoming(300)];
    await chat.show({ messages: arrived, shownUpToSec: 200 });
    expect(await chat.readCursor()).toBe(200);
    expect(receipts).toEqual([200]);

    await chat.show({ messages: arrived, shownUpToSec: 300 });
    expect(await chat.readCursor()).toBe(300);
    expect(receipts).toEqual([200, 300]);
  });

  it("reads a long unread conversation as far as the rows it has shown", async () => {
    const messages = Array.from({ length: 200 }, (_, index) =>
      incoming(1_000 + index),
    );

    const chat = await mount({ messages, shownUpToSec: 1_059 });

    expect(await chat.readCursor()).toBe(1_059);
    expect(receipts).toEqual([1_059]);
  });

  it("reports a position reached while a receipt was sending once that send settles, once", async () => {
    let release = () => {};
    nextSend.held = new Promise((resolve) => {
      release = resolve;
    });
    const messages = [incoming(100), incoming(200), incoming(300)];
    const chat = await mount({ messages, shownUpToSec: 100 });
    await chat.show({ messages, shownUpToSec: 200 });
    await chat.show({ messages, shownUpToSec: 300 });
    expect(receipts).toEqual([100]);

    await act(async () => release());
    await settle();

    expect(receipts).toEqual([100, 300]);
  });

  it("reads nothing before a row is on screen", async () => {
    const chat = await mount({ messages: [incoming(100)], shownUpToSec: 0 });

    expect(await chat.readCursor()).toBeNull();
    expect(receipts).toEqual([]);
  });
});

describe("how far the rows on screen read a conversation", () => {
  const sameSecond = { ...incoming(300), id: "m-300-b" };
  const messages = [incoming(100), incoming(200), incoming(300), sameSecond];

  it("stops short of a second whose other message has not been on screen", () => {
    expect(readUpToSec(messages, new Set(["m-300"]))).toBe(299);
  });

  it("reaches the second once all its messages have been on screen", () => {
    expect(readUpToSec(messages, new Set(["m-300", "m-300-b"]))).toBe(300);
  });

  it("reads the messages before the newest one on screen, shown or not", () => {
    expect(readUpToSec(messages, new Set(["m-200"]))).toBe(200);
  });
});
