import {
  ChatMessageReceived,
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  Pubkey,
  RumorId,
  TextBody,
  UnixSeconds,
  type InboxDelivery,
  type WrapInboxEvent,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createIdFromString } from "@linky-fit/linksync";
import type { publishCashuMessagePayment } from "@linky-fit/linky-core/lib/publishCashuMessagePayment";
import {
  NO_WRITE,
  runWrite,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import type { ChatSendOutcome } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import {
  RELAY_ACCEPT_WAIT_MS,
  type SendTokenMessage,
  type TokenMessage,
} from "@linky-fit/linky-core/react/messages/useSendTokenMessage";
import type { ReplyContext } from "@linky-fit/linky-core/state/messages/chat";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import type {
  AppendLocalNostrMessage,
  LocalNostrMessage,
  NewLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import { Effect, Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { npubEncode, nsecEncode } from "nostr-tools/nip19";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";

interface Handler {
  readonly onEvent: (
    event: WrapInboxEvent,
    delivery: InboxDelivery,
  ) => void | Promise<void>;
}

const { enqueueOutboxMock, handlerRef, publishMock } = vi.hoisted(() => {
  const ref: { current: Handler | null } = { current: null };
  return {
    handlerRef: ref,
    publishMock: vi.fn<typeof publishCashuMessagePayment>(),
    enqueueOutboxMock: vi.fn(async (input: EnqueueOutboxInput) =>
      Exit.succeed(
        new EnqueueReceipt({
          jobId: OutboxJobId.make("job-1"),
          ref: input.ref,
          rumorId: RumorId.make("33".repeat(32)),
          clientId: input.op.draft.clientId ?? ClientId.make("client-1"),
          sentAt: UnixSeconds.make(1_730_000_000),
        }),
      ),
    ),
  };
});

vi.mock("@linky-fit/linkstr-react", () => ({
  wrapInboxAtom: "inbox",
  wrapInboxHandlerAtom: "handler",
  useAtomMount: () => {},
  useAtomSet: () => (handler: Handler | null) => {
    handlerRef.current = handler;
  },
  useLinkstrCommands: () => ({
    enqueueOutbox: enqueueOutboxMock,
    sendPaymentNotice: vi.fn(),
  }),
}));
vi.mock("@linky-fit/linky-core/lib/publishCashuMessagePayment", () => ({
  publishCashuMessagePayment: publishMock,
}));

import { useLinkstrInboxSync } from "@linky-fit/linky-core/react/messages/useLinkstrInboxSync";
import { useSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { useSendTokenMessage } from "@linky-fit/linky-core/react/messages/useSendTokenMessage";

describe("useLinkstrInboxSync", () => {
  const me = makeIdentity();
  const peer = makeIdentity();
  const msg = new ChatMessageReceived({
    messageId: RumorId.make("a".repeat(64)),
    from: Pubkey.make(peer.pubkey),
    body: new TextBody({ text: "hello" }),
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: UnixSeconds.make(Math.floor(Date.now() / 1000) - 60),
  });
  const state = (p: Promise<void>) =>
    Promise.race([
      p.then(
        () => "stored",
        () => "failed",
      ),
      new Promise((r) => setTimeout(() => r("pending"), 10)),
    ]);

  beforeEach(() => {
    handlerRef.current = null;
    localStorage.clear();
  });

  const renderInbox = async (write: () => Promise<WriteOutcome>) => {
    const ref: { current: LocalNostrMessage[] } = { current: [] };
    const Probe = () => {
      useLinkstrInboxSync({
        kv: localStorageKv,
        advanceContactPeerSeen: () => NO_WRITE,
        appendLocalNostrMessage: (stored: NewLocalNostrMessage) => {
          ref.current = [
            ...ref.current,
            { ...stored, id: `message-${ref.current.length}` },
          ];
          return { id: "message-id", written: write() };
        },
        appendLocalNostrReaction: () => ({
          id: "reaction-id",
          written: NO_WRITE,
        }),
        applyAppMessage: () => NO_WRITE,
        applyBankPaymentOfferSnapshot: () => [],
        contacts: [{ id: "contact-peer", npub: npubEncode(peer.pubkey) }],
        currentNsec: nsecEncode(me.secretKey),
        enabled: true,
        formatDisplayedAmountText: String,
        getPeerSeenWindow: () => null,
        logPayStep: () => {},
        maybeShowPwaNotification: () => Promise.resolve(),
        messagesVisibleSinceSec: null,
        latestMessages: () => ref.current,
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
        t: (k: string) => k,
        updateLocalNostrMessage: () => NO_WRITE,
        updateLocalNostrReaction: () => NO_WRITE,
        writtenOf: () => NO_WRITE,
      });
      return null;
    };
    await renderIntoDocument(<Probe />);
    if (!handlerRef.current) throw new Error("inbox handler not registered");
    return handlerRef.current;
  };

  it.each([
    [true, "stored"],
    [false, "failed"],
  ])(
    "confirms event=%s -> %s only once writes settle",
    async (ok, expected) => {
      let settle: (v: boolean) => void = () => {};
      const outcome = new Promise<boolean>((r) => {
        settle = r;
      });
      const handler = await renderInbox(() =>
        runWrite(
          Effect.flatMap(
            Effect.promise(() => outcome),
            (v) => (v ? Effect.void : Effect.fail("quota exceeded")),
          ),
        ),
      );
      const confirmed = Promise.resolve(handler.onEvent(msg, "backfill"));
      if (ok) expect(await state(confirmed)).toBe("pending");
      settle(ok);
      expect(await state(confirmed)).toBe(expected);
    },
  );
});

describe("useSendChatMessage", () => {
  const NSEC = nip19.nsecEncode(createSecretKey(1));
  const NPUB = nip19.npubEncode(getPublicKey(createSecretKey(2)));
  const REPLY: ReplyContext = {
    replyToId: "44".repeat(32),
    rootMessageId: null,
    replyToContent: "earlier",
  };

  const setup = async () => {
    let settle!: (outcome: WriteOutcome) => void;
    const written = new Promise<WriteOutcome>((r) => {
      settle = r;
    });
    const appendLocalNostrMessage = vi.fn<AppendLocalNostrMessage>(() => ({
      id: "pending-message",
      written,
    }));
    const composer: {
      draft: string;
      reply: ReplyContext | null;
      setDraft: (d: string) => void;
      send: () => Promise<ChatSendOutcome>;
    } = {
      draft: "",
      reply: null,
      setDraft: () => {},
      send: async () => "failed",
    };
    const Harness = () => {
      const [draft, setDraft] = useState("hello");
      const [reply, setReply] = useState<ReplyContext | null>(REPLY);
      const [busy, setBusy] = useState(false);
      const send = useSendChatMessage({
        appendLocalNostrMessage,
        attachedListing: null,
        chatDraft: draft,
        chatSendIsBusy: busy,
        clearAttachedListing: () => {},
        currentNsec: NSEC,
        route: { kind: "chat" },
        replyContext: reply,
        readReplyContext: () => null,
        selectedContact: { id: "contact-1", npub: NPUB },
        setReplyContext: setReply,
        setChatDraft: setDraft,
        setChatSendIsBusy: setBusy,
        setStatus: () => {},
        t: (k) => k,
        triggerChatScrollToBottom: () => {},
        updateLocalNostrMessage: () => Promise.resolve({ ok: true }),
        privateImages: null,
      });
      useEffect(() => {
        Object.assign(composer, { draft, reply, setDraft, send });
      }, [draft, reply, send]);
      return null;
    };
    await renderIntoDocument(<Harness />);
    let sending: Promise<ChatSendOutcome> = Promise.resolve("failed");
    await act(async () => {
      sending = composer.send();
    });
    return {
      composer,
      type: async (text: string) => act(async () => composer.setDraft(text)),
      finish: async (outcome: WriteOutcome) => {
        let result: ChatSendOutcome = "failed";
        await act(async () => {
          settle(outcome);
          result = await sending;
        });
        return result;
      },
    };
  };

  it.each<{
    typed: string | null;
    outcome: WriteOutcome;
    result: ChatSendOutcome;
    draft: string;
    reply: ReplyContext | null;
  }>([
    {
      typed: null,
      outcome: { ok: true },
      result: "enqueued",
      draft: "",
      reply: null,
    },
    {
      typed: null,
      outcome: { ok: false, error: "storage full" },
      result: "failed",
      draft: "hello",
      reply: REPLY,
    },
    {
      typed: "next",
      outcome: { ok: true },
      result: "enqueued",
      draft: "next",
      reply: null,
    },
    {
      typed: "next",
      outcome: { ok: false, error: "storage full" },
      result: "failed",
      draft: "hello\nnext",
      reply: REPLY,
    },
  ])(
    "clears composer on start and settles typed=$typed ok=$outcome.ok",
    async ({ typed, outcome, result, draft, reply }) => {
      const { composer, finish, type } = await setup();
      expect(composer.draft).toBe("");
      expect(composer.reply).toBeNull();
      if (typed) await type(typed);
      expect(await finish(outcome)).toBe(result);
      expect(composer.draft).toBe(draft);
      expect(composer.reply).toEqual(reply);
    },
  );
});

describe("useSendTokenMessage", () => {
  const CLIENT_ID = ClientId.make("run-client-id");
  const CONTACT_ID = createIdFromString<"Contact">("contact");
  const tokenMsg: TokenMessage = {
    amount: 100,
    clientId: CLIENT_ID,
    contactId: CONTACT_ID,
    contactNpub: "npub1alice",
    mint: "https://mint.example",
    tokenText: "cashuBtoken",
  };
  const row = (direction: "in" | "out"): LocalNostrMessage => ({
    clientId: CLIENT_ID,
    contactId: CONTACT_ID,
    content: "cashuBtoken",
    createdAtSec: 1,
    direction,
    id: "row-1",
    pubkey: "me",
    rumorId: "rumor-1",
    status: "sent",
    wrapId: "wrap-1",
  });

  beforeEach(() => {
    vi.useFakeTimers();
    publishMock.mockResolvedValue({
      hasPendingMessages: false,
      publishErrors: [],
      publishedTokenTexts: ["cashuBtoken"],
      unpublishedTokenTexts: [],
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  const mount = async (messages: readonly LocalNostrMessage[]) => {
    const ref: { current: SendTokenMessage | null } = { current: null };
    const Probe = () => {
      const fn = useSendTokenMessage({
        appendLocalNostrMessage: () => ({ id: "row-1", written: NO_WRITE }),
        currentNpub: "npub1me",
        logPayStep: () => undefined,
        nostrMessagesLocal: messages,
        updateLocalNostrMessage: () => NO_WRITE,
      });
      useEffect(() => {
        ref.current = fn;
      }, [fn]);
      return null;
    };
    const view = await renderIntoDocument(<Probe />);
    return {
      ...view,
      send: () => {
        if (!ref.current) throw new Error("not rendered");
        return ref.current(tokenMsg);
      },
    };
  };

  it("handles already-sent, queued-once, and incoming same-clientId rows", async () => {
    const v1 = await mount([row("out")]);
    await expect(v1.send()).resolves.toEqual({ status: "sent" });
    expect(publishMock).not.toHaveBeenCalled();
    await v1.unmount();

    const v2 = await mount([]);
    const first = v2.send();
    await vi.advanceTimersByTimeAsync(RELAY_ACCEPT_WAIT_MS);
    await expect(first).resolves.toEqual({ status: "queued" });
    await expect(v2.send()).resolves.toEqual({ status: "queued" });
    expect(publishMock).toHaveBeenCalledTimes(1);
    await v2.unmount();

    publishMock.mockClear();
    const v3 = await mount([row("in")]);
    const sending = v3.send();
    await vi.advanceTimersByTimeAsync(RELAY_ACCEPT_WAIT_MS);
    await expect(sending).resolves.toEqual({ status: "queued" });
    expect(publishMock).toHaveBeenCalledTimes(1);
    await v3.unmount();
  });
});
