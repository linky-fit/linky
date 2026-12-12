import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import {
  ChatMessageDeleted,
  ChatMessageReceived,
  ClientId,
  Emoji,
  encodeNprofile,
  OwnReactionConfirmed,
  Pubkey,
  ReactionRetracted,
  RumorId,
  TextBody,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../testing/nostrKeys";
import type {
  LocalNostrMessage,
  LocalNostrReaction,
  NewLocalNostrMessage,
  NewLocalNostrReaction,
} from "../types/appTypes";
import {
  applyChatMessageDeletion,
  applyChatMessageReceived,
  type ChatInboxContext,
} from "./chatInbox";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  createReactionInboxSessionState,
  processReactionInboxEvent,
  reactionKey,
  storedReactionKey,
  type ReactionInboxContext,
} from "./reactionInbox";
import { NO_WRITE } from "./storeWrite";

const myPk = Pubkey.make(getPublicKey(createSecretKey(1)));
const peerPk = Pubkey.make(getPublicKey(createSecretKey(2)));
const otherPk = Pubkey.make(getPublicKey(createSecretKey(3)));
const MSG_ID = RumorId.make("a".repeat(64));
const EDIT_ID = RumorId.make("b".repeat(64));
const SENT = 1_700_000_100;

const received = (
  ov: Partial<ConstructorParameters<typeof ChatMessageReceived>[0]> = {},
) =>
  new ChatMessageReceived({
    messageId: MSG_ID,
    from: peerPk,
    body: new TextBody({ text: "hello" }),
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: UnixSeconds.make(SENT),
    ...ov,
  });

const chatHarness = (
  opts: {
    visibleSinceSec?: number | null;
    messages?: LocalNostrMessage[];
  } = {},
) => {
  const messages = opts.messages ?? [];
  const appendLocalNostrMessage = vi.fn((m: NewLocalNostrMessage) => {
    const id = `message-${messages.length + 1}`;
    messages.push({ ...m, id, status: m.status ?? "sent" });
    return { id, written: NO_WRITE };
  });
  const updateLocalNostrMessage = vi.fn(
    (id: string, u: Partial<LocalNostrMessage>) => {
      const m = messages.find((c) => c.id === id);
      if (m) Object.assign(m, u);
      return NO_WRITE;
    },
  );
  const markLocalNostrMessageDeleted = vi.fn((m: LocalNostrMessage) => {
    const s = messages.find((c) => c.id === m.id);
    if (s) Object.assign(s, { content: "[deleted]", deletedAtSec: SENT + 5 });
    return NO_WRITE;
  });
  const ctx: ChatInboxContext = {
    appendLocalNostrMessage,
    identitySinceSec: null,
    isBlockedPubkey: () => false,
    logPayStep: vi.fn(),
    messages,
    markLocalNostrMessageDeleted,
    resolveContactId: (p) => (p === peerPk ? "contact-1" : null),
    updateLocalNostrMessage,
    visibleSinceSec: opts.visibleSinceSec ?? null,
    writtenOf: () => NO_WRITE,
  };
  return {
    appendLocalNostrMessage,
    ctx,
    markLocalNostrMessageDeleted,
    messages,
    updateLocalNostrMessage,
  };
};

const reqText = (amount: number) =>
  buildCashuPaymentRequestMessage({
    amount,
    mintUrls: [],
    recipientNprofile: encodeNprofile(peerPk, []),
    requestId: PaymentRequestId.make("request-1"),
  });

describe("chatInbox", () => {
  it("dedupes by clientId and ignores messages before visibleSinceSec", () => {
    const h = chatHarness();
    const clientId = ClientId.make("recurring-run");
    expect(
      applyChatMessageReceived(received({ clientId }), h.ctx).inserted,
    ).not.toBeNull();
    expect(
      applyChatMessageReceived(
        received({
          clientId,
          messageId: EDIT_ID,
          sentAt: UnixSeconds.make(SENT + 5),
        }),
        h.ctx,
      ).inserted,
    ).toBeNull();
    expect(h.messages).toHaveLength(1);

    const before = chatHarness({ visibleSinceSec: SENT + 1 });
    applyChatMessageReceived(received(), before.ctx);
    expect(before.appendLocalNostrMessage).not.toHaveBeenCalled();
    const within = chatHarness({ visibleSinceSec: SENT });
    applyChatMessageReceived(received(), within.ctx);
    expect(within.appendLocalNostrMessage).toHaveBeenCalledTimes(1);
  });

  it("keeps payment requests immutable on edit and blocks deletion of payments or other chats", () => {
    const h1 = chatHarness();
    applyChatMessageReceived(
      received({ body: new TextBody({ text: reqText(10) }) }),
      h1.ctx,
    );
    const edit = received({
      messageId: EDIT_ID,
      editOf: MSG_ID,
      body: new TextBody({ text: reqText(10_000) }),
      sentAt: UnixSeconds.make(SENT + 1),
    });
    applyChatMessageReceived(edit, h1.ctx);
    expect(h1.messages[0]?.content).toBe(reqText(10));
    expect(h1.updateLocalNostrMessage).not.toHaveBeenCalled();

    const h2 = chatHarness();
    applyChatMessageReceived(edit, h2.ctx);
    expect(h2.messages).toEqual([]);
    applyChatMessageReceived(
      received({ body: new TextBody({ text: reqText(10) }) }),
      h2.ctx,
    );
    expect(h2.messages[0]?.content).toBe(reqText(10));

    const del = new ChatMessageDeleted({
      deletionId: RumorId.make("e".repeat(64)),
      deleteOf: MSG_ID,
      from: peerPk,
      sentAt: UnixSeconds.make(SENT + 5),
    });
    const base: LocalNostrMessage = {
      id: "m1",
      contactId: "contact-1",
      content: "hello",
      createdAtSec: SENT,
      direction: "in",
      pubkey: peerPk,
      rumorId: MSG_ID,
      wrapId: MSG_ID,
      status: "sent",
    };
    const hPay = chatHarness({ messages: [{ ...base, content: reqText(21) }] });
    void applyChatMessageDeletion(del, hPay.ctx);
    expect(hPay.markLocalNostrMessageDeleted).not.toHaveBeenCalled();
    expect(hPay.messages[0]?.content).toBe(reqText(21));

    const hOther = chatHarness({
      messages: [{ ...base, contactId: "contact-2", pubkey: otherPk }],
    });
    void applyChatMessageDeletion(del, hOther.ctx);
    expect(hOther.markLocalNostrMessageDeleted).not.toHaveBeenCalled();
    expect(hOther.messages[0]?.content).toBe("hello");
  });
});

