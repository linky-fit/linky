import * as LS from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { transactionIdForQuote } from "@linky-fit/linksync";
import { Result } from "effect";
import { useEffect, useMemo } from "react";
import { reportAppLog } from "../../inspector/appLog";
import { describeTaggedCashuError } from "../../lib/cashuStoredError";
import { buildCashuPaymentRequestMessage as buildReq } from "../../lib/paymentRequestMessage";
import * as PRS from "../../lib/paymentRequestStatus";
import type * as Cmds from "../../state/linkshu/commands";
import { npubCashAdoptingQuotesAtom } from "../../state/wallet/npubCash";
import * as T from "../../state/wallet/topup";
import { normalizeMintUrl } from "../../utils/mint";
import { makeLocalId } from "../../utils/validation";
import { useLatest } from "../useLatest";
import * as UI from "./paymentUi";
import * as Resume from "./useResumeOnLaunchAndOnline";

type TopUi = Pick<
  UI.ReceiveUiParams,
  "formatDisplayedAmountParts" | "logPaymentEvent" | "showPaidOverlay" | "t"
>;
export interface UseTopupFlowParams extends TopUi {
  defaultMintUrl: string | null;
  leaveInvoice: () => void;
  mainMintUrl: string;
  receivedSatByRequestId: PRS.ReceivedSatByRequestId;
  requestMintUrls: readonly string[];
  resumePendingCashuTopups: Cmds.ResumePendingCashuTopups | null;
  routeKind: string;
  startCashuTopup: Cmds.StartCashuTopup | null;
  subscribeReconnect: Resume.SubscribeReconnect;
  topupRecipientNprofile: string | null;
}
const actA = T.activeTopupAtom;
const amtA = T.topupAmountAtom;
const noteA = T.topupNoteAtom;
const busyA = T.topupInvoiceBusyAtom;
const creqA = T.topupInvoiceCashuRequestAtom;
const errA = T.topupInvoiceErrorAtom;
const qrA = T.topupInvoiceQrPayloadAtom;
type Reg = ReturnType<typeof UI.useRegistry>;
type Adopter = { has: (m: string, q: string) => boolean } | null;
type Str = string | null;
type TopupRes = Result.Result<LS.TopupReceipt, LS.TopupError>;
const errMsg = (e: LS.TopupError) => describeTaggedCashuError(e) ?? e._tag;
const makeTopupFlow = (
  reg: Reg,
  getS: () => UseTopupFlowParams & { adopting: Adopter },
) => {
  let navTimer: ReturnType<typeof setTimeout> | null = null;
  let startedKey: Str = null;
  const finalized = new Set<string>();
  const watched = new Set<string>();
  const notes = new Map<string, string>();
  const clearDraft = () => (reg.set(amtA, ""), reg.set(noteA, ""));
  const setDone = (e: Str = null) => (reg.set(errA, e), reg.set(busyA, false));
  const failTxt = (e?: LS.TopupError) => {
    const b = getS().t("topupInvoiceFailed");
    return e ? `${b}: ${errMsg(e)}` : b;
  };
  const clearTimer = () =>
    void (navTimer !== null && clearTimeout(navTimer), (navTimer = null));
  const close = (q: LS.TopupQuote) => {
    if (reg.get(actA)?.quote.quoteId !== q.quoteId) return;
    reg.set(actA, null);
    clearDraft();
    startedKey = null;
    if (getS().routeKind !== "topupInvoice") return;
    clearTimer();
    navTimer = setTimeout(() => {
      navTimer = null;
      if (getS().routeKind === "topupInvoice") getS().leaveInvoice();
    }, 1400);
  };
  const complete = (q: LS.TopupQuote, gainedToken: Str) => {
    if (finalized.has(q.quoteId)) return;
    finalized.add(q.quoteId);
    const s = getS();
    if (s.adopting?.has(q.mint, q.quoteId)) return;
    const desc = LS.getLightningInvoicePreview(q.invoice)?.description;
    const tok = gainedToken ? { gainedToken } : {};
    const details = { ...tok, lightningInvoice: q.invoice };
    const transactionId = transactionIdForQuote("topup", q.mint, q.quoteId);
    const note = notes.get(q.quoteId) ?? desc ?? null;
    const b = { amount: q.amount, details, direction: "in" as const };
    const c = { method: "lightning_invoice" as const, mint: q.mint, note };
    s.logPaymentEvent({ ...b, ...c, status: "ok", transactionId, unit: "sat" });
    UI.showPaid(s, q.amount, "topupOverlay", { dir: "in" });
    close(q);
  };
  const fail = (q: LS.TopupQuote, e: LS.TopupError) => {
    if (e._tag === "MintUnreachable") return;
    const info = { error: e._tag, mint: q.mint };
    console.warn("[linky][topup] topup ended without minting", info);
    if (reg.get(actA)?.quote.quoteId !== q.quoteId) return;
    reg.set(actA, null);
    startedKey = null;
    if (e._tag !== "QuoteExpired") reg.set(errA, failTxt(e));
  };
  const watch = (h: Cmds.CashuTopupHandle) => {
    const { quoteId } = h.quote;
    if (watched.has(quoteId)) return;
    watched.add(quoteId);
    const ok = (r: TopupRes) =>
      Result.isSuccess(r)
        ? complete(h.quote, r.success.tokenText)
        : fail(h.quote, r.failure);
    const p = h.completion.then(ok).catch(() => {});
    void p.finally(() => watched.delete(quoteId));
  };
  return {
    clearDraft,
    clearTimer,
    close,
    setDone,
    watch,
    resetKey: () => (startedKey = null),
    startInvoice: async (mint: string, amountSat: number, note: Str) => {
      const key = `${mint}|${amountSat}|${note ?? ""}`;
      const start = getS().startCashuTopup;
      if (startedKey === key || !start) return;
      startedKey = key;
      reg.set(errA, null);
      reg.set(busyA, true);
      try {
        const desc = note ? { description: note } : {};
        const out = await start({ amountSat, mint, ...desc });
        if (Result.isSuccess(out)) {
          if (note) notes.set(out.success.quote.quoteId, note);
          watch(out.success);
        }
        if (startedKey !== key) return;
        if (Result.isFailure(out)) return setDone(failTxt(out.failure));
        const requestId = PR.PaymentRequestId.make(makeLocalId());
        const { quote } = out.success;
        reg.set(actA, { amountSat, mint, note, quote, requestId });
        reg.set(busyA, false);
      } catch (e) {
        if (startedKey !== key) return;
        console.warn("[linky][topup] topup start failed", e);
        setDone(failTxt());
      }
    },
    startBackgroundTopup: async (args: { amountSat: number; mint: string }) => {
      const start = getS().startCashuTopup;
      if (!start) return Result.fail(failTxt());
      const out = await start(args);
      if (Result.isFailure(out)) return Result.fail(errMsg(out.failure));
      watch(out.success);
      return Result.succeed(out.success.quote);
    },
  };
};
const logResErr = (e: unknown) =>
  console.warn("[linky][topup] resumePending failed", e);
