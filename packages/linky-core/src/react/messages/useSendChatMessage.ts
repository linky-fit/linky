import {
  decodeNsec,
  ClientId,
  ImageMessageDraft,
  MessageText,
  OutboxRef,
  outboxRumorId,
  type OutboxOperation,
  type PrivateImage,
  type Pubkey,
  RumorId,
  sharedListingMessageText,
  TextMessageDraft,
  type SharedListing,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { currentNsecAtom } from "../../state/session/session";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { Cause, Result, Exit, Schema } from "effect";
import React from "react";
import { diag, msSince } from "../../diagnostics/diagnosticsLog";
import { reportAppLog } from "../../inspector/appLog";
import { nextFrame, nowSeconds } from "../../utils/time";
import { makeLocalId } from "../../utils/validation";
import { reportChatFailure } from "../../lib/chatFailure";
import { privateImageMessageContent } from "../../lib/privateImageMessage";
import type { ChatWrites } from "../../state/messages/chatWrites";
import type {
  AppendLocalNostrMessage,
  ContactIdentityRowLike,
  UpdateLocalNostrMessage,
} from "../../types/appTypes";
import type { ReplyContext } from "../../state/messages/chat";
import { contactPubkey } from "../../lib/contactIdentity";
import type { I18nKey, Translate } from "../../i18n/index";
import type { PickedFile } from "../../lib/privateImageUpload";
import { browserReportsOffline } from "../../utils/browserState";

const isRumorId = Schema.is(RumorId);
const decodeMessageText = Schema.decodeUnknownResult(MessageText);

export type { ReplyContext };

/** Sending images: the app's checks on a file, and its encrypted upload. */
export interface ChatPrivateImages<F extends PickedFile = File> {
  readonly rejectionOf: (file: F) => I18nKey | null;
  readonly upload: (
    file: F,
    auth: { readonly privateKey: Uint8Array },
  ) => Promise<PrivateImage>;
}

interface SendChatMessageOptions<F extends PickedFile> {
  clearDraft?: boolean;
  clearReplyContext?: boolean;
  imageFile?: F | null;
  replyContext?: ReplyContext | null;
  text?: string;
}

interface UseSendChatMessageParams<
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
  F extends PickedFile,
> {
  appendLocalNostrMessage: AppendLocalNostrMessage;
  /** Sent with the draft, under it as the note; never with an image or a given `text`. */
  attachedListing: SharedListing | null;
  chatDraft: string;
  clearAttachedListing: () => void;
  chatSendIsBusy: boolean;
  currentPubkey: Pubkey | null;
  route: TRoute;
  replyContext: ReplyContext | null;
  /** The reply context as just set, which the rendered one may lag behind. */
  readReplyContext: () => ReplyContext | null;
  selectedContact: TContact | null;
  setReplyContext: React.Dispatch<React.SetStateAction<ReplyContext | null>>;
  setChatDraft: React.Dispatch<React.SetStateAction<string>>;
  setChatSendIsBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  t: Translate;
  takeBackMessage: ChatWrites["takeBackMessage"];
  triggerChatScrollToBottom: (messageId?: string) => void;
  updateLocalNostrMessage: UpdateLocalNostrMessage;
  /** Null where images cannot be sent; an image send then fails. */
  privateImages: ChatPrivateImages<F> | null;
  /** Records a message the outbox took, e.g. in the push debug log. */
  reportEnqueued?:
    | ((enqueued: { clientId: ClientId; rumorId: RumorId }) => void)
    | undefined;
}

/** `failed`: nothing is on its way, and the draft and the reply are back in the composer. */
export type ChatSendOutcome = "enqueued" | "failed";

export const useSendChatMessage = <
  TRoute extends { kind: string },
  TContact extends ContactIdentityRowLike,
  F extends PickedFile = File,
>({
  appendLocalNostrMessage,
  attachedListing,
  chatDraft,
  chatSendIsBusy,
  clearAttachedListing,
  currentPubkey,
  route,
  replyContext,
  readReplyContext,
  selectedContact,
  setReplyContext,
  setChatDraft,
  setChatSendIsBusy,
  setStatus,
  t,
  takeBackMessage,
  triggerChatScrollToBottom,
  updateLocalNostrMessage,
  privateImages,
  reportEnqueued,
}: UseSendChatMessageParams<TRoute, TContact, F>) => {
  const nsec = useAtomValue(currentNsecAtom);
  const { enqueueOutbox, fetchPeerPreferences } = useLinkstrCommands();

  return React.useCallback(
    async (options?: SendChatMessageOptions<F>): Promise<ChatSendOutcome> => {
      if (
        route.kind !== "chat" &&
        route.kind !== "contactPay" &&
        route.kind !== "bankPaymentOffer"
      )
        return "failed";
      if (!selectedContact) return "failed";

      const imageFile = options?.imageFile ?? null;
      const sharedListing =
        imageFile || options?.text !== undefined ? null : attachedListing;
      const note = (options?.text ?? chatDraft).trim();
      const text = sharedListing
        ? sharedListingMessageText(sharedListing, note)
        : note;
      if (!text && !imageFile) return "failed";

      if (!currentPubkey) {
        setStatus(t("profileMissingNpub"));
        return "failed";
      }

      if (chatSendIsBusy) return "failed";

      if (imageFile && !privateImages) return "failed";
      const rejectionKey =
        imageFile && privateImages
          ? privateImages.rejectionOf(imageFile)
          : null;
      if (rejectionKey) {
        setStatus(t(rejectionKey));
        return "failed";
      }

      setChatSendIsBusy(true);
      const startedAt = performance.now();
      diag("send.start", { contact: String(selectedContact.id) });

      const activeReplyContext =
        options?.replyContext ?? readReplyContext() ?? replyContext ?? null;
      const activeReplyToId = (activeReplyContext?.replyToId ?? "").trim();
      const clearDraft = options?.clearDraft !== false;
      const clearReply =
        (options?.clearReplyContext ?? clearDraft) && activeReplyToId !== "";
      // The draft and the reply leave the composer at the tap and come back unless the outbox takes the message; whatever was typed or picked since stays.
      let draftTaken = false;
      let replyTaken = false;
      if (clearDraft)
        setChatDraft((current) => {
          draftTaken = chatDraft !== "" && current === chatDraft;
          return draftTaken ? "" : current;
        });
      if (clearReply)
        setReplyContext((previous) => {
          replyTaken = (previous?.replyToId ?? "").trim() === activeReplyToId;
          return replyTaken ? null : previous;
        });
      const giveBack = () => {
        if (clearDraft)
          setChatDraft((current) => {
            if (!draftTaken) return current;
            return current.trim() ? `${chatDraft}\n${current}` : chatDraft;
          });
        if (clearReply)
          setReplyContext((previous) =>
            replyTaken && previous === null ? activeReplyContext : previous,
          );
      };
      let stored = false;
      let enqueued = false;
      let appendedRumorId: RumorId | null = null;

      try {
        // The emptied composer paints and starts its animations before the send's work takes the thread.
        if (draftTaken || replyTaken) await nextFrame();
        const contactPubHex = contactPubkey(selectedContact);
        if (!contactPubHex) {
          setStatus(t("chatMissingContactNpub"));
          return "failed";
        }

        const privBytes = imageFile && nsec ? decodeNsec(nsec) : null;
        if (imageFile && !privBytes) {
          setStatus(t("signerLocalKeyRequired"));
          return "failed";
        }

        const clientId = ClientId.make(makeLocalId());
        const image =
          imageFile && privateImages && privBytes
            ? await privateImages.upload(imageFile, { privateKey: privBytes })
            : null;
        const messageContent = image ? privateImageMessageContent(image) : text;
        const replyTo = isRumorId(activeReplyToId)
          ? activeReplyToId
          : undefined;
        const rootId =
          (activeReplyContext?.rootMessageId ?? "").trim() || replyTo;
        const root =
          replyTo !== undefined && isRumorId(rootId) ? rootId : undefined;
        const createdAtSec = UnixSeconds.make(nowSeconds());

        let draft: TextMessageDraft | ImageMessageDraft;
        if (image) {
          draft = new ImageMessageDraft({
            to: contactPubHex,
            image,
            clientId,
            sentAt: createdAtSec,
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(root === undefined ? {} : { root }),
          });
        } else {
          const content = decodeMessageText(text);
          if (Result.isFailure(content)) {
            throw new Error("invalid message text");
          }
          draft = new TextMessageDraft({
            to: contactPubHex,
            content: content.success,
            clientId,
            sentAt: createdAtSec,
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(root === undefined ? {} : { root }),
          });
        }

        const op: OutboxOperation =
          draft instanceof ImageMessageDraft
            ? { _tag: "chat.image", draft }
            : { _tag: "chat.text", draft };
        const rumorId = outboxRumorId(op, currentPubkey);
        appendedRumorId = rumorId;
        const appended = appendLocalNostrMessage({
          contactId: String(selectedContact.id),
          direction: "out",
          content: messageContent,
          wrapId: `pending:${clientId}`,
          rumorId,
          pubkey: currentPubkey,
          createdAtSec,
          status: "pending",
          clientId,
          ...(activeReplyContext?.replyToId
            ? {
                replyToId: activeReplyContext.replyToId,
                replyToContent: activeReplyContext.replyToContent,
                rootMessageId:
                  (activeReplyContext.rootMessageId ?? "").trim() ||
                  activeReplyContext.replyToId,
              }
            : {}),
        });
        const pendingId = appended.id;
        if (!pendingId) throw new Error("failed to persist message");
        const sendStage = (stage: string, fields = {}) =>
          diag(`send.${stage}`, {
            client: clientId,
            message: pendingId,
            ms: msSince(startedAt),
            ...fields,
          });
        sendStage("appended", { image: image !== null });
        triggerChatScrollToBottom(pendingId);
        const written = await appended.written;
        sendStage("localWritten", { ok: written.ok });
        if (!written.ok) throw new Error(written.error);
        stored = true;
        // The outbox gift-wraps on this thread; the emptied composer and the new message paint first.
        await nextFrame();
        const enqueueStartedAt = performance.now();

        const exit = await enqueueOutbox({
          op,
          ref: OutboxRef.make(`message:${pendingId}`),
        });
        sendStage("enqueued", {
          enqueueMs: msSince(enqueueStartedAt),
          ok: Exit.isSuccess(exit),
          rumor: Exit.isSuccess(exit) ? exit.value.rumorId : null,
        });
        if (Exit.isFailure(exit)) throw Cause.squash(exit.cause);
        enqueued = true;
        if (sharedListing) clearAttachedListing();

        if (!browserReportsOffline())
          void fetchPeerPreferences(contactPubHex).then((result) => {
            if (Exit.isSuccess(result) && !result.value.dmRelays.length)
              setStatus(t("noDmInbox"));
          });
        if (exit.value.rumorId !== rumorId)
          updateLocalNostrMessage(pendingId, { rumorId: exit.value.rumorId });
        if (sharedListing) {
          reportAppLog({
            tag: "listings.sharedSent",
            summary: `Shared listing sent: ${sharedListing.listing.side}`,
            links: {
              contact: String(selectedContact.id),
              message: pendingId,
              pubkey: sharedListing.author,
              rumor: exit.value.rumorId,
            },
            payload: {
              hasImage: sharedListing.listing.image !== undefined,
              hasNote: note !== "",
              listingId: sharedListing.listing.id,
            },
          });
        }

        reportEnqueued?.({ clientId, rumorId: exit.value.rumorId });

        if (browserReportsOffline()) {
          setStatus(t("chatQueued"));
        }
        return "enqueued";
      } catch (e) {
        if (enqueued) throw e;
        const takenBack =
          appendedRumorId === null ||
          (await takeBackMessage(appendedRumorId)).ok;
        const fallback =
          stored && !takenBack ? "chatSendLeftPending" : "chatSendFailed";
        setStatus(
          t(
            reportChatFailure("send", e, fallback, {
              contact: String(selectedContact.id),
              ...(appendedRumorId === null ? {} : { rumor: appendedRumorId }),
            }),
          ),
        );
        return "failed";
      } finally {
        if (!enqueued) giveBack();
        setChatSendIsBusy(false);
      }
    },
    [
      appendLocalNostrMessage,
      attachedListing,
      chatDraft,
      chatSendIsBusy,
      clearAttachedListing,
      currentPubkey,
      nsec,
      readReplyContext,
      replyContext,
      route.kind,
      selectedContact,
      enqueueOutbox,
      fetchPeerPreferences,
      setReplyContext,
      setChatDraft,
      setChatSendIsBusy,
      setStatus,
      t,
      takeBackMessage,
      triggerChatScrollToBottom,
      updateLocalNostrMessage,
      privateImages,
      reportEnqueued,
    ],
  );
};
