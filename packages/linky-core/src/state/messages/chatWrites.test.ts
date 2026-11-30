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
import { makeChatWrites } from "./chatWrites";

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

  it("forgets its copy's insert once that settles", async () => {
    const { deliver, writes } = chatWritesFailing(1);
    const first = deliver();
    await first.written;

    expect(await writes.writtenOf(first.inserted?.messageId ?? "")).toEqual({
      ok: true,
    });
  });

  it("answers for now while its copy's insert is pending and then fails", async () => {
    const { deliver } = chatWritesFailing(1);
    const first = deliver();

    const again = deliver();

    expect(again.inserted).toBeNull();
    expect((await first.written).ok).toBe(false);
    expect(await again.written).toEqual({ ok: true, forNow: true });
  });

  it("answers final when its copy is stored", async () => {
    const { deliver, stored, writes } = chatWritesFailing(0);
    await deliver().written;
    const rows = await stored();
    writes.syncLatestMessages(
      writes
        .latestMessages()
        .filter(({ id }) => rows.some((row) => row.id === id)),
    );

    const again = deliver();

    expect(again.inserted).toBeNull();
    expect(await again.written).toEqual({ ok: true });
    expect(await stored()).toHaveLength(1);
  });
});

describe("an outgoing message sent again in the same second", () => {
  it("matches the row whose insert failed instead of storing a second row", async () => {
    const { send, stored } = chatWritesFailing(1);
    const first = send("hi");
    expect((await first.written).ok).toBe(false);

    const again = send("hi");

    expect(again).toEqual({ id: first.id, written: expect.any(Promise) });
    expect(await again.written).toEqual({ ok: true });
    expect(await stored()).toHaveLength(0);
  });
});
