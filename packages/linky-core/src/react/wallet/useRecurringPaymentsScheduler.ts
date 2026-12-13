import type * as LS from "@linky-fit/linkshu";
import { ClientId } from "@linky-fit/linkstr";
import * as Sync from "@linky-fit/linksync";
import * as RP from "@linky-fit/recurring-payment";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Result } from "effect";
import { useEffect, useMemo } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import { reportAppLog } from "../../inspector/appLog";
import { describeTaggedCashuError } from "../../lib/cashuStoredError";
import type { makeLnurlInvoiceFetcher } from "../../lib/lnurlPay";
import * as PO from "../../lib/paidOverlay";
import { recurringPaymentUpdate } from "../../lib/recurringPaymentStore";
import { recurringRecipient } from "../../lib/recurringRail";
import { runWrite } from "../../lib/storeWrite";
import type { LifecyclePort } from "../../platform/ports";
import type { CashuEnvelopes as Envs } from "../../state/linkshu/commands";
import type * as AT from "../../types/appTypes";
import type * as DA from "../../utils/displayAmounts";
import { formatShortNpub } from "../../utils/formatting";
import { formatMintHost } from "../../utils/mint";
import { nowSeconds } from "../../utils/time";
import type { SendTokenMessage } from "../messages/useSendTokenMessage";
import { useLatest } from "../useLatest";
import * as UI from "./paymentUi";

type OpId = LS.OperationId | null;
type Payload = Parameters<typeof reportAppLog>[0]["payload"];
type Order = RP.RecurringPaymentOrder;
type Run = RP.RecurringRun;
type RunAct = RP.RecurringRunAction;
type Act = RP.RecurringTickAction;
type EnvRun = Pick<Run, "order" | "runIndex">;
type SkipAct = Extract<Act, { kind: "skip" }>;
type WaitAct = Extract<Act, { kind: "waitFunds" | "waitRates" }>;
type Str = string | null;
type Tx = Sync.TransactionId;
type Rec = Record<string, string>;
type LogEv = { m: string; a: number; tx: Tx; d: Rec; f?: number; p?: "melt" };
type RunRes =
  | { kind: "paid"; sat: number; sent: boolean; op: OpId }
  | { kind: "waiting" | "mixed"; op: OpId }
  | { kind: "busy" | "unfunded" | "noRecipient" }
  | { kind: "failed"; err: string; op: OpId };
interface Params {
  acquireWalletWorkGuard: () => Promise<() => void>;
  contacts: readonly AT.ContactRowLike[];
  dismissPaymentSending: () => void;
  envelopes: Envs | null;
  fetchLnurlInvoice: ReturnType<typeof makeLnurlInvoiceFetcher>;
  fiatRates: DA.FiatRates | null;
  formatDisplayedAmountParts: (n: number) => DA.DisplayAmountParts;
  isOnline: () => boolean;
  hydrated: boolean;
  logPaymentEvent: (e: AT.LoggedPaymentEventParams) => void;
  maybeShowPwaNotification: (t: string, b: string, k?: string) => Promise<void>;
  mintBalances: LS.PlanSendMintArgs["balances"];
  pushToast: (m: string) => void;
  repository: Sync.RecurringPaymentsRepository;
  sendTokenMessage: SendTokenMessage;
  showPaidOverlay: (t: string, d: PO.PaidOverlayDetails) => void;
  showPaymentSending: (d: PO.PaidOverlayDetails) => void;
  subscribeWakeups: (wake: () => void) => () => void;
  t: Translate;
  withTabLockIfFree: LifecyclePort["withTabLockIfFree"];
  dependencies?: { nowSec?: () => number; tickIntervalMs?: number };
}
const RETRY = RP.RECURRING_RUN_RETRY_DELAY_SEC;
const SKIP_BODY = {
  failed: "recurringSkippedFailingBody",
  insufficientFunds: "recurringSkippedNoFundsBody",
  invalidRecipient: "recurringSkippedRecipientBody",
} as const;
const DEL_BODY = {
  delivered: "recurringDeletedTokenSentBody",
  noRecipient: "recurringDeletedTokenKeptBody",
  partlySpent: "recurringDeletedTokenPartlySpentBody",
} as const;
const DEL_SUM = {
  delivered: "delivered",
  noRecipient: "kept: its contact is unknown here",
  partlySpent: "kept: part of it was spent elsewhere",
} as const;
const rk = (r: EnvRun) => RP.recurringEnvelopeKey(r.order.id, r.runIndex);
const envRef = (r: EnvRun) => ({ mint: r.order.mintUrl, key: rk(r) });
const readOrders = (rows: ReadonlyArray<RP.RecurringPaymentColumns>) =>
  rows.flatMap((r) => RP.readRecurringPaymentOrder(r) ?? []);