export const useTopupFlow = (p: UseTopupFlowParams) => {
  const reg = UI.useRegistry();
  const active = useAtomValue(actA);
  const amount = useAtomValue(amtA);
  const noteRaw = useAtomValue(noteA);
  const adopting = UI.useAsyncAtom(npubCashAdoptingQuotesAtom);
  const latest = useLatest({ ...p, adopting });
  const flow = useMemo(
    () => makeTopupFlow(reg, () => latest.current),
    [latest, reg],
  );
  useEffect(() => flow.clearTimer, [flow]);
  const { defaultMintUrl: dm, mainMintUrl: mm, routeKind: rk } = p;
  const { requestMintUrls: rm, resumePendingCashuTopups: res } = p;
  const { receivedSatByRequestId: recv, startCashuTopup: start } = p;
  const np = p.topupRecipientNprofile;
  const onResume = useMemo(() => {
    if (!res) return null;
    return () => void res().then((hs) => hs.forEach(flow.watch), logResErr);
  }, [flow, res]);
  Resume.useResumeOnLaunchAndOnline(onResume, p.subscribeReconnect);
  useEffect(() => {
    if (rk !== "topupInvoice" || !start) return;
    const amt = Number.parseInt(amount.trim(), 10);
    if (!Number.isFinite(amt) || amt <= 0) return void flow.setDone(null);
    const mint = normalizeMintUrl(dm ?? mm);
    if (!mint) return void flow.setDone(latest.current.t("topupInvoiceFailed"));
    const note = noteRaw.trim() || null;
    const same =
      active?.amountSat === amt && active.mint === mint && active.note === note;
    if (!same) void flow.startInvoice(mint, amt, note);
  }, [active, amount, dm, flow, latest, mm, noteRaw, rk, start]);
  useEffect(() => {
    if (rk !== "topupInvoice" || !active)
      return void (reg.set(qrA, null), reg.set(creqA, null));
    const { amountSat: a, mint, note: description, quote, requestId } = active;
    const args = { amount: a, description, mintUrls: [mint, ...rm] };
    const reqArgs = np ? { ...args, recipientNprofile: np, requestId } : null;
    const creq = reqArgs ? buildReq(reqArgs) : null;
    reg.set(creqA, creq);
    const inv = quote.invoice;
    const uri = creq && PR.buildBip321PaymentUri({ creq, lightning: inv });
    reg.set(qrA, uri || inv);
  }, [active, np, reg, rk, rm]);
  useEffect(() => {
    if (rk === "topupInvoice") return;
    flow.resetKey();
    flow.setDone(null);
    if (rk !== "topup" && !reg.get(actA)) flow.clearDraft();
  }, [flow, reg, rk]);
  useEffect(() => {
    if (!active) return;
    const { amountSat, quote, requestId } = active;
    if (!PRS.isRequestPaidInFull(recv, requestId, amountSat)) return;
    const links = { paymentRequest: requestId, quote: quote.quoteId };
    const summary = "A cashu payment of the topup QR's request arrived";
    const tag = "topup.paidByCashuRequest";
    reportAppLog({ tag, summary, links, payload: null });
    flow.close(quote);
  }, [active, flow, recv]);
  return { startBackgroundTopup: flow.startBackgroundTopup };
};
export const useTopupInvoice = () => {
  const [topupAmount, setTopupAmount] = useAtom(amtA);
  const [topupNote, setTopupNote] = useAtom(noteA);
  const active = useAtomValue(actA);
  return {
    setTopupAmount,
    setTopupNote,
    topupAmount,
    topupNote,
    topupInvoice: active?.quote.invoice ?? null,
    topupInvoiceCashuRequest: useAtomValue(creqA),
    topupInvoiceError: useAtomValue(errA),
    topupInvoiceIsBusy: useAtomValue(busyA),
    topupInvoiceQrPayload: useAtomValue(qrA),
    topupMintUrl: active?.mint ?? null,
  };
};
