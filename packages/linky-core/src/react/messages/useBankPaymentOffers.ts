import * as LS from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as PP from "@linky-fit/proxy-payment";
import { Exit } from "effect";
import { useEffect, useMemo, useRef } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import * as BS from "../../lib/bankPaymentOfferStorage";
import * as BA from "../../state/messages/bankOffers";
import { currentPubkeyAtom } from "../../state/session/session";
import type { LocalNostrMessage as Msg } from "../../types/appTypes";
import { nowSeconds } from "../../utils/time";
import { makeLocalId } from "../../utils/validation";
import * as H from "../helpers";
import { useProvideOwnerCommands } from "../useProvideOwnerCommands";

type Off = PP.BankPaymentOffer;
type Offers = readonly Off[];
type St = PP.BankOfferStatus;
type Pk = LS.Pubkey;
type Oid = LS.BankOfferId;
type PkFor = (id: string) => Pk | null;
type RespOpts = PP.BankPaymentOfferResponseOptions;
type L = Record<string, string | string[]>;
type Rec = Record<string, unknown>;
type Req = BA.RequestedBankPaymentOffer;
const STATE = BA.bankPaymentOfferStateAtom;
const useOffers = () => LR.useAtomValue(STATE, (s) => s.offers);
const useCids = () => LR.useAtomValue(BA.contactPubkeysAtom);
const useMe = () => LR.useAtomValue(currentPubkeyAtom);
const L_S = BS.BANK_PAYMENT_OFFER_STAGGER_LOCK_KEY_PREFIX;
const L_D = BS.BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX;
const ownExp = PP.ownBankPaymentOfferExpiries;
const qOpen = PP.isBankPaymentOfferStaggerQueueOpen;
const qDue = PP.bankPaymentOfferStaggerDue;
const respSteps = PP.bankPaymentOfferResponderSteps;
const respDraft = PP.bankPaymentOfferResponseDraft;
const canceled = PP.isBankPaymentOfferCanceled;
const detailsTo = PP.bankPaymentOfferDetailsRecipient;
const hasWork = PP.hasPendingBankPaymentOfferResponderWork;
const recentByPeer = PP.recentBankPaymentOfferOutcomesByPeer;
const fmt = H.formatErrorStatus;
const waitMs = (s: number) =>
  Number.isFinite(s) ? Math.max(0, s * 1000 - Date.now()) : null;
const emit = (t: string, summary: string, o: Oid, l?: L, pl?: Rec) =>
  H.emitInspector({
    channel: "nostr.operation",
    tag: `bankOffer.${t}`,
    summary,
    links: { offer: o, ...l },
    payload: { offerId: o, ...pl },
  });