describe("reactionInbox", () => {
  const reactHarness = (reactions: LocalNostrReaction[] = []) => {
    const known = new Set(
      reactions.flatMap(
        (r) => storedReactionKey(r.reactorPubkey, r.wrapId) ?? [],
      ),
    );
    const softDeleted: string[][] = [];
    const storedRetractions: Array<[string, string]> = [];
    const appendLocalNostrReaction = vi.fn((r: NewLocalNostrReaction) => {
      const id = `r-${reactions.length + 1}`;
      reactions.push({ ...r, id, status: r.status ?? "sent" });
      const k = storedReactionKey(r.reactorPubkey, r.wrapId);
      if (k) known.add(k);
      return { id, written: NO_WRITE };
    });
    const ctx: ReactionInboxContext = {
      appendLocalNostrReaction,
      identitySinceSec: null,
      isBlockedPubkey: () => false,
      knownReactionKeys: known,
      messages: [
        {
          contactId: "contact-1",
          content: "hello",
          createdAtSec: SENT - 10,
          direction: "in",
          id: "stored",
          pubkey: peerPk,
          rumorId: MSG_ID,
          status: "sent",
          wrapId: "c".repeat(64),
        },
      ],
      myPubkey: myPk,
      reactions,
      softDeleteLocalNostrReactionsByWrapIds: vi.fn(
        (ids: readonly string[]) => {
          softDeleted.push([...ids]);
          for (const id of ids) {
            const i = reactions.findIndex((r) => r.wrapId === id);
            if (i !== -1) reactions.splice(i, 1);
          }
          return NO_WRITE;
        },
      ),
      state: createReactionInboxSessionState(),
      storeRetractedReaction: (rid, ret) => {
        storedRetractions.push([rid, ret]);
        known.add(reactionKey(ret, rid));
        return NO_WRITE;
      },
      updateLocalNostrReaction: vi.fn(() => NO_WRITE),
      visibleSinceSec: null,
    };
    return {
      appendLocalNostrReaction,
      ctx,
      reactions,
      softDeleted,
      storedRetractions,
    };
  };

  it("scopes retractions strictly to the retractor's own reactions", () => {
    const mine: LocalNostrReaction = {
      createdAtSec: 1,
      emoji: "👍",
      id: "r1",
      messageId: MSG_ID,
      reactorPubkey: peerPk,
      wrapId: EDIT_ID,
    };
    const other: LocalNostrReaction = {
      createdAtSec: 2,
      emoji: "❤️",
      id: "r2",
      messageId: MSG_ID,
      reactorPubkey: otherPk,
      wrapId: "d".repeat(64),
    };
    const h1 = reactHarness([mine, other]);
    processReactionInboxEvent(
      new ReactionRetracted({
        reactionIds: [EDIT_ID, RumorId.make("d".repeat(64))],
        from: peerPk,
        sentAt: UnixSeconds.make(SENT),
      }),
      h1.ctx,
    );
    expect(h1.softDeleted).toEqual([[EDIT_ID]]);
    expect(h1.reactions).toEqual([other]);
    expect(h1.storedRetractions).toEqual([]);

    const h2 = reactHarness();
    processReactionInboxEvent(
      new ReactionRetracted({
        reactionIds: [EDIT_ID],
        from: peerPk,
        sentAt: UnixSeconds.make(SENT),
      }),
      h2.ctx,
    );
    processReactionInboxEvent(
      new OwnReactionConfirmed({
        reactionId: EDIT_ID,
        target: MSG_ID,
        emoji: Emoji.make("👍"),
        clientId: null,
        sentAt: UnixSeconds.make(SENT),
      }),
      h2.ctx,
    );
    expect(h2.appendLocalNostrReaction).toHaveBeenCalledTimes(1);
    expect(h2.reactions[0]?.reactorPubkey).toBe(myPk);
  });
});
