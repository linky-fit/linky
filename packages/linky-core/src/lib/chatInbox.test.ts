import { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { encodeNprofile } from "@linky-fit/linkstr";
import { buildCashuPaymentRequestMessage } from "./paymentRequestMessage";
import {
  ChatMessageDeleted,
  ChatMessageReceived,
  ClientId,
  ImageBody,
  OwnChatMessageConfirmed,
  OwnChatMessageDeletionConfirmed,
  PrivateImage,
  Pubkey,
  RumorId,
  TextBody,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { getPublicKey } from "nostr-tools";
import { describe, expect, it, vi } from "vitest";
import { createSecretKey } from "../testing/nostrKeys";
import { parsePrivateImageMessage } from "./privateImageMessage";
import { NO_WRITE } from "./storeWrite";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
} from "../types/appTypes";
import {
  applyChatMessageDeletion,
  applyChatMessageReceived,
  applyOwnChatMessageConfirmed,
  type ChatInboxContext,
} from "./chatInbox";
import { buildUnknownContactId } from "./contactIdentity";

const peerPubkey = getPublicKey(createSecretKey(2));
const unknownSenderPubkey = getPublicKey(createSecretKey(3));
const MESSAGE_RUMOR_ID = "a".repeat(64);
const EDIT_RUMOR_ID = "b".repeat(64);
const REPLY_RUMOR_ID = "d".repeat(64);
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

const ownConfirmed = (
  overrides: Partial<
    ConstructorParameters<typeof OwnChatMessageConfirmed>[0]
  > = {},
): OwnChatMessageConfirmed =>
  new OwnChatMessageConfirmed({
    messageId: RumorId.make(MESSAGE_RUMOR_ID),
    to: Pubkey.make(peerPubkey),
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
  const logPayStep = vi.fn();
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
    logPayStep,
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
    logPayStep,
    markLocalNostrMessageDeleted,
    messages,
    updateLocalNostrMessage,
  };
};

describe("applyChatMessageReceived", () => {
  it("appends an incoming text message keyed by its rumor id", () => {
    const harness = createHarness();

    const { inserted } = applyChatMessageReceived(
      received({
        replyTo: RumorId.make(REPLY_RUMOR_ID),
        root: RumorId.make(REPLY_RUMOR_ID),
      }),
      harness.ctx,
    );

    expect(harness.messages[0]).toEqual(
      expect.objectContaining({
        contactId: "contact-1",
        content: "hello",
        createdAtSec: SENT_AT,
        direction: "in",
        pubkey: peerPubkey,
        replyToId: REPLY_RUMOR_ID,
        rootMessageId: REPLY_RUMOR_ID,
        rumorId: MESSAGE_RUMOR_ID,
        status: "sent",
        wrapId: MESSAGE_RUMOR_ID,
      }),
    );
    expect(inserted).toEqual({
      contactId: "contact-1",
      content: "hello",
      createdAtSec: SENT_AT,
      messageId: "message-1",
      peerPubkey,
    });
  });

  it("routes an unknown sender to the synthetic unknown-contact id", () => {
    const harness = createHarness();

    applyChatMessageReceived(
      received({ from: Pubkey.make(unknownSenderPubkey) }),
      harness.ctx,
    );

    expect(harness.messages[0]?.contactId).toBe(
      buildUnknownContactId(unknownSenderPubkey),
    );
  });

  it("dedupes a redelivered message by rumor id", () => {
    const harness = createHarness();

    const first = applyChatMessageReceived(received(), harness.ctx);
    const second = applyChatMessageReceived(received(), harness.ctx);

    expect(first.inserted).not.toBeNull();
    expect(second.inserted).toBeNull();
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledTimes(1);
  });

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

  it("stores an image body as the serialized private-image content", () => {
    const harness = createHarness();
    const image = new PrivateImage({
      url: "https://blossom.example/blob",
      fileType: "image/jpeg",
      encryptionAlgorithm: "aes-gcm",
      key: "1".repeat(64),
      nonce: "2".repeat(24),
      encryptedSha256: "3".repeat(64),
      originalSha256: "4".repeat(64),
      encryptedSize: 1024,
      width: 640,
      height: 480,
      storageEncoding: "base64",
    });

    applyChatMessageReceived(
      received({ body: new ImageBody({ image }) }),
      harness.ctx,
    );

    expect(parsePrivateImageMessage(harness.messages[0]?.content)).toEqual(
      expect.objectContaining({
        encryptedSha256: "3".repeat(64),
        url: "https://blossom.example/blob",
        width: 640,
      }),
    );
  });

  it("applies an incoming edit to the stored original", () => {
    const harness = createHarness({
      messages: [
        {
          contactId: "contact-1",
          content: "hello",
          createdAtSec: SENT_AT - 10,
          direction: "in",
          id: "message-original",
          pubkey: peerPubkey,
          rumorId: MESSAGE_RUMOR_ID,
          status: "sent",
          wrapId: MESSAGE_RUMOR_ID,
        },
      ],
    });

    const { inserted } = applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        body: new TextBody({ text: "hello, edited" }),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
      }),
      harness.ctx,
    );

    expect(inserted).toBeNull();
    expect(harness.appendLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages[0]).toEqual(
      expect.objectContaining({
        content: "hello, edited",
        editedAtSec: SENT_AT,
        editedFromId: MESSAGE_RUMOR_ID,
        isEdited: true,
        originalContent: "hello",
        rumorId: MESSAGE_RUMOR_ID,
      }),
    );
  });

  it("does not roll back a newer edit on backfill replay", () => {
    const harness = createHarness({
      messages: [
        {
          contactId: "contact-1",
          content: "hello, newest",
          createdAtSec: SENT_AT - 10,
          direction: "in",
          editedAtSec: SENT_AT + 50,
          editedFromId: MESSAGE_RUMOR_ID,
          id: "message-original",
          isEdited: true,
          pubkey: peerPubkey,
          rumorId: MESSAGE_RUMOR_ID,
          status: "sent",
          wrapId: MESSAGE_RUMOR_ID,
        },
      ],
    });

    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        body: new TextBody({ text: "hello, older edit" }),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
      }),
      harness.ctx,
    );

    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages[0]?.content).toBe("hello, newest");
  });

  it("appends an edit whose original never arrived, keyed by the original id", () => {
    const harness = createHarness();

    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        body: new TextBody({ text: "hello, edited" }),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
      }),
      harness.ctx,
    );

    expect(harness.messages[0]).toEqual(
      expect.objectContaining({
        content: "hello, edited",
        editedFromId: MESSAGE_RUMOR_ID,
        isEdited: true,
        rumorId: MESSAGE_RUMOR_ID,
        wrapId: EDIT_RUMOR_ID,
      }),
    );
  });

  it("backfills the original content when the original arrives after the edit", () => {
    const harness = createHarness({
      messages: [
        {
          contactId: "contact-1",
          content: "hello, edited",
          createdAtSec: SENT_AT,
          direction: "in",
          editedFromId: MESSAGE_RUMOR_ID,
          id: "message-edited",
          isEdited: true,
          pubkey: peerPubkey,
          rumorId: MESSAGE_RUMOR_ID,
          status: "sent",
          wrapId: EDIT_RUMOR_ID,
        },
      ],
    });

    applyChatMessageReceived(received(), harness.ctx);

    expect(harness.appendLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages[0]?.originalContent).toBe("hello");
  });

  it("drops blocked senders and pre-identity-switch messages", () => {
    const blocked = createHarness({ blockedPubkeys: [peerPubkey] });
    applyChatMessageReceived(received(), blocked.ctx);
    expect(blocked.appendLocalNostrMessage).not.toHaveBeenCalled();

    const cutoff = createHarness({ identitySinceSec: SENT_AT + 1 });
    applyChatMessageReceived(received(), cutoff.ctx);
    expect(cutoff.appendLocalNostrMessage).not.toHaveBeenCalled();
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

describe("applyOwnChatMessageConfirmed", () => {
  const pendingRow = (
    overrides: Partial<LocalNostrMessage> = {},
  ): LocalNostrMessage => ({
    clientId: "message-client",
    contactId: "contact-1",
    content: "hello",
    createdAtSec: SENT_AT - 5,
    direction: "out",
    id: "message-pending",
    pubkey: "f".repeat(64),
    rumorId: null,
    status: "pending",
    wrapId: "pending:message-client",
    ...overrides,
  });

  it("reconciles a pending row by clientId and logs the ack", () => {
    const harness = createHarness({ messages: [pendingRow()] });

    applyOwnChatMessageConfirmed(
      ownConfirmed({ clientId: ClientId.make("message-client") }),
      harness.ctx,
    );

    expect(harness.appendLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages[0]).toEqual(
      expect.objectContaining({ rumorId: MESSAGE_RUMOR_ID, status: "sent" }),
    );
    expect(harness.logPayStep).toHaveBeenCalledWith("message-ack", {
      contactId: "contact-1",
      clientId: "message-client",
      rumorId: MESSAGE_RUMOR_ID,
    });
  });

  it("reconciles by rumor id when the clientId is unknown", () => {
    const harness = createHarness({
      messages: [pendingRow({ rumorId: MESSAGE_RUMOR_ID })],
    });

    applyOwnChatMessageConfirmed(ownConfirmed(), harness.ctx);

    expect(harness.messages[0]?.status).toBe("sent");
  });

  it("never appends when no row matches", () => {
    const harness = createHarness();

    applyOwnChatMessageConfirmed(
      ownConfirmed({ clientId: ClientId.make("message-client") }),
      harness.ctx,
    );

    expect(harness.appendLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages).toHaveLength(0);
  });

  it("leaves an already-sent row untouched", () => {
    const harness = createHarness({
      messages: [pendingRow({ rumorId: MESSAGE_RUMOR_ID, status: "sent" })],
    });

    applyOwnChatMessageConfirmed(ownConfirmed(), harness.ctx);

    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.logPayStep).not.toHaveBeenCalled();
  });

  it.each([
    ["stays for now while its row has not synced", [], true],
    ["is final once it marked its row sent", [pendingRow()], false],
    [
      "is final for a row already sent",
      [pendingRow({ rumorId: MESSAGE_RUMOR_ID, status: "sent" })],
      false,
    ],
  ])("an echo %s", async (_case, messages, forNow) => {
    const harness = createHarness({ messages: [...messages] });

    const outcome = await applyOwnChatMessageConfirmed(
      ownConfirmed({ clientId: ClientId.make("message-client") }),
      harness.ctx,
    );

    expect(outcome).toEqual(forNow ? { ok: true, forNow: true } : { ok: true });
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

  it("restores the original request when a text edit arrived before it", () => {
    const harness = createHarness();
    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
        body: new TextBody({ text: "edited text" }),
        sentAt: UnixSeconds.make(SENT_AT + 1),
      }),
      harness.ctx,
    );
    applyChatMessageReceived(
      received({ body: new TextBody({ text: requestText(10) }) }),
      harness.ctx,
    );
    expect(harness.messages).toHaveLength(1);
    expect(harness.messages[0]).toMatchObject({
      content: requestText(10),
      isEdited: false,
      editedAtSec: null,
      rumorId: MESSAGE_RUMOR_ID,
      wrapId: MESSAGE_RUMOR_ID,
      pubkey: peerPubkey,
    });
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

  it("marks the peer's and own messages of that conversation deleted, edits included", () => {
    const harness = createHarness({
      messages: [
        stored(),
        stored({
          id: "message-2",
          direction: "out",
          pubkey: "my-pubkey",
          rumorId: EDIT_RUMOR_ID,
          editedFromId: MESSAGE_RUMOR_ID,
        }),
        stored({ id: "message-3", rumorId: REPLY_RUMOR_ID }),
      ],
    });

    void applyChatMessageDeletion(deletedByPeer(), harness.ctx);

    expect(harness.markLocalNostrMessageDeleted).toHaveBeenCalledTimes(2);
    expect(
      harness.messages.map((message) => [message.id, message.content]),
    ).toEqual([
      ["message-1", "[deleted]"],
      ["message-2", "[deleted]"],
      ["message-3", "hello"],
    ]);

    // A replayed deletion finds nothing left to mark.
    void applyChatMessageDeletion(deletedByPeer(), harness.ctx);
    expect(harness.markLocalNostrMessageDeleted).toHaveBeenCalledTimes(2);
  });

  it("keeps a placeholder for a deletion that arrives before its message", () => {
    const harness = createHarness();

    void applyChatMessageDeletion(deletedByPeer(), harness.ctx);
    const { inserted } = applyChatMessageReceived(received(), harness.ctx);

    expect(inserted).toBeNull();
    expect(harness.messages).toEqual([
      expect.objectContaining({
        contactId: "contact-1",
        content: "[deleted]",
        deletedAtSec: SENT_AT + 5,
        direction: "in",
        rumorId: MESSAGE_RUMOR_ID,
      }),
    ]);
  });

  it("keeps the text of a deleted edit's original out when the original arrives late", () => {
    const harness = createHarness({
      messages: [
        stored({
          content: "[deleted]",
          deletedAtSec: SENT_AT + 5,
          editedFromId: MESSAGE_RUMOR_ID,
          isEdited: true,
          originalContent: null,
          rumorId: EDIT_RUMOR_ID,
        }),
      ],
    });

    applyChatMessageReceived(received(), harness.ctx);

    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.messages).toHaveLength(1);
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

  it("ignores an edit of a message that was deleted", () => {
    const harness = createHarness({
      messages: [stored({ content: "[deleted]", deletedAtSec: SENT_AT + 5 })],
    });

    applyChatMessageReceived(
      received({
        messageId: RumorId.make(EDIT_RUMOR_ID),
        editOf: RumorId.make(MESSAGE_RUMOR_ID),
        body: new TextBody({ text: "edited after deletion" }),
        sentAt: UnixSeconds.make(SENT_AT + 9),
      }),
      harness.ctx,
    );

    expect(harness.messages).toHaveLength(1);
    expect(harness.messages[0]?.content).toBe("[deleted]");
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

  it("ignores deletions from blocked peers and from before the identity", () => {
    const blocked = createHarness({
      blockedPubkeys: [peerPubkey],
      messages: [stored()],
    });
    void applyChatMessageDeletion(deletedByPeer(), blocked.ctx);
    expect(blocked.markLocalNostrMessageDeleted).not.toHaveBeenCalled();

    const earlier = createHarness({
      identitySinceSec: SENT_AT + 10,
      messages: [stored()],
    });
    void applyChatMessageDeletion(deletedByPeer(), earlier.ctx);
    expect(earlier.markLocalNostrMessageDeleted).not.toHaveBeenCalled();
  });

  it.each([
    ["stays for now while its row has not synced", [], true],
    ["is final once it marked its row deleted", [stored()], false],
    [
      "is final for a row already deleted",
      [stored({ content: "[deleted]", deletedAtSec: SENT_AT + 5 })],
      false,
    ],
  ])("an own deletion's echo %s", async (_case, messages, forNow) => {
    const harness = createHarness({ messages: [...messages] });

    const outcome = await applyChatMessageDeletion(
      new OwnChatMessageDeletionConfirmed({
        deletionId: RumorId.make(DELETION_RUMOR_ID),
        deleteOf: RumorId.make(MESSAGE_RUMOR_ID),
        to: Pubkey.make(peerPubkey),
        clientId: null,
        sentAt: UnixSeconds.make(SENT_AT + 5),
      }),
      harness.ctx,
    );

    expect(outcome).toEqual(forNow ? { ok: true, forNow: true } : { ok: true });
  });

  it("applies an own deletion echoed from another device within the peer's chat", () => {
    const harness = createHarness({
      messages: [
        stored({ direction: "out", pubkey: "my-pubkey" }),
        stored({ id: "message-2", contactId: "contact-2", rumorId: null }),
      ],
    });

    void applyChatMessageDeletion(
      new OwnChatMessageDeletionConfirmed({
        deletionId: RumorId.make(DELETION_RUMOR_ID),
        deleteOf: RumorId.make(MESSAGE_RUMOR_ID),
        to: Pubkey.make(peerPubkey),
        clientId: null,
        sentAt: UnixSeconds.make(SENT_AT + 5),
      }),
      harness.ctx,
    );

    expect(
      harness.messages.map((message) => [message.id, message.content]),
    ).toEqual([
      ["message-1", "[deleted]"],
      ["message-2", "hello"],
    ]);
  });
});
