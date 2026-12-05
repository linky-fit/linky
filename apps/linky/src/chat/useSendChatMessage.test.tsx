import {
  ClientId,
  EnqueueReceipt,
  ImageMessageDraft,
  Listing,
  ListingAmount,
  ListingCurrency,
  OutboxJobId,
  OutboxRef,
  PrivateImage,
  parseSharedListingMessage,
  Pubkey,
  RumorId,
  SharedListing,
  TextMessageDraft,
  UnixSeconds,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import { getPublicKey, nip19 } from "nostr-tools";
import React, { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSecretKey } from "@linky-fit/linky-core/testing/nostrKeys";
import { renderIntoDocument } from "../../test/renderIntoDocument";
import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { serializePrivateImageMessage } from "@linky-fit/linky-core/lib/privateImageMessage";
import {
  NO_WRITE,
  type WriteOutcome,
} from "@linky-fit/linky-core/lib/storeWrite";
import type {
  AppendLocalNostrMessage,
  ContactIdentityRowLike,
  UpdateLocalNostrMessage,
} from "@linky-fit/linky-core/types/appTypes";
import type {
  ChatSendOutcome,
  ReplyContext,
} from "@linky-fit/linky-core/react/messages/useSendChatMessage";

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
const MY_PUBKEY = getPublicKey(MY_PRIVATE_KEY);
const CONTACT_PUBKEY = getPublicKey(CONTACT_PRIVATE_KEY);
const CURRENT_NSEC = nip19.nsecEncode(MY_PRIVATE_KEY);
const CONTACT_NPUB = nip19.npubEncode(CONTACT_PUBKEY);
const REPLY_TO = RumorId.make("11".repeat(32));
const ROOT = RumorId.make("22".repeat(32));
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

interface SendOptions {
  clearDraft?: boolean;
  clearReplyContext?: boolean;
  imageFile?: File | null;
  replyContext?: ReplyContext | null;
  text?: string;
}

type SendChatMessage = (options?: SendOptions) => Promise<ChatSendOutcome>;

interface SetupOptions {
  attachedListing?: SharedListing;
  chatDraft?: string;
  replyContext?: ReplyContext | null;
}

const setup = async (options: SetupOptions = {}) => {
  let sendChatMessage: SendChatMessage | null = null;
  const operations: string[] = [];
  const appendLocalNostrMessage = vi.fn<AppendLocalNostrMessage>(() => {
    operations.push("append");
    return { id: "pending-message", written: NO_WRITE };
  });
  const clearAttachedListing = vi.fn();
  const setChatDraft = vi.fn();
  const setChatSendIsBusy = vi.fn();
  const setReplyContext = vi.fn();
  const setStatus = vi.fn();
  const triggerChatScrollToBottom = vi.fn();
  const updateLocalNostrMessage = vi.fn<UpdateLocalNostrMessage>(() => {
    operations.push("update");
    return NO_WRITE;
  });
  const replyContext = options.replyContext ?? null;

  const Harness = () => {
    const send = useSendChatMessage({
      appendLocalNostrMessage,
      attachedListing: options.attachedListing ?? null,
      chatDraft: options.chatDraft ?? "hello",
      chatSendIsBusy: false,
      clearAttachedListing,
      currentNsec: CURRENT_NSEC,
      route: { kind: "chat" },
      replyContext,
      readReplyContext: () => replyContext,
      selectedContact: {
        id: "contact-1",
        npub: CONTACT_NPUB,
      } satisfies ContactIdentityRowLike,
      setReplyContext,
      setChatDraft,
      setChatSendIsBusy,
      setStatus,
      t: (key) => key,
      triggerChatScrollToBottom,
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
    clearAttachedListing,
    getSend: () => sendChatMessage,
    operations,
    root,
    setChatDraft,
    setChatSendIsBusy,
    setReplyContext,
    setStatus,
    triggerChatScrollToBottom,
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

  it("enqueues text with reply context and stores receipt fields", async () => {
    const harness = await setup({
      replyContext: {
        replyToContent: "parent",
        replyToId: REPLY_TO,
        rootMessageId: ROOT,
      },
    });
    enqueueOutboxMock.mockImplementation(async (input) => {
      harness.operations.push("enqueue");
      return Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      );
    });

    await act(async () => {
      await harness.getSend()?.();
    });

    const input = enqueueOutboxMock.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      op: { _tag: "chat.text" },
      ref: "message:pending-message",
    });
    const draft = input?.op._tag === "chat.text" ? input.op.draft : undefined;
    expect(draft).toBeInstanceOf(TextMessageDraft);
    expect(draft).toMatchObject({
      to: CONTACT_PUBKEY,
      content: "hello",
      replyTo: REPLY_TO,
      root: ROOT,
    });
    expect(draft?.clientId).toBeTruthy();
    expect(draft?.sentAt).toBeTruthy();
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: draft?.clientId,
        content: "hello",
        createdAtSec: draft?.sentAt,
        pubkey: MY_PUBKEY,
        replyToId: REPLY_TO,
        rootMessageId: ROOT,
        rumorId: null,
        status: "pending",
        wrapId: `pending:${String(draft?.clientId)}`,
      }),
    );
    expect(harness.triggerChatScrollToBottom).toHaveBeenCalledWith(
      "pending-message",
    );
    expect(harness.updateLocalNostrMessage).toHaveBeenCalledWith(
      "pending-message",
      { rumorId: MESSAGE_ID },
    );
    expect(harness.operations).toEqual(["append", "enqueue", "update"]);
    expect(harness.setChatDraft).toHaveBeenCalledWith("");
    expect(harness.setChatSendIsBusy).toHaveBeenNthCalledWith(1, true);
    expect(harness.setChatSendIsBusy).toHaveBeenLastCalledWith(false);

    await act(async () => harness.root.unmount());
  });

  it("sends an uploaded image draft as a reply while keeping the text draft", async () => {
    const uploaded = {
      encryptedSha256: "44".repeat(32),
      encryptedSize: 128,
      encryptionAlgorithm: "aes-gcm",
      fileType: "image/jpeg",
      height: 480,
      key: "55".repeat(32),
      nonce: "66".repeat(12),
      originalSha256: "77".repeat(32),
      storageEncoding: "base64",
      url: "https://blossom.example/image",
      width: 640,
    } as const;
    const image: PrivateImageMessagePayload = {
      ...uploaded,
      type: "linky.private_image.v1",
    };
    const compactContent = serializePrivateImageMessage(image);
    uploadPrivateImageMock.mockResolvedValue(new PrivateImage(uploaded));
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      ),
    );
    const harness = await setup({
      chatDraft: "caption ignored",
      replyContext: {
        replyToContent: "parent",
        replyToId: REPLY_TO,
        rootMessageId: ROOT,
      },
    });
    const file = new File(["image"], "photo.jpg", { type: "image/jpeg" });

    let sent: ChatSendOutcome | undefined;
    await act(async () => {
      sent = await harness.getSend()?.({
        clearDraft: false,
        clearReplyContext: true,
        imageFile: file,
      });
    });

    expect(sent).toBe("enqueued");
    const input = enqueueOutboxMock.mock.calls[0]?.[0];
    expect(input).toMatchObject({
      op: { _tag: "chat.image" },
      ref: "message:pending-message",
    });
    const draft = input?.op._tag === "chat.image" ? input.op.draft : undefined;
    expect(draft).toBeInstanceOf(ImageMessageDraft);
    expect(draft?.to).toBe(CONTACT_PUBKEY);
    expect(draft).toMatchObject({ replyTo: REPLY_TO, root: ROOT });
    expect(harness.setChatDraft).not.toHaveBeenCalled();
    expect(harness.setReplyContext).toHaveBeenCalledOnce();
    expect(draft?.image).toMatchObject({
      encryptedSha256: image.encryptedSha256,
      encryptedSize: image.encryptedSize,
      fileType: image.fileType,
      url: image.url,
    });
    expect(draft?.image).not.toHaveProperty("type");
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        content: compactContent,
        rumorId: null,
      }),
    );
    expect(harness.updateLocalNostrMessage).toHaveBeenCalledWith(
      "pending-message",
      { rumorId: MESSAGE_ID },
    );

    await act(async () => harness.root.unmount());
  });

  it("sends an attached listing under the note, replying like any message, and detaches it", async () => {
    const shared = new SharedListing({
      author: Pubkey.make(CONTACT_PUBKEY),
      listing: new Listing({
        id: "eggs",
        side: "offer",
        title: "Garden eggs",
        amount: ListingAmount.make("90"),
        currency: ListingCurrency.make("CZK"),
        unit: "per 10",
      }),
    });
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      ),
    );
    const harness = await setup({
      attachedListing: shared,
      chatDraft: "",
      replyContext: {
        replyToContent: "parent",
        replyToId: REPLY_TO,
        rootMessageId: ROOT,
      },
    });

    await act(async () => {
      expect(await harness.getSend()?.()).toBe("enqueued");
    });

    const input = enqueueOutboxMock.mock.calls[0]?.[0];
    const draft = input?.op._tag === "chat.text" ? input.op.draft : undefined;
    expect(parseSharedListingMessage(draft?.content ?? "")).toEqual({
      note: "",
      shared,
    });
    expect(draft?.replyTo).toBe(REPLY_TO);
    expect(harness.appendLocalNostrMessage).toHaveBeenCalledWith(
      expect.objectContaining({ content: draft?.content }),
    );
    expect(harness.clearAttachedListing).toHaveBeenCalledOnce();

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

  it("enqueues offline and shows the queued status", async () => {
    vi.spyOn(window.navigator, "onLine", "get").mockReturnValue(false);
    const harness = await setup();
    enqueueOutboxMock.mockImplementation(async (input) =>
      Exit.succeed(
        receipt(
          input.op.draft.clientId ?? ClientId.make("fallback"),
          input.ref,
        ),
      ),
    );

    await act(async () => {
      await harness.getSend()?.();
    });

    expect(harness.appendLocalNostrMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        clientId: expect.any(String),
        content: "hello",
        createdAtSec: expect.any(Number),
        rumorId: null,
        status: "pending",
      }),
    );
    expect(enqueueOutboxMock).toHaveBeenCalledWith(
      expect.objectContaining({ ref: "message:pending-message" }),
    );
    expect(harness.updateLocalNostrMessage).toHaveBeenCalledWith(
      "pending-message",
      { rumorId: MESSAGE_ID },
    );
    expect(harness.setStatus).toHaveBeenCalledWith("chatQueued");

    await act(async () => harness.root.unmount());
  });
});
