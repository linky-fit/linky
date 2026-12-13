import {
  CashuTokenText,
  ClientId,
  decodeNpub,
  OutboxRef,
  PaymentNoticeDraft,
  PaymentRequestPayloadText,
  Pubkey,
  RumorId,
  TokenMessageDraft,
} from "@linky-fit/linkstr";
import type {
  EnqueueReceipt,
  PaymentNoticeContext,
  PaymentNoticeReceipt,
  RelayUrl,
} from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import { Cause, Result, Exit, Option, Schema } from "effect";
import type { ContactId } from "@linky-fit/linksync";
import { previewTokenText } from "../utils/formatting";
import { getUnknownErrorMessage } from "../utils/unknown";
import { makeLocalId } from "../utils/validation";
import type {
  AppendLocalNostrMessage,
  LocalNostrMessage,
  PaymentLogData,
  UpdateLocalNostrMessage,
} from "../types/appTypes";
import type { ReplyContext } from "../state/messages/chat";
import type {
  CashuMessagePaymentPublishingOutcome,
  CashuMessagePaymentSendBatch,
} from "./cashuMessagePaymentTypes";

type SendExit<A> = Exit.Exit<A, { readonly _tag: string }>;

export type EnqueueOutbox = (
  input: EnqueueOutboxInput,
) => Promise<SendExit<EnqueueReceipt>>;

export type SendPaymentNotice = (
  draft: PaymentNoticeDraft,
) => Promise<SendExit<PaymentNoticeReceipt>>;

interface PublishCashuMessagePaymentDependencies {
  makeId?: () => string;
  nowSec?: () => number;
}

interface PublishCashuMessagePaymentArgs {
  appendLocalNostrMessage: AppendLocalNostrMessage;
  batches: readonly CashuMessagePaymentSendBatch[];
  contactId: ContactId;
  contactNpub: string;
  currentNpub: string;
  dependencies?: PublishCashuMessagePaymentDependencies;
  enqueueOutbox: EnqueueOutbox;
  logPayStep: (step: string, data?: PaymentLogData) => void;
  nostrMessagesLocal: readonly LocalNostrMessage[];
  paymentNoticeContext?: PaymentNoticeContext;
  paymentNoticeOfferId?: string;
  pendingMessageId: string | null;
  /** Discovery hints from a NUT-18 payment request. */
  recipientRelays?: readonly RelayUrl[];
  replyContext?: ReplyContext | null;
  sendPaymentNotice: SendPaymentNotice;
  updateLocalNostrMessage: UpdateLocalNostrMessage;
}

const isRumorId = Schema.is(RumorId);
const decodeTokenMessageText = Schema.decodeUnknownResult(
  Schema.Union([CashuTokenText, PaymentRequestPayloadText]),
);

const decodeRequiredNpub = (npub: string): Pubkey => {
  const pubkey = decodeNpub(npub);
  if (!pubkey) throw new Error("invalid npub");
  return pubkey;
};

const failureMessage = (
  cause: Cause.Cause<{ readonly _tag: string }>,
): string =>
  Option.match(Cause.findErrorOption(cause), {
    onNone: () => Cause.pretty(cause),
    onSome: (failure) => failure._tag,
  });

const publishPaymentNotice = async ({
  contactPublicKey,
  clientId,
  logPayStep,
  paymentNoticeContext,
  offerId,
  sendPaymentNotice,
}: {
  contactPublicKey: Pubkey;
  clientId: ClientId;
  logPayStep: (step: string, data?: PaymentLogData) => void;
  paymentNoticeContext: PaymentNoticeContext | undefined;
  offerId: string;
  sendPaymentNotice: SendPaymentNotice;
}): Promise<void> => {
  let anySuccess = false;
  let error: string | null = null;
  let wrapId: string | null = null;
  try {
    const exit = await sendPaymentNotice(
      new PaymentNoticeDraft({
        to: contactPublicKey,
        clientId,
        ...(paymentNoticeContext === undefined
          ? {}
          : { context: paymentNoticeContext }),
        ...(offerId === "" ? {} : { offerId }),
      }),
    );
    if (Exit.isSuccess(exit)) {
      anySuccess = true;
      wrapId = exit.value.recipientCopy.wrapId;
    } else {
      error = failureMessage(exit.cause);
    }
  } catch (caught) {
    error = getUnknownErrorMessage(caught, "publish failed");
  }
  logPayStep("payment-notice-publish", { anySuccess, clientId, error, wrapId });
};

