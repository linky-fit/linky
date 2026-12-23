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
      insertIfAbsent: (row) =>
        left-- > 0
          ? Effect.die(new Error("quota exceeded"))
          : real.messages.insertIfAbsent(row),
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
      messages: writes.latestMessages(),
      resolveContactId: () => contactId,
      updateLocalNostrMessage: writes.updateLocalNostrMessage,
      visibleSinceSec: null,
      writtenOf: writes.writtenOf,
    });
  const stored = () => Effect.runPromise(real.messages.all);
  const send = (content: string) =>
    writes.appendLocalNostrMessage({
      contactId,
      content,
      createdAtSec: 1_700_000_200,
      direction: "out",
      pubkey: peerPubkey,
      rumorId: null,
      status: "pending",
      wrapId: "",
    });
  return { deliver, send, stored, writes };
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

  it("needs no stored row, as when its insert failed", async () => {
    const { stored, writes } = chatWritesFailing(1);
    expect((await send(writes, first).written).ok).toBe(false);

    expect(await writes.takeBackMessage(first)).toEqual({ ok: true });
    expect(await send(writes, second).written).toEqual({ ok: true });
    expect(await stored()).toHaveLength(1);
  });

  it("leaves an earlier message with the same text alone", async () => {
    const { stored, writes } = chatWritesFailing(0);
    await send(writes, first).written;
    await send(writes, second).written;

    await writes.takeBackMessage(second);

    expect(await stored()).toMatchObject([{ rumorId: first }]);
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
