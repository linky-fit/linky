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
});
