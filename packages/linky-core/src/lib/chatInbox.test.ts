import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { encodeNprofile } from "@linky-fit/linkstr";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  ChatMessageDeleted,
  ChatMessageReceived,
  ClientId,
  Pubkey,
  RumorId,
  TextBody,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../testing/nostrKeys";
import { NO_WRITE } from "./storeWrite";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
} from "../types/appTypes";
import {
  applyChatMessageDeletion,
  applyChatMessageReceived,
  type ChatInboxContext,
} from "./chatInbox";

const peerPubkey = getPublicKey(createSecretKey(2));
const unknownSenderPubkey = getPublicKey(createSecretKey(3));
const MESSAGE_RUMOR_ID = "a".repeat(64);
const EDIT_RUMOR_ID = "b".repeat(64);
const SENT_AT = 1_700_000_100;

const received = (
  overrides: Partial<ConstructorParameters<typeof ChatMessageReceived>[0]> = {},
): ChatMessageReceived =>
  new ChatMessageReceived({
    messageId: RumorId.make(MESSAGE_RUMOR_ID),
    from: Pubkey.make(peerPubkey),
    body: new TextBody({ text: "hello" }),
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: UnixSeconds.make(SENT_AT),
    ...overrides,
  });

interface HarnessOptions {
  blockedPubkeys?: readonly string[];
  identitySinceSec?: number | null;
  visibleSinceSec?: number | null;
  messages?: LocalNostrMessage[];
}

const createHarness = (options: HarnessOptions = {}) => {
  const messages = options.messages ?? [];
  const blockedPubkeys = new Set(options.blockedPubkeys ?? []);

  const appendLocalNostrMessage = vi.fn((message: NewLocalNostrMessage) => {
    const id = `message-${messages.length + 1}`;
    messages.push({ ...message, id, status: message.status ?? "sent" });
    return { id, written: NO_WRITE };
  });
  const updateLocalNostrMessage = vi.fn(
    (id: string, updates: Partial<LocalNostrMessage>) => {
      const message = messages.find((candidate) => candidate.id === id);
      if (message) Object.assign(message, updates);
      return NO_WRITE;
    },
  );
  const markLocalNostrMessageDeleted = vi.fn((message: LocalNostrMessage) => {
    const stored = messages.find((candidate) => candidate.id === message.id);
    if (stored) {
      stored.content = "[deleted]";
      stored.deletedAtSec = SENT_AT + 5;
    }
    return NO_WRITE;
  });

  const ctx: ChatInboxContext = {
    appendLocalNostrMessage,
    identitySinceSec: options.identitySinceSec ?? null,
    isBlockedPubkey: (pubkey) => blockedPubkeys.has(pubkey),
    logPayStep: vi.fn(),
    messages,
    markLocalNostrMessageDeleted,
    resolveContactId: (pubkey) => (pubkey === peerPubkey ? "contact-1" : null),
    updateLocalNostrMessage,
    visibleSinceSec: options.visibleSinceSec ?? null,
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

describe("applyChatMessageReceived", () => {
  it("dedupes one message its sender published twice under one client id", () => {
    // Two of the sender's devices deliver the same recurring payment: same
    // client id, different sentAt and therefore different rumor ids.
    const harness = createHarness();
    const clientId = ClientId.make("recurring-run");

    const first = applyChatMessageReceived(received({ clientId }), harness.ctx);
    const second = applyChatMessageReceived(
      received({
        clientId,
        messageId: RumorId.make(EDIT_RUMOR_ID),
        sentAt: UnixSeconds.make(SENT_AT + 5),
      }),
      harness.ctx,
    );

    expect(first.inserted).not.toBeNull();
    expect(second.inserted).toBeNull();
    expect(harness.messages).toHaveLength(1);
    expect(harness.messages[0]?.clientId).toBe(clientId);
  });

  it("stores no message sent before the visible shards began, so a forgotten or removed row stays gone", () => {
    const before = createHarness({ visibleSinceSec: SENT_AT + 1 });
    applyChatMessageReceived(received(), before.ctx);
    expect(before.appendLocalNostrMessage).not.toHaveBeenCalled();

    const within = createHarness({ visibleSinceSec: SENT_AT });
    applyChatMessageReceived(received(), within.ctx);
    expect(within.appendLocalNostrMessage).toHaveBeenCalledTimes(1);
  });
});

describe("immutable chat payment requests", () => {
  const requestText = (amount: number) =>
    buildCashuPaymentRequestMessage({
      amount,
      mintUrls: [],
      recipientNprofile: encodeNprofile(Pubkey.make(peerPubkey), []),
      requestId: PaymentRequestId.make("request-1"),
    });
  it("keeps the original amount when its sender edits a rendered request", () => {
    const harness = createHarness();
    applyChatMessageReceived(
      received({ body: new TextBody({ text: requestText(10) }) }),
      harness.ctx,
    );
    const before = harness.messages[0]?.content;
    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
        body: new TextBody({ text: requestText(10_000) }),
        sentAt: UnixSeconds.make(SENT_AT + 1),
      }),
      harness.ctx,
    );
    expect(harness.messages[0]?.content).toBe(before);
    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
  });

  it("rejects payment request edits before the original arrives", () => {
    const harness = createHarness();
    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
        body: new TextBody({ text: requestText(10_000) }),
        sentAt: UnixSeconds.make(SENT_AT + 1),
      }),
      harness.ctx,
    );
    expect(harness.messages).toEqual([]);
    applyChatMessageReceived(
      received({ body: new TextBody({ text: requestText(10) }) }),
      harness.ctx,
    );
    expect(harness.messages[0]?.content).toBe(requestText(10));
  });
});

