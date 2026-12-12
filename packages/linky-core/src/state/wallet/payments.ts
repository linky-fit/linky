import * as L from "@linky-fit/linkshu";
import * as N from "@linky-fit/linkstr";
import {
  linkstrCommands,
  type LinkstrCommands,
} from "@linky-fit/linkstr-react";
import * as S from "@linky-fit/linksync";
import { Array as Arr, Predicate, Result } from "effect";
import { reportCashuSendForgotten as reportForgotten } from "../../lib/cashuSendInspector";
import * as Lnurl from "../../lib/lnurlPay";
import { getMintFeePpk } from "../../lib/mintInfoHelpers";
import { isSpellingOf } from "../../lib/mintSpelling";
import * as PI from "../../lib/paymentRequestInspector";
import type { CashuPaymentRequestMessageInfo as PayReqInfo } from "../../lib/paymentRequestMessage";
import { publishCashuMessagePayment } from "../../lib/publishCashuMessagePayment";
import { requestMintUrls } from "../../lib/requestMintUrls";
import { visibleWalletBalances } from "../../lib/testMintGate";
import type * as T from "../../types/appTypes";
import type { JsonValue } from "../../types/json";
import { normalizeMintUrl } from "../../utils/mint";
import { getUnknownErrorMessage } from "../../utils/unknown";
import * as LC from "../linkshu/commands";
import type { ReplyContext } from "../messages/chat";
import { chatWritesAtom, type ChatWrites } from "../messages/chatWrites";
import { logApp, mapAsync3, platformAtom, tag } from "../platform";
import { currentNpubAtom, currentNsecAtom } from "../session/session";
import { allowTestMintsAtom } from "../session/settings";
import { defaultMintAtom } from "./defaultMint";
import { mintInfoByUrlAtom, mintInfoDedupedAtom } from "./mintInfo";
import * as MR from "./mintReachability";
import { planDefaultMintMove } from "./moveFunds";
import {
  runExclusiveOrBusy as runExcl,
  walletOpsAtom,
  type WalletOps,
} from "./opQueue";
import * as PL from "./paymentLog";
import * as PR from "./paymentRequestPlan";
type Ro<A> = Readonly<A>;
export type FundsCheck =
  | { readonly _tag: "Covered" }
  | { readonly _tag: "Insufficient" }
  | Ro<{
      _tag: "NeedsMintMove";
      fromMint: L.MintUrl;
      toMint: L.MintUrl;
      amountSat: number;
    }>;
type Shortfall = Exclude<FundsCheck, { readonly _tag: "Covered" }>;
type Failed = Ro<{ _tag: "Failed"; detail: string }>;
type NetErr = Ro<{ _tag: "NetworkError" }>;
type SendOpts = Ro<{ onSending?: () => void }>;
export type PayInvoiceOutcome =
  | Ro<{ _tag: "Paid"; receipt: L.MeltReceipt }>
  | Ro<{ _tag: "Pending"; pending: L.PaymentPending }>
  | Shortfall
  | Ro<{ _tag: "Busy" | "Invalid" }>
  | Failed
  | NetErr;
export type ContactPayment = Ro<{
  amountSat: number;
  contact: T.ContactRowLike;
  logCompletedOnly?: boolean;
  memo?: string | null;
  paymentNoticeContext?: N.PaymentNoticeContext;
  paymentNoticeOfferId?: string;
  isPaymentAuthorized?: () => boolean;
  replyContext?: ReplyContext | null;
}>;
export type PaymentRequestQuote =
  | Ro<{
      _tag: "Direct";
      amount: number;
      fee: number;
      mint: L.MintUrl;
      methodFee: number;
    }>
  | Ro<{
      _tag: "Lightning";
      amount: number;
      fee: number;
      sourceMint: L.MintUrl;
      targetMint: string;
      addsMint: boolean;
      moveAmount: number;
    }>;
export type QuotePaymentRequestOutcome =
  | PaymentRequestQuote
  | Shortfall
  | Ro<{ _tag: "LockingUnsupported" }>
  | Failed
  | NetErr;