export const publishCashuMessagePayment = async ({
  appendLocalNostrMessage,
  batches,
  contactId,
  contactNpub,
  currentNpub,
  dependencies,
  enqueueOutbox,
  logPayStep,
  nostrMessagesLocal,
  paymentNoticeContext,
  paymentNoticeOfferId,
  pendingMessageId,
  recipientRelays = [],
  replyContext,
  sendPaymentNotice,
  updateLocalNostrMessage,
}: PublishCashuMessagePaymentArgs): Promise<CashuMessagePaymentPublishingOutcome> => {
  const myPublicKey = decodeRequiredNpub(currentNpub);
  const contactPublicKey = decodeRequiredNpub(contactNpub);

  const createId = dependencies?.makeId ?? makeLocalId;
  const nowSec = dependencies?.nowSec ?? (() => Math.ceil(Date.now() / 1_000));

  const publishedTokenTexts = new Set<string>();
  const unpublishedTokenTexts = new Set<string>();
  const publishErrors: CashuMessagePaymentPublishingOutcome["publishErrors"] =
    [];
  let reusedPendingMessage = false;
  let publishedAnyTokenMessage = false;

  const canReusePendingMessage = Boolean(
    pendingMessageId &&
    nostrMessagesLocal.some((message) => message.id === pendingMessageId),
  );

  const replyToRaw = (replyContext?.replyToId ?? "").trim();
  const replyTo = isRumorId(replyToRaw) ? replyToRaw : undefined;
  const rootRaw = (replyContext?.rootMessageId ?? "").trim();
  const root =
    replyTo !== undefined && isRumorId(rootRaw) ? rootRaw : undefined;

  for (const batch of [...batches].reverse()) {
    const messageText = batch.token.trim();
    logPayStep("plan-send-token", {
      amount: batch.amount,
      mint: batch.mint,
      token: previewTokenText(batch.token),
    });

    const clientId = batch.clientId ?? ClientId.make(createId());
    logPayStep("publish-pending", {
      clientId,
      token: previewTokenText(messageText),
    });

    let localMessageId = "";
    let messageId: RumorId | null = null;
    let sendError: string | null = null;
    const token = decodeTokenMessageText(messageText);
    if (Result.isFailure(token)) {
      sendError = "invalid cashu token";
    } else {
      if (canReusePendingMessage && !reusedPendingMessage) {
        localMessageId = pendingMessageId ?? "";
        reusedPendingMessage = true;
        const written = await updateLocalNostrMessage(localMessageId, {
          clientId,
          content: messageText,
          localOnly: false,
          pubkey: myPublicKey,
          status: "pending",
          wrapId: `pending:${clientId}`,
        });
        if (!written.ok) throw new Error(written.error);
      } else {
        const appended = appendLocalNostrMessage({
          ...(replyContext?.replyToId
            ? {
                replyToContent: replyContext.replyToContent,
                replyToId: replyContext.replyToId,
                rootMessageId:
                  (replyContext.rootMessageId ?? "").trim() ||
                  replyContext.replyToId,
              }
            : {}),
          clientId,
          contactId: contactId,
          content: messageText,
          createdAtSec: nowSec(),
          direction: "out",
          pubkey: myPublicKey,
          rumorId: null,
          status: "pending",
          wrapId: `pending:${clientId}`,
        });
        localMessageId = appended.id;
        const written = await appended.written;
        if (!written.ok) throw new Error(written.error);
      }
      if (!localMessageId) throw new Error("failed to persist message");

      try {
        const draft = new TokenMessageDraft({
          to: contactPublicKey,
          token: token.success,
          clientId,
          ...(recipientRelays.length > 0
            ? { recipientRelays: [...recipientRelays] }
            : {}),
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(root === undefined ? {} : { root }),
        });
        const exit = await enqueueOutbox({
          op: { _tag: "chat.token", draft },
          ref: OutboxRef.make(`message:${localMessageId}`),
        });
        if (Exit.isSuccess(exit)) {
          messageId = exit.value.rumorId;
          updateLocalNostrMessage(localMessageId, {
            createdAtSec: exit.value.sentAt,
            rumorId: exit.value.rumorId,
          });
        } else {
          sendError = failureMessage(exit.cause);
        }
      } catch (error) {
        sendError = getUnknownErrorMessage(error, "publish failed");
      }
    }

    if (messageId === null) {
      if (localMessageId && Schema.is(PaymentRequestPayloadText)(messageText)) {
        await updateLocalNostrMessage(localMessageId, { localOnly: true });
      }
      const error = sendError ?? "publish failed";
      logPayStep("publish-failed", { clientId, error });
      unpublishedTokenTexts.add(messageText);
      publishErrors.push({ clientId, error, token: messageText });
      continue;
    }

    logPayStep("enqueued", { clientId, messageId });
    publishedAnyTokenMessage = true;
    publishedTokenTexts.add(messageText);
  }

  // Best effort and valueless, so the payment does not wait for relays.
  if (publishedAnyTokenMessage)
    void publishPaymentNotice({
      contactPublicKey,
      clientId: ClientId.make(createId()),
      logPayStep,
      paymentNoticeContext,
      offerId: (paymentNoticeOfferId ?? "").trim(),
      sendPaymentNotice,
    });

  return {
    hasPendingMessages: unpublishedTokenTexts.size > 0,
    publishErrors,
    publishedTokenTexts: Array.from(publishedTokenTexts),
    unpublishedTokenTexts: Array.from(unpublishedTokenTexts),
  };
};
