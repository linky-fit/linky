import * as Lstr from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { makeIdentity } from "@linky-fit/linkstr/testing";
import { createIdFromString } from "@linky-fit/linksync";
import type { publishCashuMessagePayment } from "@linky-fit/linky-core/lib/wallet";
import * as LM from "@linky-fit/linky-core/lib/misc";
import * as RM from "@linky-fit/linky-core/react/messages";
import type { ReplyContext } from "@linky-fit/linky-core/state/messages";
import { createSecretKey } from "@linky-fit/linky-core/testing/index";
import type * as U from "@linky-fit/linky-core/utils";
import { Effect, Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { act, useEffect, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import { localStorageKv } from "../platform/browserStorage.web";
type Handler = {
  readonly onEvent: (
    e: Lstr.WrapInboxEvent,
    d: Lstr.InboxDelivery,
  ) => void | Promise<void>;
};
const noop = () => {};
const noWrite = () => LM.NO_WRITE;
const { enqueueOutboxMock, handlerRef, publishMock } = vi.hoisted(() => {
  const ref: { current: Handler | null } = { current: null };
  return {
    handlerRef: ref,
    publishMock: vi.fn<typeof publishCashuMessagePayment>(),
    enqueueOutboxMock: vi.fn(async (input: EnqueueOutboxInput) =>
      Exit.succeed(
        new Lstr.EnqueueReceipt({
          jobId: Lstr.OutboxJobId.make("job-1"),
          ref: input.ref,
          rumorId: Lstr.RumorId.make("33".repeat(32)),
          clientId: input.op.draft.clientId ?? Lstr.ClientId.make("client-1"),
          sentAt: Lstr.UnixSeconds.make(1_730_000_000),
        }),
      ),
    ),
  };
});
vi.mock("@linky-fit/linkstr-react", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linkstr-react")>()),
  wrapInboxAtom: "inbox",
  wrapInboxHandlerAtom: "handler",
  useAtomMount: () => {},
  useAtomSet: () => (h: Handler | null) => {
    handlerRef.current = h;
  },
  useLinkstrCommands: () => ({
    enqueueOutbox: enqueueOutboxMock,
    sendPaymentNotice: vi.fn(),
  }),
}));
vi.mock("@linky-fit/linky-core/lib/wallet", async (orig) => ({
  ...(await orig<typeof import("@linky-fit/linky-core/lib/wallet")>()),
  publishCashuMessagePayment: publishMock,
}));
describe("useLinkstrInboxSync", () => {
  const me = makeIdentity();
  const peer = makeIdentity();
  const msg = new Lstr.ChatMessageReceived({
    messageId: Lstr.RumorId.make("a".repeat(64)),
    from: Lstr.Pubkey.make(peer.pubkey),
    body: new Lstr.TextBody({ text: "hello" }),
    replyTo: null,
    root: null,
    editOf: null,
    clientId: null,
    sentAt: Lstr.UnixSeconds.make(Math.floor(Date.now() / 1000) - 60),
  });
  const state = (p: Promise<void>) =>
    Promise.race([
      p.then(
        () => "stored",
        () => "failed",
      ),
      new Promise((r) => setTimeout(() => r("pending"), 10)),
    ]);
  beforeEach(() => ((handlerRef.current = null), localStorage.clear()));
  const renderInbox = async (write: () => Promise<LM.WriteOutcome>) => {
    const msgs: U.LocalNostrMessage[] = [];
    const Probe = () => {
      RM.useLinkstrInboxSync({
        kv: localStorageKv,
        advanceContactPeerSeen: noWrite,
        appendLocalNostrMessage: (stored: U.NewLocalNostrMessage) => {
          msgs.push({ ...stored, id: `message-${msgs.length}` });
          return { id: "message-id", written: write() };
        },
        appendLocalNostrReaction: () => ({
          id: "reaction-id",
          written: LM.NO_WRITE,
        }),
        applyAppMessage: noWrite,
        applyBankPaymentOfferSnapshot: () => [],
        contacts: [{ id: "contact-peer", npub: nip19.npubEncode(peer.pubkey) }],
        currentNsec: nip19.nsecEncode(me.secretKey),
        enabled: true,
        formatDisplayedAmountText: String,
        getPeerSeenWindow: () => null,
        logPayStep: noop,
        maybeShowPwaNotification: () => Promise.resolve(),
        messagesVisibleSinceSec: null,
        latestMessages: () => msgs,
        nostrMessagesLocal: [],
        knownReactionKeysRef: { current: new Set() },
        nostrReactionsLocal: [],
        onOpenInboxMessageToast: noop,
        pushToast: noop,
        recordSentSeenReceipt: () => false,
        markLocalNostrMessageDeleted: noWrite,
        route: { kind: "contacts" },
        softDeleteLocalNostrReactionsByWrapIds: noWrite,
        storeRetractedReaction: noWrite,
        t: (k: string) => k,
        updateLocalNostrMessage: noWrite,
        updateLocalNostrReaction: noWrite,
        writtenOf: noWrite,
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
      let settle: (v: boolean) => void = noop;
      const outcome = new Promise<boolean>((r) => (settle = r));
      const handler = await renderInbox(() =>
        LM.runWrite(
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
    let settle!: (outcome: LM.WriteOutcome) => void;
    const written = new Promise<LM.WriteOutcome>((r) => (settle = r));
    const appendLocalNostrMessage = vi.fn<U.AppendLocalNostrMessage>(() => ({
      id: "pending-message",
      written,
    }));
    const c: {
      draft: string;
      reply: ReplyContext | null;
      setDraft: (d: string) => void;
      send: () => Promise<RM.ChatSendOutcome>;
    } = { draft: "", reply: null, setDraft: noop, send: async () => "failed" };
    const Harness = () => {
      const [draft, setDraft] = useState("hello");
      const [reply, setReply] = useState<ReplyContext | null>(REPLY);
      const [busy, setBusy] = useState(false);
      const send = RM.useSendChatMessage({
        appendLocalNostrMessage,
        attachedListing: null,
        chatDraft: draft,
        chatSendIsBusy: busy,
        clearAttachedListing: noop,
        currentNsec: NSEC,
        route: { kind: "chat" },
        replyContext: reply,
        readReplyContext: () => null,
        selectedContact: { id: "contact-1", npub: NPUB },
        setReplyContext: setReply,
        setChatDraft: setDraft,
        setChatSendIsBusy: setBusy,
        setStatus: noop,
        t: (k) => k,
        triggerChatScrollToBottom: noop,
        updateLocalNostrMessage: () => Promise.resolve({ ok: true }),
        privateImages: null,
      });
      useEffect(
        () => void Object.assign(c, { draft, reply, setDraft, send }),
        [draft, reply, send],
      );
      return null;
    };
    await renderIntoDocument(<Harness />);
    let sending: Promise<RM.ChatSendOutcome> = Promise.resolve("failed");
    await act(async () => void (sending = c.send()));
    return {
      composer: c,
      type: async (text: string) => act(async () => c.setDraft(text)),
      finish: async (outcome: LM.WriteOutcome) => {
        let result: RM.ChatSendOutcome = "failed";
        await act(async () => {
          settle(outcome);
          result = await sending;
        });
        return result;
      },
    };
  };
  const OK: LM.WriteOutcome = { ok: true };
  const FAIL: LM.WriteOutcome = { ok: false, error: "storage full" };
  it.each<
    [
      string | null,
      LM.WriteOutcome,
      RM.ChatSendOutcome,
      string,
      ReplyContext | null,
    ]
  >([
    [null, OK, "enqueued", "", null],
    [null, FAIL, "failed", "hello", REPLY],
    ["next", OK, "enqueued", "next", null],
    ["next", FAIL, "failed", "hello\nnext", REPLY],
  ])(
    "clears composer on start and settles typed=%s ok=%j",
    async (typed, outcome, result, draft, reply) => {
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
  const CLIENT_ID = Lstr.ClientId.make("run-client-id");
  const CONTACT_ID = createIdFromString<"Contact">("contact");
  const tokenMsg: RM.TokenMessage = {
    amount: 100,
    clientId: CLIENT_ID,
    contactId: CONTACT_ID,
    contactNpub: "npub1alice",
    mint: "https://mint.example",
    tokenText: "cashuBtoken",
  };
  const row = (direction: "in" | "out"): U.LocalNostrMessage => ({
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
  afterEach(() => (vi.useRealTimers(), vi.clearAllMocks()));
  const mount = async (messages: readonly U.LocalNostrMessage[]) => {
    let sendFn: RM.SendTokenMessage | null = null;
    const Probe = () => {
      const fn = RM.useSendTokenMessage({
        appendLocalNostrMessage: () => ({ id: "row-1", written: LM.NO_WRITE }),
        currentNpub: "npub1me",
        logPayStep: noop,
        nostrMessagesLocal: messages,
        updateLocalNostrMessage: noWrite,
      });
      useEffect(() => void (sendFn = fn), [fn]);
      return null;
    };
    const view = await renderIntoDocument(<Probe />);
    return {
      ...view,
      send: () => {
        if (!sendFn) throw new Error("not rendered");
        return sendFn(tokenMsg);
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
    await vi.advanceTimersByTimeAsync(RM.RELAY_ACCEPT_WAIT_MS);
    await expect(first).resolves.toEqual({ status: "queued" });
    await expect(v2.send()).resolves.toEqual({ status: "queued" });
    expect(publishMock).toHaveBeenCalledTimes(1);
    await v2.unmount();
    publishMock.mockClear();
    const v3 = await mount([row("in")]);
    const sending = v3.send();
    await vi.advanceTimersByTimeAsync(RM.RELAY_ACCEPT_WAIT_MS);
    await expect(sending).resolves.toEqual({ status: "queued" });
    expect(publishMock).toHaveBeenCalledTimes(1);
    await v3.unmount();
  });
});
