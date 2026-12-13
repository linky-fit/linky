import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  RumorId,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import type { ReplyContext } from "@linky-fit/linky-core/state/messages/chat";
import type { AppendLocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import type { ChatSendOutcome } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import { act, useEffect, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderIntoDocument } from "../../test/renderIntoDocument";

const { enqueueOutboxMock } = vi.hoisted(() => ({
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
}));

vi.mock("@linky-fit/linkstr-react", () => ({
  useLinkstrCommands: () => ({
    enqueueOutbox: enqueueOutboxMock,
    fetchPeerPreferences: async () =>
      Exit.succeed({ dmRelays: ["wss://dm.example"], satMints: null }),
  }),
}));

import { useSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";

const CURRENT_NSEC = nip19.nsecEncode(createSecretKey(1));
const CONTACT_NPUB = nip19.npubEncode(getPublicKey(createSecretKey(2)));
const REPLY: ReplyContext = {
  replyToId: "44".repeat(32),
  rootMessageId: null,
  replyToContent: "earlier",
};

/** A conversation composer holding "hello" in reply to a message, whose local write settles when the test says. */
const setup = async () => {
  let settleWrite!: (outcome: WriteOutcome) => void;
  const written = new Promise<WriteOutcome>((resolve) => {
    settleWrite = resolve;
  });
  const appendLocalNostrMessage = vi.fn<AppendLocalNostrMessage>(() => ({
    id: "pending-message",
    written,
  }));
  const composer: {
    draft: string;
    reply: ReplyContext | null;
    setDraft: (draft: string) => void;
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
      currentNsec: CURRENT_NSEC,
      route: { kind: "chat" },
      replyContext: reply,
      readReplyContext: () => null,
      selectedContact: { id: "contact-1", npub: CONTACT_NPUB },
      setReplyContext: setReply,
      setChatDraft: setDraft,
      setChatSendIsBusy: setBusy,
      setStatus: () => {},
      t: (key) => key,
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
  const finish = async (outcome: WriteOutcome) => {
    let result: ChatSendOutcome = "failed";
    await act(async () => {
      settleWrite(outcome);
      result = await sending;
    });
    return result;
  };
  const type = async (text: string) => {
    await act(async () => composer.setDraft(text));
  };
  return { composer, finish, type };
};

describe("useSendChatMessage", () => {
  it("empties the composer as the send starts", async () => {
    const { composer, finish } = await setup();

    expect(composer.draft).toBe("");
    expect(composer.reply).toBeNull();
    expect(await finish({ ok: true })).toBe("enqueued");
    expect(composer.draft).toBe("");
    expect(composer.reply).toBeNull();
  });

  it("puts the draft and the reply back when the message cannot be stored", async () => {
    const { composer, finish } = await setup();

    expect(await finish({ ok: false, error: "storage full" })).toBe("failed");
    expect(composer.draft).toBe("hello");
    expect(composer.reply).toEqual(REPLY);
  });

  it("keeps text typed during a send that succeeds", async () => {
    const { composer, finish, type } = await setup();
    await type("next");

    await finish({ ok: true });
    expect(composer.draft).toBe("next");
  });

  it("keeps text typed during a send that fails, after the restored draft", async () => {
    const { composer, finish, type } = await setup();
    await type("next");

    await finish({ ok: false, error: "storage full" });
    expect(composer.draft).toBe("hello\nnext");
  });
});
