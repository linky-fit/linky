import {
  ChatMessageReceipt,
  ChatMessageReceived,
  ClientId,
  OutboxJobId,
  OutboxJobSucceeded,
  OutboxRef,
  OwnChatMessageConfirmed,
  Pubkey,
  RelayUrl,
  RumorId,
  TextBody,
  UnixSeconds,
  WrapDelivery,
  WrapId,
} from "@linky-fit/linkstr";
import {
  createId,
  makeConversationsRepository,
  makeUnknownSendersRepository,
  nostrMessageIdFor,
  type ConversationsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import {
  applyChatMessageReceived,
  applyOwnChatMessageConfirmed,
} from "../../lib/chatInbox";
import { applyOutboxResult } from "../../lib/outboxResults";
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

describe("a sent message", () => {
  const rumorId = RumorId.make("b".repeat(64));
  const clientId = ClientId.make("client-1");
  const sentAt = UnixSeconds.make(1_700_000_200);
  const delivery = new WrapDelivery({
    wrapId: WrapId.make("c".repeat(64)),
    acceptedBy: [RelayUrl.make("wss://relay.test")],
    rejectedBy: [],
  });

  it.each(["echo first", "outbox result first", "outbox result only"])(
    "is one write when sent and one when delivered, whichever confirms it (%s)",
    async (order) => {
      const { db, store } = makeTestLinkyStore();
      const conversations = makeConversationsRepository(store);
      const writes = makeChatWrites({
        conversations,
        unknownSenders: makeUnknownSendersRepository(store),
      });
      Effect.runSync(conversations.ensureDirect(contactId));
      const mutate = vi.spyOn(db, "mutate");

      const sent = writes.appendLocalNostrMessage({
        contactId,
        clientId,
        content: "hi",
        createdAtSec: sentAt,
        direction: "out",
        pubkey: peerPubkey,
        rumorId,
        status: "pending",
        wrapId: `pending:${clientId}`,
      });
      expect(await sent.written).toEqual({ ok: true });
      const id = nostrMessageIdFor(rumorId);
      expect(sent.id).toBe(id);
      const pending = writes.latestMessages();
      const echo = () =>
        applyOwnChatMessageConfirmed(
          new OwnChatMessageConfirmed({
            messageId: rumorId,
            to: Pubkey.make(peerPubkey),
            body: new TextBody({ text: "hi" }),
            replyTo: null,
            root: null,
            editOf: null,
            clientId,
            sentAt,
          }),
          {
            appendLocalNostrMessage: writes.appendLocalNostrMessage,
            identitySinceSec: null,
            isBlockedPubkey: () => false,
            logPayStep: () => {},
            markLocalNostrMessageDeleted: () => Promise.resolve({ ok: true }),
            messages: pending,
            resolveContactId: () => contactId,
            updateLocalNostrMessage: writes.updateLocalNostrMessage,
            visibleSinceSec: null,
            writtenOf: writes.writtenOf,
          },
        );
      const outboxResult = () =>
        applyOutboxResult(
          new OutboxJobSucceeded({
            jobId: OutboxJobId.make("job"),
            ref: OutboxRef.make(`message:${sent.id}`),
            receipt: new ChatMessageReceipt({
              rumorId,
              clientId,
              sentAt,
              selfCopy: delivery,
              recipientCopy: delivery,
            }),
          }),
          {
            updateLocalNostrMessage: writes.updateLocalNostrMessage,
            updateLocalNostrReaction: () => Promise.resolve({ ok: true }),
          },
        );
      if (order === "echo first") void echo();
      outboxResult();
      if (order === "outbox result first") void echo();
      await writes.queueWrite("drain", Effect.void);

      expect(mutate.mock.calls.map(([mutations]) => mutations)).toEqual([
        [expect.objectContaining({ kind: "upsert", table: "message" })],
        [
          expect.objectContaining({
            kind: "update",
            row: { id, status: "sent" },
          }),
        ],
      ]);
      expect(
        await Effect.runPromise(conversations.messages.byId(id)),
      ).toMatchObject({ rumorId, status: "sent" });
    },
  );
});
