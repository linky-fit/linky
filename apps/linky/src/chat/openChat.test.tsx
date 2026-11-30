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
  recipientFirst.length = 0;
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

  it("sends its seen receipts recipient first, so their echo proves the peer's copy landed", async () => {
    await mount({ messages: [incoming(100)], shownUpToSec: 100 });

    expect(recipientFirst).toEqual([true]);
  });

  it("reads nothing before a row is on screen", async () => {
    const chat = await mount({ messages: [incoming(100)], shownUpToSec: 0 });

    expect(await chat.readCursor()).toBeNull();
    expect(receipts).toEqual([]);
  });
});

describe("how far the rows on screen read a conversation", () => {
  const message = (
    id: string,
    createdAtSec: number,
    direction: "in" | "out" = "in",
  ): LocalNostrMessage => ({ ...incoming(createdAtSec), id, direction });
  const sameSecond = message("m-300-b", 300);
  const messages = [incoming(100), incoming(200), incoming(300), sameSecond];

  it("stops short of a second whose other message has not been on screen", () => {
    expect(readUpToSec(messages, new Set(["m-300"]), 200)).toBe(299);
  });

  it("reaches the second once all its messages have been on screen", () => {
    expect(readUpToSec(messages, new Set(["m-300", "m-300-b"]), 200)).toBe(300);
  });

  it("stops short of an earlier message never on screen, whatever newer rows were", () => {
    const offScreen = message("off-screen", 300);
    const sequence = [message("on-screen", 300), offScreen];
    expect(readUpToSec(sequence, new Set(["on-screen"]), 0)).toBe(299);

    const later = [...sequence, message("later", 301)];
    expect(readUpToSec(later, new Set(["on-screen", "later"]), 0)).toBe(299);
  });

  it("counts the messages up to the read cursor as read", () => {
    expect(readUpToSec(messages, new Set(["m-300", "m-300-b"]), 100)).toBe(199);
    expect(readUpToSec(messages, new Set(["m-300", "m-300-b"]), 200)).toBe(300);
  });

  it("counts the messages before our last word as read in a conversation without a cursor", () => {
    const sequence = [
      incoming(100),
      message("ours", 200, "out"),
      incoming(300),
    ];
    expect(readUpToSec(sequence, new Set(["m-300"]), 0)).toBe(300);
  });

  it("reads a conversation shorter than the screen to its newest message", () => {
    const sequence = [
      incoming(100),
      message("ours", 150, "out"),
      incoming(200),
    ];
    expect(
      readUpToSec(sequence, new Set(sequence.map(({ id }) => id)), 0),
    ).toBe(200);
  });

  it("moves past a message that was never on screen once it is deleted", () => {
    const sequence = [incoming(100), incoming(200)];
    expect(readUpToSec(sequence, new Set(["m-200"]), 0)).toBe(99);

    const deleted = [{ ...incoming(100), deletedAtSec: 250 }, incoming(200)];
    expect(readUpToSec(deleted, new Set(["m-200"]), 0)).toBe(200);
  });

  it("is not held by our own messages that were never on screen", () => {
    const sequence = [
      message("ours-1", 100, "out"),
      incoming(200),
      message("ours-2", 300, "out"),
    ];
    expect(readUpToSec(sequence, new Set(["m-200"]), 50)).toBe(300);
  });

  it("never covers a message not yet on screen, and covers every second whose messages all were", () => {
    // A seeded generator, so a failure reproduces.
    let seed = 42;
    const random = (below: number) => {
      seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31;
      return seed % below;
    };
    for (let run = 0; run < 500; run++) {
      const sequence = Array.from({ length: 1 + random(12) }, (_, index) =>
        message(`m${index}`, 1 + random(6), random(3) === 0 ? "out" : "in"),
      );
      const lastSeenAtSec = random(3) === 0 ? random(7) : 0;
      const readAtSec =
        lastSeenAtSec ||
        Math.max(
          0,
          ...sequence.filter((m) => m.direction === "out").map(atSec),
        );
      const newestSec = Math.max(readAtSec, ...sequence.map(atSec));
      const unseenBy = (shown: ReadonlySet<string>, sec: number) =>
        sequence.some(
          (m) =>
            m.direction === "in" &&
            atSec(m) > readAtSec &&
            atSec(m) <= sec &&
            !shown.has(m.id),
        );
      const shown = new Set<string>();
      const order = [...sequence];
      for (let index = order.length - 1; index > 0; index--) {
        const other = random(index + 1);
        [order[index], order[other]] = [order[other]!, order[index]!];
      }
      for (const next of [null, ...order]) {
        if (next !== null) shown.add(next.id);
        const position = readUpToSec(sequence, shown, lastSeenAtSec);
        expect(unseenBy(shown, position)).toBe(false);
        let expected = newestSec;
        while (unseenBy(shown, expected)) expected--;
        expect(position).toBe(expected);
      }
    }
  });
});

const atSec = (message: LocalNostrMessage) => message.createdAtSec || 0;