export type LightningInvoiceQuote = Ro<{
  _tag: "Quoted";
  amount: number;
  fee: number;
  mint: L.MintUrl;
  quoteId: L.QuoteId;
  maxTotal: L.Amount;
}>;
export type QuoteLightningInvoiceOutcome =
  | LightningInvoiceQuote
  | Ro<{ _tag: "Invalid" | "Insufficient" }>
  | Failed
  | NetErr;
export type PayInvoiceOptions = SendOpts &
  Ro<{
    amountSat?: number | undefined;
    quote?: LightningInvoiceQuote | undefined;
  }>;
export type PaymentsDeps = Ro<{
  allowHttpPost: boolean;
  allowTestMints: boolean;
  chat: Pick<
    ChatWrites,
    "appendLocalNostrMessage" | "latestMessages" | "updateLocalNostrMessage"
  >;
  defaultMint: string | null;
  currentNpub: string | null;
  currentNsec: string | null;
  isOnline: () => boolean;
  linkshu: Pick<
    LC.LinkshuCommands,
    | "autoswapCashu"
    | "cashuTransferLifecycle"
    | "estimateAutoswapCashu"
    | "fetchMintInfo"
    | "meltCashuInvoice"
    | "quoteCashuMelt"
    | "readWalletBalances"
    | "sendCashuToken"
  >;
  linkstr: Pick<LinkstrCommands, "enqueueOutbox" | "sendPaymentNotice">;
  logPaymentEvent: PL.PaymentLog["logPaymentEvent"];
  lnurlProxyOrigin: string | null;
  mainMintUrl: string;
  mintFeePpk: (mint: string) => number | null;
  mintReachability: MR.MintReachability;
  ops: Pick<WalletOps, "runExclusiveTask">;
  userMints: () => ReadonlyArray<string>;
}>;
const NET: NetErr = tag("NetworkError");
const INS = tag("Insufficient");
const isTag = Predicate.isTagged;
const isOk = Result.isSuccess;
const isFail = Result.isFailure;
const nonEmpty = Arr.isReadonlyArrayNonEmpty;
const errOf = PL.describeCashuError;
const errMsg = (e: unknown) => getUnknownErrorMessage(e, "unknown");
const isUnr = (e: unknown) => isTag(e, "MintUnreachable");
const isUnrRes = <A>(r: Result.Result<A, unknown>) =>
  isFail(r) && isUnr(r.failure);
const catchF = <A, E>(p: Promise<Result.Result<A, E>>) =>
  p.catch((e: unknown) => Result.fail<E | unknown>(e));
const postFail = (
  o: Exclude<L.PostPaymentRequestPayloadOutcome, { _tag: "Delivered" }>,
) =>
  o._tag === "HttpError"
    ? `Payment request POST ${o.status}`
    : o._tag === "NetworkError"
      ? o.detail
      : "Payment request POST url is not https";
const invAmt = (
  p: { readonly amountSat: number | null } | null,
  entered: number | undefined,
) =>
  p?.amountSat != null
    ? { amountSat: p.amountSat, amountless: false }
    : {
        amountSat:
          entered !== undefined && Number.isSafeInteger(entered) && entered > 0
            ? entered
            : null,
        amountless: true,
      };