const cName = (c?: AT.ContactRowLike) => {
  const np = String(c?.npub ?? "").trim();
  const nm = String(c?.name ?? "").trim() || String(c?.lnAddress ?? "").trim();
  return nm || (np ? formatShortNpub(np) : "");
};
const isDue = (m: Map<string, number | "settled">, k: string, now: number) => {
  const n = m.get(k) ?? 0;
  return typeof n === "number" && now >= n;
};
const errRes = (e: { readonly _tag: string }, op: OpId): RunRes =>
  e._tag === "EnvelopeBusy" || e._tag === "EnvelopeNotFound"
    ? { kind: "busy" }
    : e._tag === "InsufficientFunds"
      ? { kind: "unfunded" }
      : { kind: "failed", err: describeTaggedCashuError(e) ?? e._tag, op };
const settledOf = (s: LS.EnvelopeState): RunRes | null =>
  s.status === "spent"
    ? { kind: "paid", sat: s.amount, sent: false, op: s.operationId }
    : s.status === "pending"
      ? { kind: "waiting", op: s.operationId }
      : s.status === "mixed"
        ? { kind: "mixed", op: s.operationId }
        : null;
const failKey = (kind: string, rail: string): I18nKey =>
  kind !== "mixed"
    ? "recurringRunFailedToast"
    : rail === "cashu"
      ? "recurringNeedsAttentionCashu"
      : "recurringNeedsAttention";