describe("applyChatMessageDeletion", () => {
  const DELETION_RUMOR_ID = "e".repeat(64);
  const stored = (
    overrides: Partial<LocalNostrMessage> = {},
  ): LocalNostrMessage => ({
    id: "message-1",
    contactId: "contact-1",
    content: "hello",
    createdAtSec: SENT_AT,
    direction: "in",
    pubkey: peerPubkey,
    rumorId: MESSAGE_RUMOR_ID,
    wrapId: MESSAGE_RUMOR_ID,
    status: "sent",
    ...overrides,
  });
  const deletedByPeer = (
    overrides: Partial<
      ConstructorParameters<typeof ChatMessageDeleted>[0]
    > = {},
  ) =>
    new ChatMessageDeleted({
      deletionId: RumorId.make(DELETION_RUMOR_ID),
      deleteOf: RumorId.make(MESSAGE_RUMOR_ID),
      from: Pubkey.make(peerPubkey),
      sentAt: UnixSeconds.make(SENT_AT + 5),
      ...overrides,
    });

  it("leaves a message carrying a payment in place", () => {
    const request = buildCashuPaymentRequestMessage({
      amount: 21,
      mintUrls: [],
      recipientNprofile: encodeNprofile(Pubkey.make(peerPubkey), []),
      requestId: PaymentRequestId.make("request-1"),
    });
    const harness = createHarness({ messages: [stored({ content: request })] });

    void applyChatMessageDeletion(deletedByPeer(), harness.ctx);

    expect(harness.markLocalNostrMessageDeleted).not.toHaveBeenCalled();
    expect(harness.messages).toHaveLength(1);
    expect(harness.messages[0]?.content).toBe(request);
  });

  it("ignores a deletion that names a message of another conversation", () => {
    const harness = createHarness({
      messages: [
        stored({ contactId: "contact-2", pubkey: unknownSenderPubkey }),
      ],
    });

    void applyChatMessageDeletion(deletedByPeer(), harness.ctx);

    expect(harness.markLocalNostrMessageDeleted).not.toHaveBeenCalled();
    expect(harness.messages[0]?.content).toBe("hello");
  });
});