const lnurlDetails = (
  lightningAddress: string | null,
  lightningInvoice: string,
  a: L.LnurlPaySuccessAction | null,
): Record<string, JsonValue> => {
  const out: Record<string, JsonValue> = { lightningAddress, lightningInvoice };
  if (a?.tag === "message") out.lnurlSuccessMessage = a.message;
  if (a?.tag === "url") {
    out.lnurlSuccessUrl = a.url;
    if (a.description) out.lnurlSuccessUrlDescription = a.description;
  }
  return out;
};
const opTx = S.transactionIdForOperation;
const quoteTx = S.transactionIdForQuote;
export const makePaymentsCommands = (d: PaymentsDeps) => {
  const { linkshu: ls, logPaymentEvent: logEv, ops, isOnline: online } = d;
  const lc = ls.cashuTransferLifecycle;
  const fetchLn = Lnurl.makeLnurlInvoiceFetcher(d.lnurlProxyOrigin);
  const bals = async () =>
    visibleWalletBalances(await ls.readWalletBalances(), d.allowTestMints);
  const isNet = (e: unknown) => !online() || isUnr(e);
  const shortfall = (cur: L.WalletBalances, amountSat: number): Shortfall => {
    const p = planDefaultMintMove(cur.perMint, d.defaultMint, d.mainMintUrl);
    return p &&
      L.mintMoveCovers({ plan: p, amount: amountSat, spendable: cur.spendable })
      ? {
          _tag: "NeedsMintMove",
          fromMint: p.fromMint,
          toMint: p.toMint,
          amountSat,
        }
      : INS;
  };
  const sendMints = (cur: L.WalletBalances, amount: number) =>
    L.rankSendMints({
      balances: cur.perMint,
      isPreferredMint: isSpellingOf(d.defaultMint),
      amount,
    });
  const atMints = <A>(
    mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
    fn: (m: L.MintUrl) => Promise<A>,
    unr: (o: A) => boolean,
  ) => MR.attemptAtMints(mints, d.mintReachability, online, fn, unr);
  const logOut = (
    txId: T.LoggedPaymentEventParams["transactionId"],
    amount: number,
    mint: string,
    method: T.PaymentMethod,
    phase: T.PaymentPhase,
    ex?: PL.TxExtra,
  ) => logEv(PL.txEvent(txId, amount, mint, method, phase, ex));
  const logMelt = (
    r: L.MeltReceipt,
    m: T.PaymentMethod,
    details: Record<string, JsonValue>,
    contactId: string | null,
    note: string | null,
  ) =>
    logOut(
      quoteTx("melt", r.mint, r.quoteId),
      r.paidAmount,
      r.mint,
      m,
      "complete",
      { contactId, details, fee: r.feePaid + r.swapFee, note },
    );
  const logPend = (
    p: L.PaymentPending,
    m: T.PaymentMethod,
    details: Record<string, JsonValue>,
    contactId: string | null,
    note: string | null,
  ) =>
    logOut(opTx(p.operationId), p.amount, p.mint, m, "melt", {
      contactId,
      details: { ...details, meltQuoteId: p.quoteId },
      note,
    });
  const melt = async (args: LC.MeltCashuInvoiceArgs) => {
    const o = await catchF(ls.meltCashuInvoice(args));
    if (isOk(o)) return o;
    const e = o.failure;
    return Result.fail({
      detail: errOf(e),
      pending: e instanceof L.PaymentPending ? e : null,
      network: isNet(e),
      unreachable: isUnr(e),
    });
  };
  const returnSend = (id: string) =>
    lc.returnToWallet(id).catch(() => undefined);
  const onAuthLost = async (id: string) => {
    logApp(
      "paymentRequest.authorizationLost",
      "Payment authorization changed before token delivery; returning funds",
      null,
      { operation: id },
    );
    await returnSend(id);
  };
  const sendPending = (
    mints: Arr.NonEmptyReadonlyArray<L.MintUrl>,
    mk: (
      m: L.MintUrl,
    ) => Omit<
      Parameters<LC.LinkshuCommands["sendCashuToken"]>[0],
      "mint" | "produceAs"
    >,
  ) =>
    atMints(
      mints,
      (mint) =>
        catchF(ls.sendCashuToken({ ...mk(mint), mint, produceAs: "pending" })),
      isUnrRes,
    );
  const nostrPeer = <B extends "MissingContactNpub" | "InvalidContact">(
    c: T.ContactRowLike,
    bad: B,
  ) => {
    if (!d.currentNsec || !d.currentNpub) return tag("MissingIdentity");
    const contactNpub = (c.npub ?? "").trim();
    if (!N.decodeNpub(contactNpub)) return tag(bad);
    const id = S.ContactId.fromUnknown(c.id);
    return id.ok
      ? ({
          _tag: "Nostr",
          contactId: id.value,
          contactNpub,
          currentNpub: d.currentNpub,
        } as const)
      : tag("InvalidContact");
  };
  const resolveTransport = (req: PayReqInfo, rec: T.ContactRowLike | null) => {
    if (rec !== null) return nostrPeer(rec, "InvalidContact");
    const url = (req.transportPostUrl ?? "").trim();
    if (!url) return tag("NoTransport");
    return L.isAllowedPaymentRequestPostUrl(url, { allowHttp: d.allowHttpPost })
      ? ({ _tag: "Post", url } as const)
      : tag("InsecureTransport");
  };
  const publishSend = async (
    r: L.SendReceipt,
    token: string,
    peer: { contactId: S.ContactId; contactNpub: string; currentNpub: string },
    extra: Partial<
      Pick<
        Parameters<typeof publishCashuMessagePayment>[0],
        | "paymentNoticeContext"
        | "paymentNoticeOfferId"
        | "recipientRelays"
        | "replyContext"
      >
    > = {},
  ) => {
    const pub = await publishCashuMessagePayment({
      ...peer,
      ...extra,
      appendLocalNostrMessage: d.chat.appendLocalNostrMessage,
      batches: [{ amount: r.amount, mint: r.mint, token, unit: r.unit }],
      enqueueOutbox: d.linkstr.enqueueOutbox,
      logPayStep: PL.logPayStep,
      nostrMessagesLocal: d.chat.latestMessages(),
      pendingMessageId: null,
      sendPaymentNotice: d.linkstr.sendPaymentNotice,
      updateLocalNostrMessage: d.chat.updateLocalNostrMessage,
    });
    if (!pub.hasPendingMessages)
      void lc.forget(r.operationId).then(
        () =>
          reportForgotten({
            mint: r.mint,
            reason: "message-published",
            operationId: r.operationId,
          }),
        (e: unknown) =>
          logApp(
            "cashu.sendForgetFailed",
            "Could not close a published send; it stays pending",
            { error: errMsg(e) },
            { operation: r.operationId },
          ),
      );
    return pub;
  };
  const fundsFor = async (amountSat: number): Promise<FundsCheck> => {
    const cur = await bals();
    return amountSat <= cur.spendable
      ? tag("Covered")
      : shortfall(cur, amountSat);
  };
  const quoteLightningInvoice = async (
    invoice: string,
    entered?: number,
  ): Promise<QuoteLightningInvoiceOutcome> => {
    const norm = invoice.trim();
    const { amountSat, amountless } = invAmt(
      L.getLightningInvoicePreview(norm),
      entered,
    );
    if (amountSat === null) return tag("Invalid");
    if (!online()) return NET;
    const mints = sendMints(await bals(), amountSat);
    if (!nonEmpty(mints)) return INS;
    const { mint, outcome: o } = await atMints(
      mints,
      (m) =>
        catchF(
          ls.quoteCashuMelt({
            invoice: norm,
            mint: m,
            ...(amountless ? { amountSat } : {}),
          }),
        ),
      isUnrRes,
    );
    if (isFail(o))
      return isNet(o.failure)
        ? NET
        : { _tag: "Failed", detail: errOf(o.failure) };
    const { maxTotal, quote: q } = o.success;
    return {
      _tag: "Quoted",
      amount: q.amount,
      fee: maxTotal - q.amount,
      mint,
      quoteId: q.quoteId,
      maxTotal,
    };
  };
  const payLightningInvoice = async (
    invoice: string,
    options?: PayInvoiceOptions,
  ): Promise<PayInvoiceOutcome> => {
    const norm = invoice.trim();
    if (!norm) return tag("Invalid");
    if (!online()) return NET;
    const pv = L.getLightningInvoicePreview(norm);
    const { amountSat, amountless } = invAmt(pv, options?.amountSat);
    const cur = await bals();
    if (amountSat !== null && amountSat > cur.spendable)
      return shortfall(cur, amountSat);
    if (cur.spendable <= 0) return INS;
    return runExcl(ops, async (): Promise<PayInvoiceOutcome> => {
      const q = options?.quote;
      const mints = q ? [q.mint] : sendMints(cur, amountSat ?? 1);
      if (!nonEmpty(mints)) return INS;
      options?.onSending?.();
      const details = { lightningInvoice: norm };
      const note = pv?.description ?? null;
      const { outcome: o } = await atMints(
        mints,
        (mint) =>
          melt({
            invoice: norm,
            mint,
            amountSat: amountless && amountSat !== null ? amountSat : undefined,
            confirmed: q && { quoteId: q.quoteId, maxTotal: q.maxTotal },
          }),
        (r) => isFail(r) && r.failure.unreachable,
      );
      if (isFail(o)) {
        const { detail, pending, network } = o.failure;
        if (pending !== null) {
          logPend(pending, "lightning_invoice", details, null, note);
          return { _tag: "Pending", pending };
        }
        return network ? NET : { _tag: "Failed", detail };
      }
      logMelt(o.success, "lightning_invoice", details, null, note);
      return { _tag: "Paid", receipt: o.success };
    });
  };
  const payLightningAddress = async (
    a: Ro<{
      lnAddress: string;
      amountSat: number;
      contact: T.ContactPayRowLike | null;
      comment?: string | null;
      preview?: L.LnurlPayPreview | null;
    }>,
    options?: SendOpts,
  ) => {
    const target = a.lnAddress.trim();
    const comment = (a.comment ?? "").trim() || null;
    const cur = await bals();
    if (a.amountSat > cur.spendable) return shortfall(cur, a.amountSat);
    if (!target || cur.spendable <= 0) return tag("Invalid");
    if (!Number.isFinite(a.amountSat) || a.amountSat <= 0)
      return tag("InvalidAmount");
    if (!online()) return NET;
    return runExcl(ops, async () => {
      let addr = Lnurl.inferLightningAddressFromLnurlTarget(target);
      const mints = sendMints(cur, a.amountSat);
      if (!nonEmpty(mints)) return INS;
      options?.onSending?.();
      const cid = a.contact?.id ?? null;
      const lFail = (detail: string, network: boolean, unreachable = false) =>
        ({ _tag: "LadderFailed", detail, network, unreachable }) as const;
      const payFrom = async (mint: L.MintUrl) => {
        const bal = cur.perMint.find((e) => e.mint === mint)?.amount ?? 0;
        const attempts = L.buildPaymentAmountAttempts(a.amountSat, bal);
        const seen = new Set(attempts);
        for (let i = 0; i < attempts.length; i += 1) {
          const amt = attempts[i]!;
          const retry = (msg: string) => {
            if (!L.isRetryablePaymentAmountFailure(msg)) return false;
            for (const n of L.buildPaymentFailureAmountAttempts(amt, msg))
              if (!seen.has(n)) {
                seen.add(n);
                attempts.push(n);
              }
            return i < attempts.length - 1;
          };
          let inv: string;
          let act: L.LnurlPaySuccessAction | null;
          try {
            const f = await fetchLn(
              target,
              amt,
              comment ?? undefined,
              a.preview,
            );
            if (f.lightningAddress) addr = f.lightningAddress;
            inv = f.pr;
            act = f.successAction;
          } catch (e) {
            const detail = errMsg(e);
            const net = !online();
            if (!net && retry(detail)) continue;
            return lFail(detail, net);
          }
          const note =
            comment ?? L.getLightningInvoicePreview(inv)?.description ?? null;
          const o = await melt({ invoice: inv, mint });
          if (isFail(o)) {
            const { detail, pending, network, unreachable } = o.failure;
            if (pending !== null) {
              logPend(
                pending,
                "lightning_address",
                { lightningAddress: addr, lightningInvoice: inv },
                cid,
                note,
              );
              return { _tag: "Pending", pending } as const;
            }
            if (!network && retry(detail)) continue;
            return lFail(detail, network, unreachable);
          }
          logMelt(
            o.success,
            "lightning_address",
            lnurlDetails(addr, inv, act),
            cid,
            note,
          );
          return {
            _tag: "Paid",
            receipt: o.success,
            lightningAddress: addr,
            successAction: act,
          } as const;
        }
        return lFail("unknown", false);
      };
      const { outcome: o } = await atMints(
        mints,
        payFrom,
        (r) => r._tag === "LadderFailed" && r.unreachable,
      );
      return o._tag !== "LadderFailed"
        ? o
        : o.network
          ? NET
          : ({ _tag: "Failed", detail: o.detail } as const);
    });
  };
  const payContact = (p: ContactPayment, options?: SendOpts) =>
    runExcl(ops, async () => {
      const { amountSat, contact, isPaymentAuthorized: isAuth } = p;
      const note = (p.memo ?? "").trim() || null;
      if (isAuth && !isAuth()) return tag("AuthorizationChanged");
      const peer = nostrPeer(contact, "MissingContactNpub");
      if (peer._tag !== "Nostr") return peer;
      if (!online()) return NET;
      const cur = await bals();
      PL.logPayStep("start", {
        amountSat,
        cashuBalance: cur.spendable,
        contactId: peer.contactId,
      });
      const mints = sendMints(cur, amountSat);
      if (!nonEmpty(mints)) return INS;
      options?.onSending?.();
      const { outcome: sent } = await sendPending(
        mints,
        (mint) => (
          PL.logPayStep("mint-selected", { amountSat, mint }),
          { amountSat, memo: note }
        ),
      );
      if (isFail(sent))
        return isNet(sent.failure)
          ? NET
          : ({
              _tag: "Failed",
              detail: errOf(sent.failure),
              insufficient: isTag(sent.failure, "InsufficientFunds"),
            } as const);
      const r = sent.success;
      if (isAuth && !isAuth())
        return (await onAuthLost(r.operationId), tag("AuthorizationChanged"));
      PL.logPayStep("swap-ok", {
        changeAmount: r.changeAmount,
        feePaid: r.feePaid,
        mint: r.mint,
        sendAmount: r.amount,
      });
      let pub;
      try {
        pub = await publishSend(r, r.tokenText, peer, {
          ...(p.paymentNoticeContext
            ? { paymentNoticeContext: p.paymentNoticeContext }
            : {}),
          ...(p.paymentNoticeOfferId
            ? { paymentNoticeOfferId: p.paymentNoticeOfferId }
            : {}),
          ...(p.replyContext ? { replyContext: p.replyContext } : {}),
        });
      } catch (e) {
        return {
          _tag: "Failed",
          detail: errMsg(e),
          insufficient: false,
        } as const;
      }
      if (!p.logCompletedOnly || !pub.hasPendingMessages)
        logOut(
          opTx(r.operationId),
          r.amount,
          r.mint,
          "cashu_chat",
          pub.hasPendingMessages ? "publish" : "complete",
          {
            contactId: peer.contactId,
            details: { issuedToken: r.tokenText },
            note,
          },
        );
      return {
        _tag: "Sent",
        receipt: r,
        contactId: peer.contactId,
        queued: pub.hasPendingMessages,
        publishErrors: pub.publishErrors.map((e) => e.error),
      } as const;
    });
  const quoteLightning = async (
    plan: Extract<PR.PaymentRequestMintPlan, { _tag: "Lightning" }>,
    req: PayReqInfo,
    amountSat: number,
  ): Promise<QuotePaymentRequestOutcome> => {
    const failQ = (e: unknown): QuotePaymentRequestOutcome =>
      isNet(e) ? NET : { _tag: "Failed", detail: errOf(e) };
    const fetched = await catchF(ls.fetchMintInfo(plan.targetMint));
    if (isFail(fetched)) return failQ(fetched.failure);
    if (req.lockTo !== null && !fetched.success.supportsP2pk)
      return tag("LockingUnsupported");
    const moveAmount =
      amountSat + PR.sendFeeAllowance(fetched.success.inputFeePpk, amountSat);
    let lastErr: unknown = null;
    for (const src of plan.sources) {
      const est = await catchF(
        ls.estimateAutoswapCashu({
          sourceMint: src.mint,
          targetMint: plan.targetMint,
          amountSat: moveAmount,
        }),
      );
      if (isFail(est)) {
        if (!isTag(est.failure, "InsufficientFunds")) lastErr = est.failure;
        continue;
      }
      if (est.success.totalFromSource > src.amount) continue;
      return {
        _tag: "Lightning",
        amount: amountSat,
        fee: est.success.totalFromSource - amountSat,
        sourceMint: src.mint,
        targetMint: plan.targetMint,
        addsMint: plan.addsMint,
        moveAmount,
      };
    }
    return lastErr === null ? INS : failQ(lastErr);
  };
  const quotePaymentRequest = async (
    req: PayReqInfo,
    amountSat: number,
  ): Promise<QuotePaymentRequestOutcome> => {
    if (!online()) return NET;
    const plan = PR.planPaymentRequestMint({
      amount: amountSat,
      acceptedMints: req.mintUrls,
      mintsAdvisory: req.mintsAdvisory,
      outsideMintFee: req.outsideMintFee,
      allowTestMints: d.allowTestMints,
      balances: await bals(),
      defaultMint: d.defaultMint,
      mainMintUrl: d.mainMintUrl,
      userMints: d.userMints(),
      sendFee: (m, a) => PR.sendFeeAllowance(d.mintFeePpk(m), a),
      isUnreachable: d.mintReachability.isUnreachable,
    });
    const q: QuotePaymentRequestOutcome =
      plan._tag === "Direct"
        ? {
            _tag: "Direct",
            amount: amountSat,
            fee:
              PR.sendFeeAllowance(d.mintFeePpk(plan.mint), amountSat) +
              plan.methodFee,
            mint: plan.mint,
            methodFee: plan.methodFee,
          }
        : plan._tag === "Lightning"
          ? await quoteLightning(plan, req, amountSat)
          : plan;
    PI.reportPaymentRequestPlanned({
      requestId: req.requestId,
      amount: amountSat,
      plan: q._tag,
      fee: "fee" in q ? q.fee : null,
      mint:
        q._tag === "Direct"
          ? q.mint
          : q._tag === "Lightning"
            ? q.targetMint
            : null,
      sourceMint: q._tag === "Lightning" ? q.sourceMint : null,
      addsMint: q._tag === "Lightning" && q.addsMint,
      acceptedMints: req.mintUrls,
    });
    return q;
  };
  const payPaymentRequest = async (
    a: Ro<{
      request: PayReqInfo;
      quote: PaymentRequestQuote;
      recipient: T.ContactRowLike | null;
      replyContext?: ReplyContext | null;
      isPaymentAuthorized?: () => boolean;
    }>,
    options?: SendOpts,
  ) => {
    const { request: req, quote } = a;
    const isAuth = () => !a.isPaymentAuthorized || a.isPaymentAuthorized();
    const tr = resolveTransport(req, a.recipient);
    if (tr._tag !== "Nostr" && tr._tag !== "Post") return tr;
    if (!isAuth()) return tag("AuthorizationChanged");
    if (!online()) return NET;
    const contactId = tr._tag === "Nostr" ? tr.contactId : null;
    return runExcl(ops, async () => {
      options?.onSending?.();
      let movedTo: string | null = null;
      const failed = (detail: string, insufficient = false, network = false) =>
        network && movedTo === null
          ? NET
          : ({ _tag: "Failed", detail, insufficient, movedTo } as const);
      let mint: L.MintUrl;
      let moveFee = 0;
      if (quote._tag === "Lightning") {
        const mv = await catchF(
          ls.autoswapCashu({
            sourceMint: quote.sourceMint,
            targetMint: quote.targetMint,
            amountSat: quote.moveAmount,
          }),
        );
        const ok = isOk(mv);
        const detail = ok ? null : errOf(mv.failure);
        PI.reportPaymentRequestLightningMove({
          requestId: req.requestId,
          sourceMint: quote.sourceMint,
          targetMint: quote.targetMint,
          moveAmount: quote.moveAmount,
          outcome: ok ? "moved" : "failed",
          operationId: ok ? mv.success.operationId : null,
          feePaid: ok ? mv.success.feePaid : null,
          detail,
        });
        if (!ok) return failed(detail!, false, isNet(mv.failure));
        mint = mv.success.targetMint;
        moveFee = mv.success.feePaid;
        movedTo = mint;
      } else mint = quote.mint;
      const { outcome: sent } = await sendPending([mint], () => ({
        amountSat:
          quote._tag === "Direct"
            ? quote.amount + quote.methodFee
            : quote.amount,
        memo: req.description,
        lockTo: req.lockTo,
        includeRecipientFee: true,
      }));
      if (isFail(sent)) {
        if (isTag(sent.failure, "LockingUnsupported") && movedTo === null)
          return tag("LockingUnsupported");
        return failed(
          errOf(sent.failure),
          isTag(sent.failure, "InsufficientFunds"),
          isNet(sent.failure),
        );
      }
      const r = sent.success;
      if (!isAuth()) {
        await onAuthLost(r.operationId);
        return movedTo !== null
          ? failed("authorization changed")
          : tag("AuthorizationChanged");
      }
      const logDel = (
        outcome: "delivered" | "queued" | "failed",
        detail: string | null,
      ) =>
        PI.reportPaymentRequestDelivery({
          requestId: req.requestId,
          transport: tr._tag === "Nostr" ? "nostr" : "post",
          outcome,
          operationId: r.operationId,
          amount: r.amount,
          mint: r.mint,
          detail,
        });
      const payload = {
        id: req.requestId,
        memo: req.description,
        mint: r.mint,
        unit: r.unit,
        proofs: r.proofs,
      };
      let queued = false;
      if (tr._tag === "Nostr") {
        try {
          queued = (
            await publishSend(r, L.encodePaymentRequestPayload(payload), tr, {
              recipientRelays: req.transportRelays,
              ...(a.replyContext ? { replyContext: a.replyContext } : {}),
            })
          ).hasPendingMessages;
        } catch (e) {
          const detail = errMsg(e);
          logDel("failed", detail);
          return failed(detail);
        }
      } else {
        const del = await L.postPaymentRequestPayload({
          url: tr.url,
          payload,
          allowHttp: d.allowHttpPost,
        });
        if (del._tag !== "Delivered") {
          const detail = postFail(del);
          logDel("failed", detail);
          await returnSend(r.operationId);
          return failed(
            detail,
            false,
            del._tag === "NetworkError" || !online(),
          );
        }
        await lc.forget(r.operationId);
        reportForgotten({
          mint: r.mint,
          reason: "payment-request-posted",
          operationId: r.operationId,
        });
      }
      logDel(queued ? "queued" : "delivered", null);
      logOut(
        opTx(r.operationId),
        r.amount,
        r.mint,
        "cashu_chat",
        queued ? "publish" : "complete",
        {
          contactId,
          fee: moveFee + r.feePaid,
          note: req.description,
          details: {
            issuedToken: r.tokenText,
            ...(req.requestId ? { requestId: req.requestId } : {}),
            ...(tr._tag === "Post" ? { postUrl: tr.url } : {}),
          },
        },
      );
      return { _tag: "Paid", receipt: r, contactId, queued } as const;
    });
  };
  return {
    fundsFor,
    payContact,
    payLightningAddress,
    payLightningInvoice,
    quoteLightningInvoice,
    payPaymentRequest,
    quotePaymentRequest,
  };
};
export const paymentsCommandsAtom = mapAsync3(
  chatWritesAtom,
  LC.linkshuCommandsAtom,
  PL.paymentLogAtom,
  (chat, linkshu, paymentLog, get) => {
    const { config, lifecycle } = get(platformAtom);
    return makePaymentsCommands({
      allowHttpPost: config.isDev,
      allowTestMints: get(allowTestMintsAtom),
      chat,
      currentNpub: get(currentNpubAtom),
      currentNsec: get(currentNsecAtom),
      defaultMint: get(defaultMintAtom),
      isOnline: lifecycle.isOnline,
      linkshu,
      linkstr: linkstrCommands(get.registry),
      logPaymentEvent: paymentLog.logPaymentEvent,
      lnurlProxyOrigin: config.lnurlProxyOrigin,
      mainMintUrl: config.mainMintUrl,
      mintFeePpk: (m) =>
        getMintFeePpk(
          get.registry.get(mintInfoByUrlAtom).get(normalizeMintUrl(m))
            ?.feesJson,
        ),
      mintReachability: get(MR.mintReachabilityAtom),
      ops: get(walletOpsAtom),
      userMints: () =>
        requestMintUrls({
          allowTestMints: get(allowTestMintsAtom),
          defaultMintUrl: get(defaultMintAtom),
          mainMintUrl: config.mainMintUrl,
          mintUrls: get.registry
            .get(mintInfoDedupedAtom)
            .map((r) => r.canonicalUrl),
        }),
    });
  },
);