const makeScheduler = (getS: () => Params) => {
  let inFlight: Promise<void> | null = null;
  const retryAt = new Map<Sync.RecurringPaymentId, number>();
  const seen = new Set<string>();
  const recChecks = new Map<string, number | "settled">();
  const envChecks = new Map<string, number>();
  const funded = new Map<string, number>();
  const nowOf = () => getS().dependencies?.nowSec?.() ?? nowSeconds();
  const findC = (id: string) => getS().contacts.find((c) => c.id === id);
  const oLog = (o: Order, t: string, s: string, p: Payload, op?: OpId) => {
    const l = { recurringPayment: o.id, contact: o.contactId };
    const links = op ? { ...l, operation: op } : l;
    reportAppLog({ tag: `recurring.${t}`, summary: s, links, payload: p });
  };
  const fmtBody = (s: Params, k: I18nKey, n: number, o: Order) => {
    const c = cName(findC(o.contactId));
    const txt = UI.paymentCopy(s.t(k), s.formatDisplayedAmountParts(n), c);
    return txt.replaceAll("{mint}", formatMintHost(o.mintUrl));
  };
  const notify = (o: Order, n: number, k: I18nKey, tag: string) => {
    const s = getS();
    const b = fmtBody(s, k, n, o);
    const p = s.maybeShowPwaNotification(s.t("recurringPaymentTitle"), b, tag);
    void p.catch(() => {});
  };
  const outDet = (o: Order, amountSat: number): PO.PaidOverlayDetails => {
    const contact = PO.paidOverlayContact(findC(o.contactId));
    return { direction: "out", amountSat, contact };
  };
  const patch = async (o: Order, p: RP.RecurringPaymentPatch) => {
    const u = getS().repository.update(o.id, recurringPaymentUpdate(p));
    const w = await runWrite(u);
    if (!w.ok) console.warn("[linky][recurring] row update failed", w.error);
  };
  const withGuard = async <A>(fb: A, fn: (e: Envs) => Promise<A>) => {
    const s = getS();
    const rel = s.envelopes
      ? await s.acquireWalletWorkGuard().catch(() => null)
      : null;
    return rel && s.envelopes ? fn(s.envelopes).finally(rel) : fb;
  };
  const logPay = (r: Run, e: LogEv) => {
    const { id, contactId, note, rail } = r.order;
    const rp = { recurringPaymentId: id, dueAtSec: r.dueAtSec };
    const rd = RP.recurringRunDetails(rp);
    const method =
      rail === "cashu"
        ? ("cashu_chat" as const)
        : ("lightning_address" as const);
    const b = { amount: e.a, contactId, details: { ...e.d, ...rd }, method };
    const c = { direction: "out" as const, fee: e.f ?? null, mint: e.m, note };
    const phase = e.p ?? ("complete" as const);
    const k = { phase, status: "ok" as const, transactionId: e.tx };
    getS().logPaymentEvent({ ...b, ...c, ...k, unit: "sat" });
  };
  const sendTok = async (e: Envs, r: Run, npub: string): Promise<RunRes> => {
    const tok = await e.send({ ...envRef(r), memo: r.order.note });
    if (Result.isFailure(tok)) return errRes(tok.failure, null);
    const { amount: a, operationId: op, tokenText } = tok.success;
    const h = bytesToHex(sha256(utf8ToBytes(rk(r)))).slice(0, 32);
    const { contactId, mintUrl: m } = r.order;
    const msg = { amount: a, clientId: ClientId.make(h), contactId, mint: m };
    const args = { ...msg, contactNpub: npub, tokenText };
    const del = await getS().sendTokenMessage(args);
    if (del.status === "failed") return { kind: "failed", err: del.error, op };
    if (del.status === "queued") return { kind: "waiting", op };
    const tx = Sync.transactionIdForOperation(op);
    logPay(r, { m, a, tx, d: { issuedToken: tokenText } });
    return { kind: "paid", sat: a, sent: true, op };
  };
  const payRun = async (e: Envs, r: RunAct, rec: Str): Promise<RunRes> => {
    const ref = envRef(r);
    if (!rec) {
      const st = await e.state(ref);
      return Result.isFailure(st)
        ? errRes(st.failure, null)
        : (settledOf(st.success) ?? { kind: "noRecipient" });
    }
    const opened = await e.open({ ...ref, amountSat: r.amountSat });
    if (Result.isFailure(opened)) return errRes(opened.failure, null);
    const { amount, operationId: op } = opened.success;
    const st = await e.state(ref);
    if (Result.isFailure(st)) return errRes(st.failure, op);
    const hit = settledOf(st.success);
    if (hit) return hit;
    if (st.success.status === "absent")
      return { kind: "failed", err: "the mint does not know the envelope", op };
    if (r.order.rail === "cashu") return sendTok(e, r, rec);
    let inv: string;
    try {
      const n = r.order.note ?? undefined;
      inv = (await getS().fetchLnurlInvoice(rec, amount, n)).pr;
    } catch (er) {
      const err = UI.getUnknownErrorMessage(er, "invoice fetch failed");
      return { kind: "failed", err, op };
    }
    const d = { lightningAddress: rec, lightningInvoice: inv };
    const m = await e.melt({ ...ref, invoice: inv });
    if (Result.isFailure(m)) {
      const f = m.failure;
      if (f._tag !== "PaymentPending") return errRes(f, op);
      const tx = Sync.transactionIdForOperation(f.operationId);
      const md = { ...d, meltQuoteId: f.quoteId };
      logPay(r, { m: f.mint, a: f.amount, tx, d: md, p: "melt" });
      return { kind: "waiting", op };
    }
    const rc = m.success;
    const tx = Sync.transactionIdForQuote("melt", rc.mint, rc.quoteId);
    const f = rc.feePaid + rc.swapFee;
    logPay(r, { m: rc.mint, a: rc.paidAmount, tx, d, f });
    return { kind: "paid", sat: rc.paidAmount, sent: true, op };
  };
  const reportWait = (a: WaitAct) => {
    const { order: o, dueAtSec } = a;
    const k = `${a.kind}:${o.id}:${dueAtSec}`;
    if (seen.has(k)) return;
    seen.add(k);
    const funds = a.kind === "waitFunds";
    const s = getS();
    const tk: I18nKey = funds
      ? "recurringWaitingForFunds"
      : "recurringWaitingForRates";
    s.pushToast(s.t(tk).replace("{mint}", formatMintHost(o.mintUrl)));
    if (funds) {
      const amt = RP.recurringAmountSat(o.amount, s.fiatRates) ?? 0;
      const wTag = `recurring-waiting:${o.id}:${dueAtSec}`;
      notify(o, amt, "recurringWaitingForFundsBody", wTag);
    }
    const bal = s.mintBalances.find((b) => b.mint === o.mintUrl)?.amount ?? 0;
    const tag = funds ? "waitingForFunds" : "waitingForRates";
    const end = funds ? "funds at its mint" : "an exchange rate";
    const p = { amount: o.amount, balanceSat: bal, dueAtSec, mint: o.mintUrl };
    oLog(o, tag, `recurring payment waits for ${end}`, p);
  };
  type SkipR = keyof typeof SKIP_BODY;
  const skip = async (
    a: Run | SkipAct,
    r: SkipR,
    amt?: number,
    sum?: string,
  ) => {
    const o = a.order;
    const n = amt ?? RP.recurringAmountSat(o.amount, getS().fiatRates) ?? 0;
    await patch(o, RP.runSkippedPatch(a, nowOf()));
    const tag = `recurring-skipped:${o.id}:${a.dueAtSec}`;
    notify(o, n, SKIP_BODY[r], tag);
    const msg = sum ?? `recurring payment skipped (${r})`;
    oLog(o, "skipped", msg, { dueAtSec: a.dueAtSec, reason: r });
  };
  const executeRun = (a: RunAct) =>
    withGuard(undefined, async (envs) => {
      const { order: o, amountSat, dueAtSec, missedCount, runIndex } = a;
      const { amount, contactId, id, mintUrl: mint, rail } = o;
      const rec = recurringRecipient(findC(contactId), rail);
      const res = await payRun(envs, a, rec);
      const miss = ["busy", "unfunded", "noRecipient"].includes(res.kind);
      const found = res.kind === "failed" ? res.op !== null : !miss;
      if (found && !funded.has(rk(a))) funded.set(rk(a), amountSat);
      const s = getS();
      const now = nowOf();
      const retry = () => retryAt.set(id, now + RETRY);
      const nTag = (p: string) => `recurring-${p}:${id}:${dueAtSec}`;
      if (res.kind === "paid") {
        await patch(o, RP.runPaidPatch(a, now));
        if (res.sent) {
          const title = fmtBody(s, "paidSentTo", res.sat, o);
          s.showPaidOverlay(title, outDet(o, res.sat));
          notify(o, res.sat, "recurringSentBody", nTag("sent"));
        }
      } else if (res.kind === "failed" || res.kind === "mixed") {
        await patch(o, RP.runFailedPatch(now));
        retry();
        const tk = failKey(res.kind, rail);
        s.pushToast(s.t(tk).replace("{mint}", formatMintHost(mint)));
        notify(o, amountSat, "recurringFailedBody", nTag("failed"));
      } else if (res.kind === "unfunded") {
        retry();
        const next = RP.unfundedAction(a, now);
        if (next.kind === "skip") await skip(next, next.reason);
        else reportWait(next);
      } else if (res.kind === "noRecipient") {
        s.pushToast(s.t("recurringRecipientUnavailable"));
        const sum = "recurring payment skipped (recipient cannot be paid)";
        await skip(a, "invalidRecipient", amountSat, sum);
      } else if (res.kind === "busy") retry();
      const op = "op" in res ? res.op : null;
      const extra =
        res.kind === "paid"
          ? { delivered: res.sent, paidSat: res.sat }
          : res.kind === "failed"
            ? { error: res.err }
            : {};
      const b = { amount, amountSat, dueAtSec, missedCount, mint, runIndex };
      const pl = { ...b, status: res.kind, ...extra };
      oLog(o, "run", `recurring payment run: ${res.kind}`, pl, op);
    });
  const settleDeleted = (r: Run, st: LS.EnvelopeState) =>
    withGuard(false, async (envs) => {
      const { order: o } = r;
      if (o.rail === "lightning" && st.status === "pending") return false;
      if (st.status !== "unspent" && st.status !== "mixed") return true;
      if (o.rail === "lightning") {
        const ref = envRef(r);
        const rel = await envs.release(ref);
        const ok = Result.isSuccess(rel);
        const opL = st.operationId ? { operation: st.operationId } : {};
        const t = ok
          ? { amount: rel.success.amount }
          : { error: rel.failure._tag };
        const end = ok ? "released" : "could not be released";
        const summary = `envelope of a deleted recurring payment ${end}`;
        const links = { recurringPayment: o.id, ...opL };
        const tag = "recurring.envelopeReleased";
        reportAppLog({ tag, summary, links, payload: { ...ref, ...t } });
        return ok;
      }
      const u = st.status === "unspent";
      const rec = u ? recurringRecipient(findC(o.contactId), o.rail) : null;
      const sent = rec ? (await sendTok(envs, r, rec)).kind === "paid" : false;
      if (rec && !sent) return false;
      const kind = !u ? "partlySpent" : rec ? "delivered" : "noRecipient";
      const key = rk(r);
      const nTag = `recurring-deleted-${kind}:${key}`;
      if (!seen.has(nTag)) {
        seen.add(nTag);
        notify(o, st.amount, DEL_BODY[kind], nTag);
      }
      const tagEnd = kind === "delivered" ? "Delivered" : "Kept";
      const sum = `token of a deleted recurring payment ${DEL_SUM[kind]}`;
      oLog(o, `deletedToken${tagEnd}`, sum, { key, amountSat: st.amount });
      return kind === "delivered";
    });
  const recoverOrder = async (order: Order, deleted: boolean) => {
    const envs = getS().envelopes;
    if (!envs) return { settled: false, paid: false };
    const checked: Array<{ key: string; status: LS.EnvelopeStatus }> = [];
    let settled = true;
    let paid = false;
    for (let runIndex = order.schedule.runCount; ; runIndex += 1) {
      const r = { order, runIndex, dueAtSec: order.schedule.nextDueAtSec };
      const res = await envs.state(envRef(r));
      if (Result.isFailure(res)) {
        settled = false;
        break;
      }
      const { status, amount } = res.success;
      checked.push({ key: rk(r), status });
      if (status === "absent") break;
      funded.set(rk(r), amount);
      if (deleted) settled &&= await settleDeleted(r, res.success);
      else if (status === "spent" && runIndex === order.schedule.runCount) {
        await executeRun({ ...RP.runNowAction(order, amount), ...r });
        paid = true;
      }
    }
    const d = deleted ? "deleted " : "";
    const sum = `checked ${checked.length} envelopes of a ${d}recurring payment`;
    const p = { deleted, envelopes: checked, mint: order.mintUrl, settled };
    oLog(order, "envelopesRecovered", sum, p);
    return { settled, paid };
  };
  const tick = (): Promise<void> => {
    if (inFlight) return inFlight;
    const s0 = getS();
    if (!s0.envelopes || !s0.isOnline()) return Promise.resolve();
    const fn = async () => {
      const repo = getS().repository;
      const orders = readOrders(await Effect.runPromise(repo.all));
      const deleted = readOrders(await Effect.runPromise(repo.deleted));
      const paidInRec = new Set<Sync.RecurringPaymentId>();
      for (const isDel of [false, true]) {
        for (const o of isDel ? deleted : orders) {
          const ek = RP.recurringEnvelopeKey(o.id, o.schedule.runCount);
          const k = `${isDel ? "deleted" : "live"}:${ek}`;
          const now = nowOf();
          if (!isDue(recChecks, k, now)) continue;
          const { settled, paid } = await recoverOrder(o, isDel);
          recChecks.set(k, settled ? "settled" : now + RETRY);
          if (paid) paidInRec.add(o.id);
        }
      }
      const s = getS();
      const bal = new Map(s.mintBalances.map((b) => [b.mint, b.amount]));
      const live = orders.filter((o) => !paidInRec.has(o.id));
      const a0 = { orders: live, nowSec: nowOf(), balanceSatByMint: bal };
      const a1 = { fiatRates: s.fiatRates, fundedEnvelopeSat: funded };
      const a2 = { ...a1, retryNotBeforeSec: retryAt };
      for (const planned of RP.planRecurringPaymentTick({ ...a0, ...a2 })) {
        let a = planned;
        const envs = getS().envelopes;
        if (RP.isRecurringUnfunded(planned) && envs) {
          const k = rk(planned.run);
          const now = nowOf();
          if (isDue(envChecks, k, now)) {
            envChecks.set(k, now + RETRY);
            const res = await envs.state(envRef(planned.run));
            if (Result.isSuccess(res) && res.success.status !== "absent") {
              funded.set(k, res.success.amount);
              a = { ...planned.run, amountSat: res.success.amount };
            }
          }
        }
        if (a.kind === "skip") await skip(a, a.reason);
        else if (a.kind === "run") {
          getS().showPaymentSending(outDet(a.order, a.amountSat));
          await executeRun(a).finally(() => getS().dismissPaymentSending());
        } else reportWait(a);
      }
    };
    const logErr = (e: unknown) =>
      console.warn("[linky][recurring] scheduler tick failed", e);
    const lock = { key: "linky.recurringPayments", ttlMs: 30_000, fn };
    const p = s0.withTabLockIfFree(lock).then(() => undefined, logErr);
    return (inFlight = p.finally(() => (inFlight = null)));
  };
  return {
    runNow: tick,
    recoverEnvelopes: async () => {
      while (inFlight) await inFlight;
      recChecks.clear();
      return tick();
    },
  };
};
export const useRecurringPaymentsScheduler = (params: Params) => {
  const latest = useLatest(params);
  const enabled = params.envelopes !== null && params.hydrated;
  const tickMs = params.dependencies?.tickIntervalMs ?? 15_000;
  const sched = useMemo(() => makeScheduler(() => latest.current), [latest]);
  useEffect(() => {
    if (!enabled) return;
    const run = () => void sched.runNow();
    run();
    const id = setInterval(run, tickMs);
    const unsub = latest.current.subscribeWakeups(run);
    return () => (clearInterval(id), unsub());
  }, [enabled, latest, sched, tickMs]);
  return sched;
};
