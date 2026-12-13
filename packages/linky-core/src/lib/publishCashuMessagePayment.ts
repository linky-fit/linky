import * as LSTR from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { Cause, Exit, Option, Result, Schema } from "effect";
import type { ReplyContext } from "../state/messages/chat";
import type * as T from "../types/appTypes";
import { previewTokenText } from "../utils/formatting";
import { getUnknownErrorMessage } from "../utils/unknown";
import { makeLocalId } from "../utils/validation";
type SendExit<A> = Exit.Exit<A, { readonly _tag: string }>;
export type EnqueueOutbox = (
  i: EnqueueOutboxInput,
) => Promise<SendExit<LSTR.EnqueueReceipt>>;
export type SendPaymentNotice = (
  d: LSTR.PaymentNoticeDraft,
) => Promise<SendExit<LSTR.PaymentNoticeReceipt>>;
const isRumor = Schema.is(LSTR.RumorId);
const decTok = Schema.decodeUnknownResult(
  Schema.Union([LSTR.CashuTokenText, LSTR.PaymentRequestPayloadText]),
);
const reqNpub = (npub: string): LSTR.Pubkey => {
  const pk = LSTR.decodeNpub(npub);
  if (!pk) throw new Error("invalid npub");
  return pk;
};
const failMsg = (c: Cause.Cause<{ readonly _tag: string }>) =>
  Option.match(Cause.findErrorOption(c), {
    onNone: () => Cause.pretty(c),
    onSome: (e) => e._tag,
  });
export const publishCashuMessagePayment = async (p: {
  appendLocalNostrMessage: T.AppendLocalNostrMessage;
  batches: readonly {
    amount: number;
    clientId?: LSTR.ClientId;
    mint: string;
    token: string;
    unit: string | null;
  }[];
  contactId: ContactId;
  contactNpub: string;
  currentNpub: string;
  dependencies?: { makeId?: () => string; nowSec?: () => number };
  enqueueOutbox: EnqueueOutbox;
  logPayStep: (step: string, data?: T.PaymentLogData) => void;
  nostrMessagesLocal: readonly T.LocalNostrMessage[];
  paymentNoticeContext?: LSTR.PaymentNoticeContext;
  paymentNoticeOfferId?: string;
  pendingMessageId: string | null;
  recipientRelays?: readonly LSTR.RelayUrl[];
  replyContext?: ReplyContext | null;
  sendPaymentNotice: SendPaymentNotice;
  updateLocalNostrMessage: T.UpdateLocalNostrMessage;
}) => {
  const myPk = reqNpub(p.currentNpub);
  const contactPk = reqNpub(p.contactNpub);
  const mkId = p.dependencies?.makeId ?? makeLocalId;
  const now = p.dependencies?.nowSec ?? (() => Math.ceil(Date.now() / 1_000));
  const published = new Set<string>();
  const unpublished = new Set<string>();
  const publishErrors: { clientId: string; error: string; token: string }[] =
    [];
  let reused = false;
  const canReuse = Boolean(
    p.pendingMessageId &&
    p.nostrMessagesLocal.some((m) => m.id === p.pendingMessageId),
  );
  const rRaw = (p.replyContext?.replyToId ?? "").trim();
  const replyTo = isRumor(rRaw) ? rRaw : undefined;
  const rootRaw = (p.replyContext?.rootMessageId ?? "").trim();
  const root = replyTo !== undefined && isRumor(rootRaw) ? rootRaw : undefined;
  const relays = p.recipientRelays ?? [];
  for (const b of [...p.batches].reverse()) {
    const text = b.token.trim();
    p.logPayStep("plan-send-token", {
      amount: b.amount,
      mint: b.mint,
      token: previewTokenText(b.token),
    });
    const clientId = b.clientId ?? LSTR.ClientId.make(mkId());
    p.logPayStep("publish-pending", {
      clientId,
      token: previewTokenText(text),
    });
    let msgId: LSTR.RumorId | null = null;
    let err: string | null = null;
    const tok = decTok(text);
    if (Result.isFailure(tok)) {
      err = "invalid cashu token";
    } else {
      let localId = "";
      if (canReuse && !reused) {
        localId = p.pendingMessageId ?? "";
        reused = true;
        const w = await p.updateLocalNostrMessage(localId, {
          clientId,
          content: text,
          localOnly: false,
          pubkey: myPk,
          status: "pending",
          wrapId: `pending:${clientId}`,
        });
        if (!w.ok) throw new Error(w.error);
      } else {
        const rc = p.replyContext;
        const app = p.appendLocalNostrMessage({
          ...(rc?.replyToId
            ? {
                replyToContent: rc.replyToContent,
                replyToId: rc.replyToId,
                rootMessageId: (rc.rootMessageId ?? "").trim() || rc.replyToId,
              }
            : {}),
          clientId,
          contactId: p.contactId,
          content: text,
          createdAtSec: now(),
          direction: "out",
          pubkey: myPk,
          rumorId: null,
          status: "pending",
          wrapId: `pending:${clientId}`,
        });
        localId = app.id;
        const w = await app.written;
        if (!w.ok) throw new Error(w.error);
      }
      if (!localId) throw new Error("failed to persist message");
      try {
        const draft = new LSTR.TokenMessageDraft({
          to: contactPk,
          token: tok.success,
          clientId,
          ...(relays.length ? { recipientRelays: [...relays] } : {}),
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(root === undefined ? {} : { root }),
        });
        const exit = await p.enqueueOutbox({
          op: { _tag: "chat.token", draft },
          ref: LSTR.OutboxRef.make(`message:${localId}`),
        });
        if (Exit.isSuccess(exit)) {
          msgId = exit.value.rumorId;
          p.updateLocalNostrMessage(localId, {
            createdAtSec: exit.value.sentAt,
            rumorId: exit.value.rumorId,
          });
        } else err = failMsg(exit.cause);
      } catch (e) {
        err = getUnknownErrorMessage(e, "publish failed");
      }
    }
    if (msgId === null) {
      const error = err ?? "publish failed";
      p.logPayStep("publish-failed", { clientId, error });
      unpublished.add(text);
      publishErrors.push({ clientId, error, token: text });
    } else {
      p.logPayStep("publish-ok", { clientId, messageId: msgId });
      published.add(text);
    }
  }
  if (published.size > 0) {
    const clientId = LSTR.ClientId.make(mkId());
    const offerId = (p.paymentNoticeOfferId ?? "").trim();
    void (async () => {
      let anySuccess = false;
      let error: string | null = null;
      let wrapId: string | null = null;
      try {
        const exit = await p.sendPaymentNotice(
          new LSTR.PaymentNoticeDraft({
            to: contactPk,
            clientId,
            ...(p.paymentNoticeContext === undefined
              ? {}
              : { context: p.paymentNoticeContext }),
            ...(offerId ? { offerId } : {}),
          }),
        );
        if (Exit.isSuccess(exit)) {
          anySuccess = true;
          wrapId = exit.value.recipientCopy.wrapId;
        } else error = failMsg(exit.cause);
      } catch (e) {
        error = getUnknownErrorMessage(e, "publish failed");
      }
      p.logPayStep("payment-notice-publish", {
        anySuccess,
        clientId,
        error,
        wrapId,
      });
    })();
  }
  return {
    hasPendingMessages: unpublished.size > 0,
    publishErrors,
    publishedTokenTexts: [...published],
    unpublishedTokenTexts: [...unpublished],
  };
};
