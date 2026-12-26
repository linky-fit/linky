import {
  ChatMessageReceived,
  Pubkey,
  RumorId,
  TextBody,
  UnixSeconds,
} from "@linky-fit/linkstr";
import {
  createId,
  makeConversationsRepository,
  makeUnknownSendersRepository,
  type ConversationsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { applyChatMessageReceived } from "../../lib/chatInbox";
import { createSecretKey } from "../../testing/nostrKeys";
import { makeTestLinkyStore } from "../../testing/linkyStore";
import { makeChatWrites, type ChatWrites } from "./chatWrites";

const contactId = createId<"Contact">();
const peerPubkey = getPublicKey(createSecretKey(2));

const message = new ChatMessageReceived({
  messageId: RumorId.make("a".repeat(64)),
  from: Pubkey.make(peerPubkey),
  body: new TextBody({ text: "hello" }),
  replyTo: null,
  root: null,
  editOf: null,
  clientId: null,
  sentAt: UnixSeconds.make(1_700_000_100),
});

/** Chat writes over an in-memory store whose next `failures` message inserts fail. */
const chatWritesFailing = (failures: number) => {
  const { store } = makeTestLinkyStore();
  const real = makeConversationsRepository(store);
  let left = failures;
  const conversations: ConversationsRepository = {
    ...real,
    messages: {
      ...real.messages,
      insertAllIfAbsent: (rows) =>
        left-- > 0
          ? Effect.die(new Error("quota exceeded"))
          : real.messages.insertAllIfAbsent(rows),
    },
  };
  const writes = makeChatWrites({
    conversations,
    unknownSenders: makeUnknownSendersRepository(store),
  });
  const deliver = () =>
    applyChatMessageReceived(message, {
      appendLocalNostrMessage: writes.appendLocalNostrMessage,
      identitySinceSec: null,
      isBlockedPubkey: () => false,
      logPayStep: () => {},
      markLocalNostrMessageDeleted: () => Promise.resolve({ ok: true }),
      messagesWithIds: writes.latestMessagesWithIds,
      resolveContactId: () => contactId,
      updateLocalNostrMessage: writes.updateLocalNostrMessage,
      visibleSinceSec: null,
      writtenOf: writes.writtenOf,
    });
  const stored = () => Effect.runPromise(real.messages.all);
  return { deliver, stored, writes };
};

describe("a message delivered again", () => {
  it("is stored when its first insert failed, instead of matching the row that never got written", async () => {
    const { deliver, stored } = chatWritesFailing(1);
    expect((await deliver().written).ok).toBe(false);

    const again = deliver();

    expect(await again.written).toEqual({ ok: true });
    expect(await stored()).toHaveLength(1);
  });
});

describe("a message taken back", () => {
  const send = (writes: ChatWrites, rumorId: RumorId) =>
    writes.appendLocalNostrMessage({
      contactId,
      content: "hello",
      createdAtSec: 1_700_000_200,
      direction: "out",
      pubkey: peerPubkey,
      rumorId,
      status: "pending",
      wrapId: `pending:${rumorId}`,
    });
  const first = RumorId.make("b".repeat(64));
  const second = RumorId.make("c".repeat(64));

  it("is gone, and the same text sent within the same second is stored again", async () => {
    const { stored, writes } = chatWritesFailing(0);
    await send(writes, first).written;

    expect(await writes.takeBackMessage(first)).toEqual({ ok: true });
    expect(await stored()).toEqual([]);

    expect(await send(writes, second).written).toEqual({ ok: true });
    expect(await stored()).toMatchObject([{ rumorId: second }]);
  });

  it("leaves an earlier message with the same text alone", async () => {
    const { stored, writes } = chatWritesFailing(0);
    await send(writes, first).written;
    await send(writes, second).written;

    await writes.takeBackMessage(second);

    expect(await stored()).toMatchObject([{ rumorId: first }]);
  });
});

describe("looking messages up by id", () => {
  it("finds what a walk through all messages finds, in the same order", () => {
    const { writes } = chatWritesFailing(0);
    // Few ids for many messages, so wrap, rumor, edited and client ids are shared.
    const ids = Array.from("0123456789abcdef", (digit) => digit.repeat(64));
    const pick = (seed: number) => ids[(seed * 7919) % 17] ?? null;
    const walk = (wanted: ReadonlyArray<string | null>) =>
      writes
        .latestMessages()
        .filter((message) =>
          [
            message.wrapId,
            message.rumorId,
            message.editedFromId,
            message.clientId,
          ].some((id) => id && wanted.includes(id)),
        );
    const stored = Array.from({ length: 200 }, (_, i) => ({
      id: createId<"Message">(),
      contactId,
      clientId: pick(i * 5 + 1),
      content: `stored-${i}`,
      createdAtSec: 1_700_000_000 + Math.floor(i / 3),
      direction: i % 3 ? ("in" as const) : ("out" as const),
      editedFromId: pick(i * 3 + 2),
      pubkey: peerPubkey,
      rumorId: pick(i),
      wrapId: pick(i * 2 + 3) ?? `wrap-${i}`,
    }));
    const expectSameAsWalk = () => {
      for (const [i, id] of ids.entries())
        for (const wanted of [[id], [id, null, pick(i + 5)]])
          expect(writes.latestMessagesWithIds(wanted)).toEqual(walk(wanted));
    };

    writes.syncLatestMessages(stored.slice(0, 5));
    expectSameAsWalk();
    // The newest time first, so a later one lands between the listed messages.
    for (const [i, rumorId] of ids.toReversed().entries()) {
      writes.appendLocalNostrMessage({
        contactId,
        clientId: pick(i * 11),
        content: `appended-${i}`,
        createdAtSec: 1_700_000_050 - i * 4,
        direction: "in",
        editedFromId: pick(i * 13),
        pubkey: peerPubkey,
        rumorId,
        status: "sent",
        wrapId: rumorId,
      });
      expectSameAsWalk();
    }
    writes.syncLatestMessages(stored);
    expectSameAsWalk();
  });
});

describe("burst inserts in chatWrites", () => {
  it("maintains sorted order and deduplicates incoming messages across out-of-order timestamps", async () => {
    const { store } = makeTestLinkyStore();
    const conversations = makeConversationsRepository(store);
    const writes = makeChatWrites({
      conversations,
      unknownSenders: makeUnknownSendersRepository(store),
    });

    const timestamps = [
      1_700_000_500, 1_700_000_100, 1_700_000_300, 1_700_000_200, 1_700_000_400,
    ];
    const results = timestamps.map((ts, index) =>
      writes.appendLocalNostrMessage({
        contactId,
        content: `msg-${index}`,
        createdAtSec: ts,
        direction: "in",
        pubkey: peerPubkey,
        rumorId: `${String(index).repeat(64)}`,
        status: "sent",
        wrapId: `${String(index).repeat(64)}`,
      }),
    );
    // Duplicate of an earlier message returns the existing id without duplicating.
    const dup = writes.appendLocalNostrMessage({
      contactId,
      content: "msg-2",
      createdAtSec: 1_700_000_300,
      direction: "in",
      pubkey: peerPubkey,
      rumorId: "2".repeat(64),
      status: "sent",
      wrapId: "2".repeat(64),
    });
    expect(dup.id).toBe(results[2]!.id);
    await Promise.all(results.map((r) => r.written));

    const latest = writes.latestMessages();
    expect(latest.map((m) => m.createdAtSec)).toEqual([
      1_700_000_100, 1_700_000_200, 1_700_000_300, 1_700_000_400, 1_700_000_500,
    ]);
  });
});

describe("messages waiting behind a write", () => {
  const incoming = (index: number, content = `msg-${index}`) => {
    const rumorId = index.toString(16).padStart(64, "0");
    return {
      contactId,
      content,
      createdAtSec: 1_700_000_000 + index,
      direction: "in" as const,
      pubkey: peerPubkey,
      rumorId,
      status: "sent" as const,
      wrapId: rumorId,
    };
  };
  const indexes = (count: number) => Array.from({ length: count }, (_, i) => i);

  /** Chat writes that record each batch and refuse one holding the text "bad". */
  const recordingWrites = () => {
    const { store } = makeTestLinkyStore();
    const real = makeConversationsRepository(store);
    const batches: string[][] = [];
    const writes = makeChatWrites({
      conversations: {
        ...real,
        messages: {
          ...real.messages,
          insertAllIfAbsent: (rows) => {
            batches.push(rows.map((row) => row.content));
            return rows.some((row) => row.content === "bad")
              ? Effect.die(new Error("refused"))
              : real.messages.insertAllIfAbsent(rows);
          },
        },
      },
      unknownSenders: makeUnknownSendersRepository(store),
    });
    const stored = async () =>
      (await Effect.runPromise(real.messages.all)).map((row) => row.content);
    return { batches, stored, writes };
  };

  it("are stored together, the first one without waiting for them", async () => {
    const { batches, stored, writes } = recordingWrites();
    const first = writes.appendLocalNostrMessage(incoming(0));
    await Promise.resolve();
    const rest = indexes(120).map((i) =>
      writes.appendLocalNostrMessage(incoming(i + 1)),
    );
    await Promise.all([first, ...rest].map(({ written }) => written));

    expect(batches.map((batch) => batch.length)).toEqual([1, 50, 50, 20]);
    expect(await stored()).toHaveLength(121);
  });

  it("keep a batch under the byte limit", async () => {
    const { batches, writes } = recordingWrites();
    await Promise.all(
      indexes(4).map(
        (i) =>
          writes.appendLocalNostrMessage(incoming(i, `${i}`.repeat(30_000)))
            .written,
      ),
    );
    expect(batches.map((batch) => batch.length)).toEqual([2, 2]);
  });

  it("of one second share a batch only when they are from different chats, so each chat keeps its order", async () => {
    const { batches, writes } = recordingWrites();
    const otherContactId = createId<"Contact">();
    const createdAtSec = 1_700_000_000;
    await Promise.all(
      [
        { ...incoming(0), createdAtSec },
        { ...incoming(1), createdAtSec, contactId: otherContactId },
        { ...incoming(2), createdAtSec },
        { ...incoming(3), createdAtSec },
      ].map((row) => writes.appendLocalNostrMessage(row).written),
    );
    expect(batches).toEqual([["msg-0", "msg-1"], ["msg-2"], ["msg-3"]]);
  });

  it("are confirmed only once their own row is stored", async () => {
    const { stored, writes } = recordingWrites();
    await Promise.all(
      indexes(60).map(async (i) => {
        await writes.appendLocalNostrMessage(incoming(i)).written;
        expect(await stored()).toContain(`msg-${i}`);
      }),
    );
  });

  it("are stored one by one when a bad row fails their batch, and only it reports the failure", async () => {
    const { stored, writes } = recordingWrites();
    const outcomes = await Promise.all(
      ["one", "bad", "two"].map(
        (content, i) =>
          writes.appendLocalNostrMessage(incoming(i, content)).written,
      ),
    );

    expect(outcomes.map((outcome) => outcome.ok)).toEqual([true, false, true]);
    expect(await stored()).toEqual(["one", "two"]);
  });

  it("keep their place around an update of one of them", async () => {
    const { batches, stored, writes } = recordingWrites();
    const target = writes.appendLocalNostrMessage(incoming(0));
    const edited = writes.updateLocalNostrMessage(target.id, {
      content: "edited",
    });
    const later = writes.appendLocalNostrMessage(incoming(1));

    expect(await edited).toEqual({ ok: true });
    await later.written;
    expect(batches).toEqual([["msg-0"], ["msg-1"]]);
    expect(await stored()).toEqual(["edited", "msg-1"]);
  });

  it("are stored with those of unknown senders in one go", async () => {
    const { store } = makeTestLinkyStore();
    const conversations = makeConversationsRepository(store);
    const unknownSenders = makeUnknownSendersRepository(store);
    const writes = makeChatWrites({ conversations, unknownSenders });
    const outcomes = await Promise.all(
      indexes(6).map(
        (i) =>
          writes.appendLocalNostrMessage({
            ...incoming(i),
            ...(i % 2 ? { contactId: `unknown:${peerPubkey}` } : {}),
          }).written,
      ),
    );

    expect(outcomes.every((outcome) => outcome.ok)).toBe(true);
    expect(await Effect.runPromise(conversations.messages.all)).toHaveLength(3);
    expect(await Effect.runPromise(unknownSenders.all)).toHaveLength(3);
  });
});
