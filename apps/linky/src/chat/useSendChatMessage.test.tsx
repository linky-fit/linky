import {
  ClientId,
  EnqueueReceipt,
  OutboxJobId,
  OutboxRef,
  outboxRumorId,
  Pubkey,
  RumorId,
  UnixSeconds,
  type PrivateImage,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import {
  NO_WRITE,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import type {
  AppendLocalNostrMessage,
  ContactIdentityRowLike,
  UpdateLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import type { ChatSendOutcome } from "@linky-fit/linky-core/react/messages/useSendChatMessage";

type EnqueueOutbox = (
  input: EnqueueOutboxInput,
) => Promise<Exit.Exit<EnqueueReceipt, { readonly _tag: string }>>;
type UploadPrivateImage = (
  file: File,
  auth: { privateKey: Uint8Array },
) => Promise<PrivateImage>;

const { uploadPrivateImageMock, enqueueOutboxMock } = vi.hoisted(() => ({
  uploadPrivateImageMock: vi.fn<UploadPrivateImage>(),
  enqueueOutboxMock: vi.fn<EnqueueOutbox>(),
}));

vi.mock("@linky-fit/linkstr-react", () => ({
  useLinkstrCommands: () => ({ enqueueOutbox: enqueueOutboxMock }),
}));

import { useSendChatMessage as useCoreSendChatMessage } from "@linky-fit/linky-core/react/messages/useSendChatMessage";
import { getChatAttachmentRejection } from "@linky-fit/linky-core/lib/privateImageUpload";

/** The send with a fake image upload. */
const useSendChatMessage = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
>(
  params: Omit<
    Parameters<typeof useCoreSendChatMessage<TRoute, TContact>>[0],
    "privateImages" | "reportEnqueued"
  >,
) =>
  useCoreSendChatMessage<TRoute, TContact>({
    ...params,
    privateImages: {
      rejectionOf: getChatAttachmentRejection,
      upload: uploadPrivateImageMock,
    },
    reportEnqueued: () => {},
  });

const MY_PRIVATE_KEY = createSecretKey(1);
const CONTACT_PRIVATE_KEY = createSecretKey(2);
const CONTACT_PUBKEY = getPublicKey(CONTACT_PRIVATE_KEY);
const CURRENT_NSEC = nip19.nsecEncode(MY_PRIVATE_KEY);
const CONTACT_NPUB = nip19.npubEncode(CONTACT_PUBKEY);
const MY_PUBKEY = Pubkey.make(getPublicKey(MY_PRIVATE_KEY));
const MESSAGE_ID = RumorId.make("33".repeat(32));
const SENT_AT = UnixSeconds.make(1_730_000_000);

const receipt = (clientId: ClientId, ref: OutboxRef): EnqueueReceipt =>
  new EnqueueReceipt({
    jobId: OutboxJobId.make("job-1"),
    ref,
    rumorId: MESSAGE_ID,
    clientId,
    sentAt: SENT_AT,
  });

const setup = async () => {
  let sendChatMessage: (() => Promise<ChatSendOutcome>) | null = null;
  const appendLocalNostrMessage = vi.fn<AppendLocalNostrMessage>(() => ({
    id: "pending-message",
    written: NO_WRITE,
  }));
  const setChatDraft = vi.fn();
  const setChatSendIsBusy = vi.fn();
  const setReplyContext = vi.fn();
  const setStatus = vi.fn();
  const updateLocalNostrMessage = vi.fn<UpdateLocalNostrMessage>(
    () => NO_WRITE,
  );

  const Harness = () => {
    const send = useSendChatMessage({
      appendLocalNostrMessage,
      attachedListing: null,
      chatDraft: "hello",
      chatSendIsBusy: false,
      clearAttachedListing: () => {},
      currentNsec: CURRENT_NSEC,
      route: { kind: "chat" },
      replyContext: null,
      readReplyContext: () => null,
      selectedContact: {
        id: "contact-1",
        npub: CONTACT_NPUB,
      } satisfies ContactIdentityRowLike,
      setReplyContext,
      setChatDraft,
      setChatSendIsBusy,
      setStatus,
      t: (key) => key,
      triggerChatScrollToBottom: () => {},
      updateLocalNostrMessage,
    });

    React.useEffect(() => {
      sendChatMessage = send;
    }, [send]);
    return null;
  };

  const { root } = await renderIntoDocument(<Harness />);

  return {
    appendLocalNostrMessage,
    getSend: () => sendChatMessage,
    root,
    setChatDraft,
    setChatSendIsBusy,
    setReplyContext,
    setStatus,
    updateLocalNostrMessage,
  };
};

describe("useSendChatMessage", () => {
  afterEach(() => {
    uploadPrivateImageMock.mockReset();
    enqueueOutboxMock.mockReset();
    vi.restoreAllMocks();
  });

  it("keeps the draft and outbox untouched until the message is stored", async () => {
    const harness = await setup();
    let resolveStored!: (outcome: WriteOutcome) => void;
    const stored = new Promise<WriteOutcome>((resolve) => {
      resolveStored = resolve;
    });
    harness.appendLocalNostrMessage.mockReturnValue({
      id: "pending-message",
      written: stored,
    });
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      ),
    );
    let sending: Promise<ChatSendOutcome> | undefined;
    await act(async () => {
      sending = harness.getSend()?.();
    });

    expect(harness.appendLocalNostrMessage).toHaveBeenCalledOnce();
    expect(enqueueOutboxMock).not.toHaveBeenCalled();
    expect(harness.setChatDraft).not.toHaveBeenCalled();
    expect(harness.setReplyContext).not.toHaveBeenCalled();

    await act(async () => {
      resolveStored({ ok: true });
      expect(await sending).toBe("enqueued");
    });
    expect(enqueueOutboxMock).toHaveBeenCalledOnce();
    expect(harness.setChatDraft).toHaveBeenCalledWith("");
    await act(async () => harness.root.unmount());
  });

  it("keeps the draft and does not send when storing the message fails", async () => {
    const harness = await setup();
    harness.appendLocalNostrMessage.mockReturnValue({
      id: "pending-message",
      written: Promise.resolve({ ok: false, error: "storage full" }),
    });
    await act(async () => {
      expect(await harness.getSend()?.()).toBe("failed");
    });

    expect(enqueueOutboxMock).not.toHaveBeenCalled();
    expect(harness.setChatDraft).not.toHaveBeenCalled();
    expect(harness.setReplyContext).not.toHaveBeenCalled();
    expect(harness.setStatus).toHaveBeenCalledWith(
      expect.stringContaining("storage full"),
    );
    expect(harness.setChatSendIsBusy).toHaveBeenLastCalledWith(false);
    await act(async () => harness.root.unmount());
  });

  it("stores the message with the rumor id the outbox gives it, and writes nothing more", async () => {
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        new EnqueueReceipt({
          ...receipt(
            input.op.draft.clientId ?? ClientId.make("fallback"),
            input.ref,
          ),
          rumorId: outboxRumorId(input.op, MY_PUBKEY) ?? MESSAGE_ID,
        }),
      ),
    );
    const harness = await setup();
    await act(async () => {
      expect(await harness.getSend()?.()).toBe("enqueued");
    });

    const [enqueued] = enqueueOutboxMock.mock.calls[0] ?? [];
    if (enqueued === undefined) throw new Error("nothing enqueued");
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        rumorId: outboxRumorId(enqueued.op, MY_PUBKEY),
        status: "pending",
      }),
    );
    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    await act(async () => harness.root.unmount());
  });

  it("stamps the outbox's rumor id when it differs from the stored one", async () => {
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      ),
    );
    const harness = await setup();
    await act(async () => {
      expect(await harness.getSend()?.()).toBe("enqueued");
    });

    expect(harness.updateLocalNostrMessage).toHaveBeenCalledExactlyOnceWith(
      "pending-message",
      { rumorId: MESSAGE_ID },
    );
    await act(async () => harness.root.unmount());
  });

  it("keeps the row pending when enqueue fails", async () => {
    enqueueOutboxMock.mockResolvedValue(
      Exit.fail({ _tag: "LinkstrNotConfigured" }),
    );
    const harness = await setup();

    let sent: ChatSendOutcome | undefined;
    await act(async () => {
      sent = await harness.getSend()?.();
    });

    expect(sent).toBe("stored");
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledOnce();
    expect(harness.updateLocalNostrMessage).not.toHaveBeenCalled();
    expect(harness.setStatus).toHaveBeenCalledWith(
      expect.stringContaining("errorPrefix"),
    );
    expect(harness.setChatSendIsBusy).toHaveBeenLastCalledWith(false);

    await act(async () => harness.root.unmount());
  });
});