const find = (os: Offers, m: Msg, pk: PkFor) => {
  const id = PP.decodeBankPaymentOffer(m.content)?.offerId;
  const p = pk(m.contactId);
  return id && p ? PP.findBankPaymentOffer(os, p, id) : null;
};
const setl = (os: Offers, m: Msg, pk: PkFor, me: string | null) => {
  const o = find(os, m, pk);
  return o?.offererPublicKey === me && o.status === "bank_paid" ? o : null;
};
const isDue = (os: Offers, pk: Pk, id: Oid) => {
  const n = nowSeconds();
  return ownExp(os, pk, n).some(
    (g) => g.expiresAtSec <= n && g.offers.some((o) => o.offerId === id),
  );
};
export const useBankPaymentOffers = (p: {
  active?: boolean;
  leaveDueOffersToExpiry?: boolean;
  currentNsec: string | null;
  setStatus: (status: string | null) => void;
  storage: BS.BankPaymentOfferStorage;
  t: Translate;
}) => {
  const { setStatus: setS, storage: st, t } = p;
  const { sendBankOffer } = LR.useLinkstrCommands();
  const me = p.currentNsec
    ? (LS.identityFromNsec(p.currentNsec)?.pubkey ?? null)
    : null;
  const watcher = (p.active ?? true) ? me : null;
  const { contactIdFor, pubkeyFor } = useCids();
  const setDef = LR.useAtomSet(BA.bankOfferDefaultsAtom);
  const reg = H.useRegistry();
  const offers = useOffers();
  const inFlight = useRef(new Map<string, Promise<Req | null>>());
  useEffect(() => reg.set(STATE, PP.emptyBankPaymentOfferState), [me, reg]);
  const read = () => reg.get(STATE);
  const os = () => read().offers;
  const fail = (k: I18nKey = "spdPaymentOfferFailed") => (setS(t(k)), false);
  const err = (e: unknown, fb: string) => (setS(fmt(t, e, fb)), null);
  const lock = (pre: string, id: string, fn: () => Promise<void>) =>
    st.withLeaseLock({ key: `${pre}.${id}`, timeoutMs: 0, fn }).catch(() => {});
  const readQ = (pk: Pk) => st.readBankPaymentOfferStaggerRecords(pk);
  const pub = async (peer: Pk, draft: LS.BankOfferDraft) => {
    const ex = await sendBankOffer(draft);
    if (!Exit.isSuccess(ex)) return null;
    const r = PP.applyBankPaymentOfferReceipt(read(), peer, ex.value);
    return (reg.set(STATE, r.state), r.offer);
  };
  const send = async (a: Parameters<typeof PP.bankPaymentOfferedDraft>[0]) => {
    const d = PP.bankPaymentOfferedDraft(a);
    return d ? pub(a.to, d) : null;
  };
  const res = async (o: Off, status: St, opts?: RespOpts) => {
    if (!me) return fail("profileMissingNpub");
    const d = respDraft(o, status, me, nowSeconds(), opts);
    if (!d) return fail();
    try {
      if (status === "bank_details_sent") {
        const a = { offerId: o.offerId, ownerPubkey: me, peer: o.peer };
        if (!(await st.reserveBankPaymentOfferBankDetails(a))) return fail();
        const s = "proxy payment bank details are pinned to one recipient";
        const l = { pubkey: o.peer, client: d.clientId ?? "" };
        const pl = { crossTabLock: st.canLockAcrossTabs(), peer: o.peer };
        emit("recipientPinned", s, o.offerId, l, pl);
      }
      return (await pub(o.peer, d)) ? true : fail();
    } catch (e) {
      return (err(e, "publish failed"), false);
    }
  };
  const snap = (ev: LS.BankOfferInboxEvent) => {
    if (!me) return [];
    const cur = read();
    const r = PP.applyBankPaymentOfferSnapshot(cur, ev, me, nowSeconds());
    if (r.state !== cur) reg.set(STATE, r.state);
    return [...r.accepted];
  };
  const grp = async (m: Msg, status: St, opts?: RespOpts) => {
    const o = find(os(), m, pubkeyFor);
    if (!o) return fail();
    if (status !== "canceled" && status !== "settled")
      return res(o, status, opts);
    const g = PP.bankPaymentOfferGroupResponses(os(), o.offerId, status);
    let any = g.alreadyDone;
    for (const { offer, withPush } of g.targets)
      if (await res(offer, status, { ...opts, withPush })) any = true;
    return any;
  };
  const kS = H.useSerialPasses(watcher, async (myPub, stop) => {
    const recs = readQ(myPub);
    if (!recs.length) return null;
    const [cur, now] = [os(), nowSeconds()];
    const due: typeof recs = [];
    let next = Infinity;
    for (const r of recs) {
      if (!qOpen(r, cur)) {
        st.forgetBankPaymentOfferStaggerQueue(r.offerId);
        const s = `proxy payment offer is no longer open — dropped ${r.pending.length} queued recipients`;
        const pks = r.pending.map((x) => x.peer);
        emit("staggerDropped", s, r.offerId, { pubkey: pks });
        continue;
      }
      const d = qDue(r, cur, now);
      if (d.send.length || d.alreadyOffered.length) due.push(r);
      else if (d.nextDueAtSec !== null) next = Math.min(next, d.nextDueAtSec);
    }
    if (!due.length) return waitMs(next);
    let prog = false;
    for (const r of due) {
      if (stop()) return null;
      await lock(L_S, r.offerId, async () => {
        const l = readQ(myPub).find((x) => x.offerId === r.offerId);
        if (!l) return void (prog = true);
        const d = qDue(l, os(), nowSeconds());
        const dq = [...d.alreadyOffered];
        const arg = { ...l, currency: l.currency ?? null, offerer: myPub };
        for (const peer of d.send) {
          if (stop()) return;
          const sent = await send({ ...arg, to: peer });
          if (!sent) continue;
          dq.push(peer);
          const s = "proxy payment offer extended to the next queued recipient";
          const pl = { sentAtSec: sent.createdAtSec };
          emit("staggerExtended", s, l.offerId, { pubkey: peer }, pl);
        }
        if (dq.length) {
          st.removeBankPaymentOfferStaggerRecipients(r.offerId, dq);
          prog = true;
        }
      });
    }
    return stop() ? null : prog ? 0 : 5_000;
  });
  const openOrSend = async (
    args: BA.BankPaymentOfferRequest,
    spdPayload: string,
  ) => {
    if (me && spdPayload) {
      const k = { ownerPubkey: me, spdPayload };
      const ids = await st.readBankPaymentOfferIdsForSpdPayload(k);
      const [now, qs] = [nowSeconds(), readQ(me)];
      for (const id of ids) {
        const ts = PP.bankPaymentOffersOf(os(), id);
        const [live] = PP.activeBankPaymentOffers(ts, now).peers;
        const hasQ = qs.some((r) => r.offerId === id && qOpen(r, ts));
        const peer = live ?? (hasQ ? ts[0]?.peer : null);
        const chatId = peer ? contactIdFor(peer) : null;
        if (!chatId) continue;
        const s =
          "proxy payment for this bank QR is still live — opened it instead of offering it again";
        return (emit("liveOfferReopened", s, id), { chatId, offerId: id });
      }
    }
    const raw = Number(args.amountSat ?? 0);
    const amountSat = Number.isFinite(raw) && raw > 0 ? Math.round(raw) : null;
    const amountText = args.amountText.trim();
    const rawDelay = Number(args.staggerDelaySec ?? 0);
    const delaySec = PP.clampBankPaymentOfferStaggerDelaySec(rawDelay);
    if (!amountText) return (fail("spdPaymentOfferMissingAmount"), null);
    if (!args.contacts.length || !me)
      return (fail(me ? "spdPaymentOfferFailed" : "profileMissingNpub"), null);
    try {
      const recs = args.contacts.flatMap((x) => {
        const id = (x.id ?? "").trim();
        const peer = id ? pubkeyFor(id) : null;
        return id && peer ? [[id, peer] as const] : [];
      });
      if (!recs.length) return (fail("chatMissingContactNpub"), null);
      const [offerId, ownerPubkey] = [LS.BankOfferId.make(makeLocalId()), me];
      const singleTabRiskAccepted = args.singleTabRiskAccepted === true;
      const r = { offerId, ownerPubkey, singleTabRiskAccepted, spdPayload };
      if (spdPayload) await st.rememberBankPaymentOfferSpdPayload(r);
      const currency = PP.readBankPaymentOfferCurrency(args.currency);
      const b = { amountSat, amountText, currency, offerId, offerer: me };
      let first: [string, number] | null = null;
      const peers: Pk[] = [];
      for (const [id, to] of recs) {
        if (delaySec > 0 && first) peers.push(to);
        else {
          const sent = await send({ ...b, to });
          if (sent && !first) first = [id, sent.createdAtSec];
        }
      }
      if (!first) return (fail(), null);
      const [chatId, firstSentAtSec] = first;
      const qa = { ...b, delaySec, firstSentAtSec, ownerPubkey, peers };
      const q = PP.bankPaymentOfferStaggerQueue(qa);
      if (q) void (st.rememberBankPaymentOfferStaggerQueue(q), kS());
      const cnt = PP.clampBankPaymentOfferRecipientCount(args.contacts.length);
      setDef({ recipientCount: cnt, staggerDelaySec: delaySec });
      return { chatId, offerId };
    } catch (e) {
      return err(e, "publish failed");
    }
  };
  const req = (args: BA.BankPaymentOfferRequest) => {
    const spd = String(args.spdPayload ?? "").trim();
    const hit = inFlight.current.get(spd);
    if (hit) return hit;
    const pr = openOrSend(args, spd)
      .catch((e: unknown) => err(e, "storage failed"))
      .finally(() => inFlight.current.delete(spd));
    return (inFlight.current.set(spd, pr), pr);
  };
  const kR = H.useSerialPasses(watcher, async (myPub, stop) => {
    if (!os().length) return null;
    let owed = false;
    try {
      const steps = respSteps(os(), myPub);
      const ended = steps.flatMap((s) => (s.ended ? [s.offerId] : []));
      await st.forgetBankPaymentOfferSpdPayloads(ended);
      for (const s of steps) {
        if (stop()) return null;
        if (s.ended || (!s.winner && !s.candidate)) continue;
        if (p.leaveDueOffersToExpiry && isDue(os(), myPub, s.offerId)) continue;
        await lock(L_D, s.offerId, async () => {
          const oid = s.offerId;
          const cur = () =>
            respSteps(os(), myPub).find((x) => x.offerId === oid);
          const k = { offerId: oid, ownerPubkey: myPub };
          const rec = await st.readBankPaymentOfferSpdRecord(k);
          const stp = cur();
          const to = rec && stp && detailsTo(stp, rec.pin ?? null);
          if (rec && to) {
            const ro = { spdPayload: rec.spdPayload };
            const dv = { offerId: oid, peer: to.peer };
            if (await res(to, "bank_details_sent", ro))
              await st.markBankPaymentOfferBankDetailsDelivered(dv);
            else owed = true;
          }
          const after = cur();
          for (const l of after?.winner ? after.losers : [])
            await res(l, "accepted_by_other");
        });
      }
    } catch {
      // Retried on next state change or timer.
    }
    return stop()
      ? null
      : owed || hasWork(os(), myPub, nowSeconds())
        ? 30_000
        : null;
  });
  const kE = H.useSerialPasses(watcher, async (myPub, stop) => {
    const now = nowSeconds();
    let nextAt = Infinity;
    for (const g of ownExp(os(), myPub, now)) {
      if (g.expiresAtSec > now) nextAt = Math.min(nextAt, g.expiresAtSec);
      else for (const o of g.offers) if (!stop()) await res(o, "canceled");
    }
    return waitMs(nextAt);
  });
  useEffect(() => void (kR(), kS(), kE()), [kE, kR, kS, offers]);
  const cmds = { requestBankPaymentOffer: req, respondToBankPaymentOffer: grp };
  useProvideOwnerCommands(BA.bankOfferCommandsAtom, cmds);
  return {
    applyBankPaymentOfferSnapshot: snap,
    getBankPaymentOfferForSettlement: (m: Msg) => setl(os(), m, pubkeyFor, me),
    isBankPaymentOfferCanceled: (id: Oid) => canceled(offers, id),
    requestBankPaymentOffer: req,
    respondToBankPaymentOfferWithGroupState: grp,
  };
};
export const useActiveBankPaymentOfferContacts = () => {
  const [os, { contactIdFor }] = [useOffers(), useCids()];
  return (nowSec: number) => {
    const a = PP.activeBankPaymentOffers(os, nowSec);
    const ids = [...a.peers].flatMap((p) => contactIdFor(p) ?? []);
    return { contactIds: new Set(ids), nextExpiryAtSec: a.nextExpiryAtSec };
  };
};
export const useRecentBankPaymentOfferOutcomes = () => {
  const [os, { contactIdFor }, me] = [useOffers(), useCids(), useMe()];
  return useMemo(() => {
    const out = new Map<string, readonly PP.BankPaymentOfferOutcome[]>();
    for (const [p, l] of me ? recentByPeer(os, me, nowSeconds(), 3) : []) {
      const id = contactIdFor(p);
      if (id) out.set(id, l);
    }
    return out;
  }, [contactIdFor, me, os]);
};
export const useBankOfferCommands = () => {
  const c = LR.useAtomValue(BA.bankOfferCommandsAtom);
  return {
    requestBankPaymentOffer: async (r: BA.BankPaymentOfferRequest) =>
      (await c?.read().requestBankPaymentOffer(r)) ?? null,
    respondToBankPaymentOffer: async (m: Msg, s: St, o?: RespOpts) =>
      (await c?.read().respondToBankPaymentOffer(m, s, o)) ?? false,
  };
};
export const useBankPaymentOfferSettlement = () => {
  const [os, { pubkeyFor }, me] = [useOffers(), useCids(), useMe()];
  const c = useBankOfferCommands();
  return {
    getBankPaymentOfferForSettlement: (m: Msg) => setl(os, m, pubkeyFor, me),
    isBankPaymentOfferCanceled: (id: Oid) => canceled(os, id),
    respondToBankPaymentOfferWithGroupState: c.respondToBankPaymentOffer,
  };
};
