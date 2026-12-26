import {
  ChatMessageReceived,
  GroupMessageReceived,
  Pubkey,
  RumorId,
  TextBody,
  UnixSeconds,
  type InboxDelivery,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { Effect } from "effect";
import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { blockPubkey } from "@linky-fit/linky-core/lib/blockList";
import { localStorageKv } from "../platform/browserStorage.web";
import {
  NO_WRITE,
  runWrite,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import type {
  LocalNostrMessage,
  NewLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";

interface Handler {
  readonly onEvent: (
    event: WrapInboxEvent,
    delivery: InboxDelivery,
  ) => void | Promise<void>;
}

const { handlerRef } = vi.hoisted(() => {
  const ref: { current: Handler | null } = { current: null };
  return { handlerRef: ref };
});

vi.mock("@linky-fit/linkstr-react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@linky-fit/linkstr-react")>()),
  wrapInboxAtom: "inbox",
  wrapInboxHandlerAtom: "handler",
  useAtomMount: () => {},
  useAtomSet: () => (handler: Handler | null) => {
    handlerRef.current = handler;
  },
}));

import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";

const me = makeIdentity();
const peer = makeIdentity();
const TARGET = RumorId.make("a".repeat(64));
const sentAt = UnixSeconds.make(Math.floor(Date.now() / 1000) - 60);

const message = new ChatMessageReceived({
  messageId: TARGET,
  from: Pubkey.make(peer.pubkey),
  body: new TextBody({ text: "hello" }),
  replyTo: null,
  root: null,
  editOf: null,
  clientId: null,
  sentAt,
});

/** A store write that settles when the test says so. */
const controlledWrite = () => {
  let settle: (ok: boolean) => void = () => {};
  const outcome = new Promise<boolean>((resolve) => {
    settle = resolve;
  });
  return {
    start: () =>
      runWrite(
        Effect.flatMap(
          Effect.promise(() => outcome),
          (ok) => (ok ? Effect.void : Effect.fail("quota exceeded")),
        ),
      ),
    settle: (ok: boolean) => settle(ok),
  };
};

type Write = () => Promise<WriteOutcome>;

const render = async (
  write?: Write,
  applyGroupMessage: Write = () => NO_WRITE,
) => {
  const messagesRef: React.MutableRefObject<LocalNostrMessage[]> = {
    current: [],
  };
  const appendLocalNostrMessage = (stored: NewLocalNostrMessage) => {
    const written = write?.() ?? NO_WRITE;
    messagesRef.current = [
      ...messagesRef.current,
      { ...stored, id: `message-${messagesRef.current.length}` },
    ];
    return { id: "message-id", written };
  };
  const Probe = () => {
    useLinkstrInboxSync({
      kv: localStorageKv,
      advanceContactPeerSeen: () => NO_WRITE,
      appendLocalNostrMessage,
      appendLocalNostrReaction: () => ({
        id: "reaction-id",
        written: NO_WRITE,
      }),
      applyAppMessage: () => NO_WRITE,
      applyGroupMessage,
      applyBankPaymentOfferSnapshot: () => [],
      // A saved contact: a reaction to an unknown sender's message waits for the sender to be saved.
      contacts: [{ id: "contact-peer", npub: npubEncode(peer.pubkey) }],
      currentNsec: nsecEncode(me.secretKey),
      enabled: true,
      formatDisplayedAmountText: String,
      getPeerSeenWindow: () => null,
      logPayStep: () => {},
      maybeShowPwaNotification: () => Promise.resolve(),
      messagesVisibleSinceSec: null,
      latestMessages: () => messagesRef.current,
      latestMessagesWithIds: () => messagesRef.current,
      nostrMessagesLocal: [],
      knownReactionKeysRef: { current: new Set() },
      nostrReactionsLocal: [],
      onOpenInboxMessageToast: () => {},
      pushToast: () => {},
      recordSentSeenReceipt: () => false,
      markLocalNostrMessageDeleted: () => NO_WRITE,
      route: { kind: "contacts" },
      softDeleteLocalNostrReactionsByWrapIds: () => NO_WRITE,
      storeRetractedReaction: () => NO_WRITE,
      subscribeAppHidden: () => () => {},
      t: (key: string) => key,
      updateLocalNostrMessage: () => NO_WRITE,
      updateLocalNostrReaction: () => NO_WRITE,
      writtenOf: () => NO_WRITE,
    });
    return null;
  };
  await renderIntoDocument(<Probe />);
  const handler = handlerRef.current;
  if (handler === null) throw new Error("inbox handler not registered");
  return { handler, messagesRef };
};

const state = async (promise: Promise<void>) =>
  Promise.race([
    promise.then(
      () => "stored",
      () => "failed",
    ),
    new Promise((resolve) => setTimeout(() => resolve("pending"), 10)),
  ]);

describe("useLinkstrInboxSync", () => {
  beforeEach(() => {
    handlerRef.current = null;
    localStorage.clear();
  });

  it("stores group messages separately and skips blocked authors", async () => {
    const group = new GroupMessageReceived({
      from: peer.pubkey,
      members: [me.pubkey, peer.pubkey, makeIdentity().pubkey],
      messageId: TARGET,
      text: "hello",
      subject: null,
      sentAt,
    });
    const store = vi.fn(() => NO_WRITE);
    const { handler, messagesRef } = await render(undefined, store);
    await handler.onEvent(group, "live");
    expect(store).toHaveBeenCalledWith(group);
    blockPubkey(localStorageKv, peer.pubkey);
    await handler.onEvent(group, "live");
    expect(store).toHaveBeenCalledTimes(1);
    expect(messagesRef.current).toEqual([]);
  });

  it("confirms an event only once the writes it started have finished", async () => {
    const stored = controlledWrite();
    const { handler } = await render(stored.start);

    const confirmed = Promise.resolve(handler.onEvent(message, "backfill"));
    expect(await state(confirmed)).toBe("pending");
    stored.settle(true);
    expect(await state(confirmed)).toBe("stored");
  });

  it("leaves an event unconfirmed when its write fails", async () => {
    const stored = controlledWrite();
    const { handler } = await render(stored.start);

    const confirmed = Promise.resolve(handler.onEvent(message, "backfill"));
    stored.settle(false);
    expect(await state(confirmed)).toBe("failed");
  });
});
