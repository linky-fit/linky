import * as LS from "@linky-fit/linkstr";
import * as LR from "@linky-fit/linkstr-react";
import * as S from "@linky-fit/linksync";
import { ContactId, type ConversationsRepository } from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import * as PP from "@linky-fit/proxy-payment";
import {
  decodeBankPaymentOffer as isOffer,
  type AppliedBankPaymentOfferSnapshot as Snap,
} from "@linky-fit/proxy-payment";
import { Cause, Effect, Exit, Result, Schema } from "effect";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { diag, msSince } from "../diagnostics";
import type { I18nKey, Translate } from "../i18n/index";
import * as CI from "../lib/chat";
import * as LCon from "../lib/contacts";
import * as SW from "../lib/misc";
import { allWrites, NO_WRITE, runWrite, type WriteOutcome } from "../lib/misc";
import * as Auto from "../lib/wallet";
import type { KeyValuePort } from "../platform";
import * as SCon from "../state/contacts";
import * as BA from "../state/messages";
import type { EditChatContext, ReplyContext } from "../state/messages";
import { currentPubkeyAtom, logApp as log } from "../state/session";
import * as AT from "../utils";
import * as H from "./misc";
import type { SaveCashuFromTextOptions as SaveOpts } from "./wallet";

export type { EditChatContext, ReplyContext };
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
type Msg = AT.LocalNostrMessage;
const { useAtomValue: useV, useAtomSet: useSet } = LR;
const STATE = BA.bankPaymentOfferStateAtom;
const useOffers = () => useV(STATE, (s) => s.offers);
const useCids = () => useV(BA.contactPubkeysAtom);
const useMe = () => useV(currentPubkeyAtom);
const [L_S, L_D] = [
  Auto.BANK_PAYMENT_OFFER_STAGGER_LOCK_KEY_PREFIX,
  Auto.BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX,
];
const {
  ownBankPaymentOfferExpiries: ownExp,
  isBankPaymentOfferStaggerQueueOpen: qOpen,
  bankPaymentOfferStaggerDue: qDue,
  bankPaymentOfferResponderSteps: respSteps,
  bankPaymentOfferResponseDraft: respDraft,
  isBankPaymentOfferCanceled: canceled,
  bankPaymentOfferDetailsRecipient: detailsTo,
  hasPendingBankPaymentOfferResponderWork: hasWork,
  recentBankPaymentOfferOutcomesByPeer: recentByPeer,
} = PP;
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
  const [id, p] = [
    PP.decodeBankPaymentOffer(m.content)?.offerId,
    pk(m.contactId),
  ];
  return id && p ? PP.findBankPaymentOffer(os, p, id) : null;
};
const setl = (os: Offers, m: Msg, pk: PkFor, me: string | null) => {
  const o = find(os, m, pk);
  return o?.offererPublicKey === me && o.status === "bank_paid" ? o : null;
};
const isDue = (os: Offers, pk: Pk, id: Oid) => {
  const n = AT.nowSeconds();
  return ownExp(os, pk, n).some(
    (g) => g.expiresAtSec <= n && g.offers.some((o) => o.offerId === id),
  );
};
const decodeText = Schema.decodeUnknownResult(LS.MessageText);
const resolvePeer = async (
  nsec: string | null,
  ct: AT.ContactIdentityRowLike | null,
  setStatus: (s: string) => void,
  t: Translate,
) => {
  if (!nsec) return (setStatus(t("profileMissingNpub")), null);
  const id = ct && (await LCon.resolveNostrChatIdentity(nsec, ct));
  if (!id || !LS.isPubkey(id.contactPubHex))
    return (setStatus(t("chatMissingContactNpub")), null);
  return { ...id, to: id.contactPubHex };
};
export const useBankPaymentOffers = (p: {
  active?: boolean;
  leaveDueOffersToExpiry?: boolean;
  currentNsec: string | null;
  setStatus: (status: string | null) => void;
  storage: Auto.BankPaymentOfferStorage;
  t: Translate;
}) => {
  const { setStatus: setS, storage: st, t } = p;
  const { sendBankOffer } = LR.useLinkstrCommands();
  const me = p.currentNsec
    ? (LS.identityFromNsec(p.currentNsec)?.pubkey ?? null)
    : null;
  const watcher = (p.active ?? true) ? me : null;
  const { contactIdFor, pubkeyFor } = useCids();
  const [setDef, reg, offers] = [
    useSet(BA.bankOfferDefaultsAtom),
    H.useRegistry(),
    useOffers(),
  ];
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
    const d = respDraft(o, status, me, AT.nowSeconds(), opts);
    if (!d) return fail();
    try {
      if (status === "bank_details_sent") {
        if (
          !(await st.reserveBankPaymentOfferBankDetails({
            offerId: o.offerId,
            ownerPubkey: me,
            peer: o.peer,
          }))
        )
          return fail();
        const l = { pubkey: o.peer, client: d.clientId ?? "" };
        const pl = { crossTabLock: st.canLockAcrossTabs(), peer: o.peer };
        emit(
          "recipientPinned",
          "proxy payment bank details are pinned to one recipient",
          o.offerId,
          l,
          pl,
        );
      }
      return (await pub(o.peer, d)) ? true : fail();
    } catch (e) {
      return (err(e, "publish failed"), false);
    }
  };
  const snap = (ev: LS.BankOfferInboxEvent) => {
    if (!me) return [];
    const cur = read();
    const r = PP.applyBankPaymentOfferSnapshot(cur, ev, me, AT.nowSeconds());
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
    const [cur, now] = [os(), AT.nowSeconds()];
    const due: typeof recs = [];
    let next = Infinity;
    for (const r of recs) {
      if (!qOpen(r, cur)) {
        st.forgetBankPaymentOfferStaggerQueue(r.offerId);
        const s = `proxy payment offer is no longer open — dropped ${r.pending.length} queued recipients`;
        emit("staggerDropped", s, r.offerId, {
          pubkey: r.pending.map((x) => x.peer),
        });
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
        const d = qDue(l, os(), AT.nowSeconds());
        const dq = [...d.alreadyOffered];
        const arg = { ...l, currency: l.currency ?? null, offerer: myPub };
        for (const peer of d.send) {
          if (stop()) return;
          const sent = await send({ ...arg, to: peer });
          if (!sent) continue;
          dq.push(peer);
          const s = "proxy payment offer extended to the next queued recipient";
          emit(
            "staggerExtended",
            s,
            l.offerId,
            { pubkey: peer },
            { sentAtSec: sent.createdAtSec },
          );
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
      const ids = await st.readBankPaymentOfferIdsForSpdPayload({
        ownerPubkey: me,
        spdPayload,
      });
      const [now, qs] = [AT.nowSeconds(), readQ(me)];
      for (const id of ids) {
        const ts = PP.bankPaymentOffersOf(os(), id);
        const [live] = PP.activeBankPaymentOffers(ts, now).peers;
        const peer =
          live ??
          (qs.some((r) => r.offerId === id && qOpen(r, ts))
            ? ts[0]?.peer
            : null);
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
    const delaySec = PP.clampBankPaymentOfferStaggerDelaySec(
      Number(args.staggerDelaySec ?? 0),
    );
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
      const [offerId, ownerPubkey] = [
        LS.BankOfferId.make(AT.makeLocalId()),
        me,
      ];
      const singleTabRiskAccepted = args.singleTabRiskAccepted === true;
      if (spdPayload)
        await st.rememberBankPaymentOfferSpdPayload({
          offerId,
          ownerPubkey,
          singleTabRiskAccepted,
          spdPayload,
        });
      const b = {
        amountSat,
        amountText,
        currency: PP.readBankPaymentOfferCurrency(args.currency),
        offerId,
        offerer: me,
      };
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
      const q = PP.bankPaymentOfferStaggerQueue({
        ...b,
        delaySec,
        firstSentAtSec,
        ownerPubkey,
        peers,
      });
      if (q) void (st.rememberBankPaymentOfferStaggerQueue(q), kS());
      setDef({
        recipientCount: PP.clampBankPaymentOfferRecipientCount(
          args.contacts.length,
        ),
        staggerDelaySec: delaySec,
      });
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
      await st.forgetBankPaymentOfferSpdPayloads(
        steps.flatMap((s) => (s.ended ? [s.offerId] : [])),
      );
      for (const s of steps) {
        if (stop()) return null;
        if (s.ended || (!s.winner && !s.candidate)) continue;
        if (p.leaveDueOffersToExpiry && isDue(os(), myPub, s.offerId)) continue;
        await lock(L_D, s.offerId, async () => {
          const oid = s.offerId;
          const cur = () =>
            respSteps(os(), myPub).find((x) => x.offerId === oid);
          const rec = await st.readBankPaymentOfferSpdRecord({
            offerId: oid,
            ownerPubkey: myPub,
          });
          const stp = cur();
          const to = rec && stp && detailsTo(stp, rec.pin ?? null);
          if (rec && to) {
            if (
              await res(to, "bank_details_sent", { spdPayload: rec.spdPayload })
            )
              await st.markBankPaymentOfferBankDetailsDelivered({
                offerId: oid,
                peer: to.peer,
              });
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
      : owed || hasWork(os(), myPub, AT.nowSeconds())
        ? 30_000
        : null;
  });
  const kE = H.useSerialPasses(watcher, async (myPub, stop) => {
    const now = AT.nowSeconds();
    let nextAt = Infinity;
    for (const g of ownExp(os(), myPub, now)) {
      if (g.expiresAtSec > now) nextAt = Math.min(nextAt, g.expiresAtSec);
      else for (const o of g.offers) if (!stop()) await res(o, "canceled");
    }
    return waitMs(nextAt);
  });
  useEffect(() => void (kR(), kS(), kE()), [kE, kR, kS, offers]);
  H.useProvideOwnerCommands(BA.bankOfferCommandsAtom, {
    requestBankPaymentOffer: req,
    respondToBankPaymentOffer: grp,
  });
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
    return {
      contactIds: new Set([...a.peers].flatMap((p) => contactIdFor(p) ?? [])),
      nextExpiryAtSec: a.nextExpiryAtSec,
    };
  };
};
export const useRecentBankPaymentOfferOutcomes = () => {
  const [os, { contactIdFor }, me] = [useOffers(), useCids(), useMe()];
  return useMemo(() => {
    const out = new Map<string, readonly PP.BankPaymentOfferOutcome[]>();
    for (const [p, l] of me ? recentByPeer(os, me, AT.nowSeconds(), 3) : []) {
      const id = contactIdFor(p);
      if (id) out.set(id, l);
    }
    return out;
  }, [contactIdFor, me, os]);
};
export const useBankOfferCommands = () => {
  const c = useV(BA.bankOfferCommandsAtom);
  return {
    requestBankPaymentOffer: async (r: BA.BankPaymentOfferRequest) =>
      (await c?.read().requestBankPaymentOffer(r)) ?? null,
    respondToBankPaymentOffer: async (m: Msg, s: St, o?: RespOpts) =>
      (await c?.read().respondToBankPaymentOffer(m, s, o)) ?? false,
  };
};
export const useBankPaymentOfferSettlement = () => {
  const [os, { pubkeyFor }, me, c] = [
    useOffers(),
    useCids(),
    useMe(),
    useBankOfferCommands(),
  ];
  return {
    getBankPaymentOfferForSettlement: (m: Msg) => setl(os, m, pubkeyFor, me),
    isBankPaymentOfferCanceled: (id: Oid) => canceled(os, id),
    respondToBankPaymentOfferWithGroupState: c.respondToBankPaymentOffer,
  };
};
export const useCashuMessageAutoAccept = (p: {
  autoAcceptedChatMessageIdsRef: React.MutableRefObject<Set<string>>;
  cashuIsBusy: boolean;
  cashuTokensHydratedRef: React.MutableRefObject<boolean>;
  chatOpen: boolean;
  chatMessages: readonly Msg[];
  getCashuTokenMessageInfo: (
    text: string,
  ) => { isHiddenTestMint: boolean; isValid: boolean; tokenRaw: string } | null;
  isCashuTokenKnownAny: (tokenRaw: string) => boolean;
  isCashuTokenStored: (tokenRaw: string) => boolean;
  kv: KeyValueStorage;
  nostrBootstrapReady: boolean;
  nostrMessagesRecent: readonly Msg[];
  saveCashuFromText: (text: string, options?: SaveOpts) => Promise<void>;
}) => {
  const { messagesByContactId: byCid } = useV(BA.messagesByContactAtom);
  const ready = !p.cashuIsBusy && p.nostrBootstrapReady;
  useEffect(() => {
    if (!ready || !p.cashuTokensHydratedRef.current) return;
    const { isCashuTokenKnownAny: known, isCashuTokenStored: stored } = p;
    const seen = p.autoAcceptedChatMessageIdsRef.current;
    const scan = (msgs: readonly Msg[]) => {
      let resolved: ReadonlySet<string> | null = null;
      for (const m of msgs) {
        if (m.direction !== "in") continue;
        const [k, c] = [Auto.cashuAutoAcceptKey(m), m.content];
        if (!k || seen.has(k) || isOffer(c) || CI.parsePrivateImageMessage(c))
          continue;
        const info = p.getCashuTokenMessageInfo(c);
        if (!info || info.isHiddenTestMint) continue;
        resolved ??= Auto.readResolvedCashuAutoAcceptKeys(p.kv);
        const rid = m.id.trim();
        if (resolved.has(k) || (rid !== "" && resolved.has(rid))) continue;
        seen.add(k);
        const tok = info.tokenRaw;
        if (!info.isValid || known(tok) || stored(tok)) continue;
        const [contactId, requestId] = [
          m.contactId.trim(),
          Auto.paymentRequestIdOfPayment(c),
        ];
        if (requestId) {
          const linked =
            Auto.requestIdFulfilledBy(m, byCid.get(contactId) ?? []) !== null;
          const sum = linked
            ? "Linked an incoming payment to the user's payment request"
            : "An incoming payment names a request id the user did not send in this conversation";
          const links = {
            paymentRequest: requestId,
            contact: m.contactId,
            ...(m.rumorId && { rumor: m.rumorId }),
          };
          log(
            `paymentRequest.payment${linked ? "Linked" : "Unlinked"}`,
            sum,
            null,
            links,
          );
        }
        const onResolved = (r: string) =>
          r === "terminal" && Auto.markCashuAutoAcceptResolved(p.kv, m);
        return void p.saveCashuFromText(tok, {
          automatic: true,
          ...(contactId && { contactId }),
          ...(requestId && { requestId }),
          onResolved,
        });
      }
    };
    if (p.chatOpen) scan([...p.chatMessages].reverse());
    scan(p.nostrMessagesRecent);
  }, [byCid, p, ready]);
};
type SetS = React.SetStateAction<string>;
export const useChatDraft = (id: string): [string, React.Dispatch<SetS>] => {
  const [ds, set] = LR.useAtom(BA.chatDraftsAtom);
  const setD = useCallback(
    (n: SetS) =>
      set((c) =>
        BA.withChatEntry(id, typeof n === "function" ? n(c[id] ?? "") : n)(c),
      ),
    [id, set],
  );
  return [ds[id] ?? "", setD];
};
export const useSetChatDraftOf = () => {
  const set = useSet(BA.chatDraftsAtom);
  return (id: string, d: string) => set(BA.withChatEntry(id, d));
};
export const chatMessageCopyText = (s: string, t: Translate): string => {
  const img = CI.parsePrivateImageMessage(s);
  return img ? CI.privateImagePreviewText(t, img) : CI.chatMessagePlainText(s);
};
export const useChatReadCursorSync = (p: {
  chatMessages: readonly Msg[];
  conversations: Pick<ConversationsRepository, "ensureDirect" | "markSeen">;
  documentVisible: boolean;
  hydrated: boolean;
  route: AT.RouteWithOptionalId;
  selectedContact: { chatLastSeenAtSec?: number | null; id: ContactId } | null;
  observedIds?: ReadonlySet<string> | undefined;
}): void => {
  const wRef = useRef(new Map<string, number>());
  const {
    chatMessages: msgs,
    conversations: c,
    documentVisible: vis,
    hydrated: hyd,
    observedIds: obs,
    route,
    selectedContact: ct,
  } = p;
  useEffect(() => {
    if (!vis || !hyd || route.kind !== "chat" || !ct) return;
    const cid = ct.id.trim();
    if (!cid || cid !== (route.id ?? "").trim()) return;
    const st = ct.chatLastSeenAtSec ?? 0;
    const last = Math.max(
      Number.isFinite(st) && st > 0 ? st : 0,
      wRef.current.get(cid) ?? 0,
    );
    const target =
      obs === undefined
        ? CI.resolveChatLastSeenAdvance(
            CI.summarizeConversationReadTimes(msgs),
            last || null,
          )
        : CI.readCursorUpTo(msgs, obs, last);
    if (target === null || !Number.isSafeInteger(target) || target <= 0) return;
    const map = wRef.current;
    map.set(cid, target);
    const warn = "[linky][conversations] read cursor write failed";
    void runWrite(
      Effect.flatMap(c.ensureDirect(ct.id), (x) => c.markSeen(x.id, target)),
    ).then((r) => !r.ok && (map.delete(cid), console.warn(warn, r)));
  }, [c, ct, hyd, msgs, obs, route, vis]);
};
export const useRestoreContactsWithUnread = (p: {
  accountHydrated: boolean;
  contacts: readonly {
    readonly id: ContactId;
    readonly archivedAtSec: number | null;
  }[];
}) => {
  const unread = useV(SCon.unreadByContactIdAtom);
  const { restoreContact } = LR.useAtomSuspense(
    SCon.contactsCommandsAtom,
  ).value;
  const busy = useRef(new Set<string>());
  useEffect(() => {
    if (!p.accountHydrated) return;
    for (const c of CI.contactsToRestore(p.contacts, unread)) {
      const id = c.id.trim();
      if (busy.current.has(id)) continue;
      busy.current.add(id);
      void restoreContact(c.id).finally(() => busy.current.delete(id));
    }
  }, [p.accountHydrated, p.contacts, restoreContact, unread]);
};
export const usePendingUnknownContactAdd = ({
  contacts: cs,
  onSaved,
  reassign,
}: {
  contacts: readonly { readonly id: string; readonly npub?: string | null }[];
  reassign: (from: string, to: string) => Promise<number>;
  onSaved: (contactId: string) => void;
}) => {
  const reg = H.useRegistry();
  useEffect(() => {
    const a = reg.get(SCon.pendingUnknownContactAddAtom);
    const hit =
      a &&
      cs.find(
        (c) =>
          c.id && AT.normalizeNpubIdentifier(c.npub ?? "") === a.targetNpub,
      );
    if (!a || !hit?.id) return;
    reg.set(SCon.pendingUnknownContactAddAtom, null);
    void (reassign(a.sourceContactId, hit.id), onSaved(hit.id));
  }, [cs, onSaved, reassign, reg]);
};
export const useDeleteChatMessage = (s: {
  currentNsec: string | null;
  markLocalNostrMessageDeleted: (m: Msg) => Promise<WriteOutcome>;
  selectedContact: AT.ContactIdentityRowLike | null;
  setStatus: (status: string) => void;
  t: Translate;
}) => {
  const { enqueueOutbox } = LR.useLinkstrCommands();
  return async (m: Msg) => {
    const [mid, rid] = [m.id.trim(), (m.rumorId ?? "").trim()];
    if (!mid) return;
    void s.markLocalNostrMessageDeleted(m);
    if (!LS.isRumorId(rid)) return;
    const err = (msg: string) => s.setStatus(`${s.t("errorPrefix")}: ${msg}`);
    try {
      const peer = await resolvePeer(
        s.currentNsec,
        s.selectedContact,
        s.setStatus,
        s.t,
      );
      if (!peer) return;
      const draft = new LS.DeleteMessageDraft({
        to: peer.to,
        deleteOf: rid,
        deleteOfKind: CI.parsePrivateImageMessage(m.content) ? "image" : "text",
        clientId: LS.ClientId.make(AT.makeLocalId()),
      });
      const ex = await enqueueOutbox({
        op: { _tag: "chat.delete", draft },
        ref: LS.OutboxRef.make(`deletion:${mid}`),
      });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      const links = {
        rumor: ex.value.rumorId,
        message: rid,
        contact: m.contactId,
      };
      log(
        "messages.deleted",
        "Deleted a message for both sides",
        { direction: m.direction },
        links,
      );
    } catch (e) {
      err(String(e ?? "unknown"));
    }
  };
};
export const useEditChatMessage = (s: {
  chatDraft: string;
  chatSendIsBusy: boolean;
  currentNsec: string | null;
  editContext: EditChatContext | null;
  route: { kind: string };
  selectedContact: AT.ContactIdentityRowLike | null;
  setChatDraft: (draft: string) => void;
  setChatSendIsBusy: (busy: boolean) => void;
  setEditContext: (ctx: EditChatContext | null) => void;
  setStatus: (status: string | null) => void;
  t: Translate;
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
}) => {
  const { enqueueOutbox } = LR.useLinkstrCommands();
  return async () => {
    const {
      editContext: ctx,
      selectedContact: ct,
      t,
      updateLocalNostrMessage: up,
    } = s;
    if (s.route.kind !== "chat" || !ct || !ctx || s.chatSendIsBusy) return;
    const [fromId, text] = [ctx.rumorId.trim(), s.chatDraft.trim()];
    if (!LS.isRumorId(fromId) || !text) return;
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    s.setChatSendIsBusy(true);
    try {
      const peer = await resolvePeer(s.currentNsec, ct, s.setStatus, t);
      if (!peer) return;
      const dec = decodeText(text);
      if (Result.isFailure(dec)) throw new Error("invalid message text");
      const cid = LS.ClientId.make(AT.makeLocalId());
      const mid = ctx.messageId;
      up(mid, {
        content: text,
        status: "pending",
        wrapId: `pending:edit:${cid}`,
        pubkey: peer.myPubHex,
        clientId: cid,
        rumorId: fromId,
        isEdited: true,
        editedAtSec: Math.ceil(Date.now() / 1e3),
        editedFromId: fromId,
        originalContent: ctx.originalContent.trim()
          ? ctx.originalContent
          : null,
      });
      s.setChatDraft("");
      s.setEditContext(null);
      const draft = new LS.EditMessageDraft({
        to: peer.to,
        editOf: fromId,
        content: dec.success,
        clientId: cid,
      });
      const ex = await enqueueOutbox({
        op: { _tag: "chat.edit", draft },
        ref: LS.OutboxRef.make(`message:${mid}`),
      });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      up(mid, { editedAtSec: ex.value.sentAt, rumorId: fromId });
      if (AT.browserReportsOffline()) s.setStatus(t("chatQueued"));
    } catch (e) {
      err(String(e ?? "unknown"));
    } finally {
      s.setChatSendIsBusy(false);
    }
  };
};
export const useEmojiSearchIndex = (enabled: boolean, lang: AT.Lang) => {
  const [st, set] = useState<{ i: CI.EmojiSearchIndex; l: AT.Lang } | null>(
    null,
  );
  const ready = st?.l === lang;
  useEffect(() => {
    if (!enabled || ready) return;
    let on = true;
    CI.loadEmojiSearchIndex(lang).then(
      (i) => on && set({ i, l: lang }),
      () => {},
    );
    return () => void (on = false);
  }, [enabled, ready, lang]);
  return ready ? st.i : null;
};
const NONE: AT.AppendedRow = { id: "", written: NO_WRITE };
const ok = <T>(r: { ok: true; value: T } | { ok: false }) =>
  r.ok ? r.value : null;
export const useMessageWrites = ({
  conversations: c,
  unknownSenders: u,
}: {
  readonly conversations: S.ConversationsRepository;
  readonly unknownSenders: S.UnknownSendersRepository;
}) => {
  const cw = LR.useAtomSuspense(BA.chatWritesAtom).value;
  const reg = H.useRegistry();
  const w = cw.queueWrite;
  const rm = (id: string): Promise<WriteOutcome> => {
    const rid = ok(S.ReactionId.fromUnknown(id));
    return rid ? w("reaction removal", c.reactions.remove(rid)) : NO_WRITE;
  };
  const appendLocalNostrReaction: AT.AppendLocalNostrReaction = (r) => {
    const [mid, pk, em] = [
      AT.trimString(r.messageId),
      AT.trimString(r.reactorPubkey),
      AT.trimString(r.emoji),
    ];
    if (!mid || !pk || !em) return NONE;
    const [wid, cid] = [AT.trimString(r.wrapId), AT.trimString(r.clientId)];
    const hit = reg
      .get(BA.localReactionsAtom)
      .find(
        (x) =>
          (cid && AT.trimString(x.clientId) === cid) ||
          (wid && AT.trimString(x.wrapId) === wid) ||
          (AT.trimString(x.messageId) === mid &&
            AT.trimString(x.reactorPubkey) === pk &&
            AT.trimString(x.emoji) === em &&
            x.createdAtSec === r.createdAtSec),
      );
    if (hit) return { id: AT.trimString(hit.id), written: NO_WRITE };
    const tg = cw
      .latestMessages()
      .find((m) => AT.trimString(m.rumorId) === mid);
    const cId = tg && ok(S.ContactId.fromUnknown(tg.contactId));
    if (!cId) return NONE;
    const id =
      LS.isRumorId(wid) && LS.isPubkey(pk)
        ? S.nostrReactionIdFor(wid, pk)
        : S.createId<"Reaction">();
    const row = CI.toReactionWriteRow(
      id,
      S.directConversationIdFor(cId),
      r,
      wid || `pending:${AT.makeLocalId()}`,
    );
    if (!row) return NONE;
    return {
      id,
      written: w(
        "reaction",
        Effect.flatMap(c.ensureDirect(cId), () =>
          c.reactions.insertIfAbsent(row),
        ),
      ),
    };
  };
  const updateLocalNostrReaction: AT.UpdateLocalNostrReaction = (id, up) => {
    const rid = ok(S.ReactionId.fromUnknown(AT.trimString(id)));
    if (!rid) return NO_WRITE;
    const eff = Effect.flatMap(c.reactions.byId(rid), (cur) => {
      if (!cur)
        return Effect.fail(
          new S.RowNotFound({ scope: "messages", table: "reaction", id: rid }),
        );
      const pl = CI.buildReactionUpdate(rid, up, cur);
      return pl ? c.reactions.update(rid, CI.toReactionPatch(pl)) : Effect.void;
    });
    return w("reaction update", eff);
  };
  return {
    removeNostrReaction: rm,
    appendLocalNostrReaction,
    updateLocalNostrReaction,
    softDeleteLocalNostrReaction: (id: string) =>
      void (AT.trimString(id) && rm(AT.trimString(id))),
    markLocalNostrMessageDeleted: (m: Msg) => {
      const mid = ok(S.MessageId.fromUnknown(m.id));
      if (!mid) return NO_WRITE;
      const patch = {
        content: CI.DELETED_MESSAGE_CONTENT,
        deletedAtSec: AT.nowSeconds(),
        originalContent: null,
        replyToContent: null,
      };
      const tgt = LCon.isUnknownContactId(m.contactId) ? u : c.messages;
      const ws = [w("message deletion", tgt.update(mid, patch))];
      const rid = AT.trimString(m.rumorId);
      if (rid)
        for (const r of reg.get(BA.localReactionsAtom))
          if (AT.trimString(r.messageId) === rid) ws.push(rm(r.id));
      return allWrites(ws);
    },
    removeLocalNostrMessagesByContactId: (cid: string) => {
      const nid = AT.trimString(cid);
      if (!nid) return;
      const pk = LCon.readUnknownContactIdPubkey(nid);
      if (pk) {
        const tap = (n: number) =>
          Effect.sync(() =>
            log(
              "unknownSenders.removed",
              `Removed ${n} messages of an unknown sender`,
              { removed: n },
              { pubkey: pk },
            ),
          );
        return void w(
          "unknown sender removal",
          Effect.tap(u.removeSender(pk), tap),
        );
      }
      for (const m of reg.get(BA.contactMessagesAtom)) {
        if (AT.trimString(m.contactId) !== nid) continue;
        const mid = ok(S.MessageId.fromUnknown(m.id));
        if (mid) void w("message removal", c.messages.remove(mid));
      }
    },
  };
};
export const useInboxMessageState = (p: {
  conversations: S.ConversationsRepository;
  unknownSenders: S.UnknownSendersRepository;
}) => {
  const [msgs, stored, rxs] = [
    useV(BA.localMessagesAtom),
    useV(BA.storedReactionsAtom),
    useV(BA.localReactionsAtom),
  ];
  const cw = LR.useAtomSuspense(BA.chatWritesAtom).value;
  const { removeNostrReaction: rm, ...writes } = useMessageWrites(p);
  const keysRef = useRef(new Set<string>());
  useEffect(() => cw.syncLatestMessages(msgs), [cw, msgs]);
  useEffect(() => void (keysRef.current = new Set(stored.seenKeys)), [stored]);
  return {
    ...writes,
    appendLocalNostrMessage: cw.appendLocalNostrMessage,
    chatWrites: cw,
    knownReactionKeysRef: keysRef,
    latestMessages: cw.latestMessages,
    nostrMessagesLocal: msgs,
    nostrReactionsLocal: rxs,
    updateLocalNostrMessage: cw.updateLocalNostrMessage,
    writtenOf: cw.writtenOf,
    softDeleteLocalNostrReactionsByWrapIds: (wrapIds: readonly string[]) => {
      const targets = new Set(wrapIds.map(AT.trimString).filter(Boolean));
      const ws: Array<Promise<WriteOutcome>> = [];
      for (const r of rxs) {
        const w = AT.trimString(r.wrapId);
        if (!targets.has(w)) continue;
        const k = CI.storedReactionKey(r.reactorPubkey, w);
        if (k !== null) keysRef.current.add(k);
        ws.push(rm(r.id));
      }
      return allWrites(ws);
    },
    storeRetractedReaction: (rid: LS.RumorId, pk: LS.Pubkey) => {
      keysRef.current.add(CI.reactionKey(pk, rid));
      const id = S.nostrReactionIdFor(rid, pk);
      const rx = p.conversations.reactions;
      const ins = rx.removeIfAbsent({ id, reactorPubkey: pk, wrapId: rid });
      const onIns = (written: boolean) =>
        Effect.sync(() => {
          if (written)
            log(
              "reactions.retractionStored",
              "Stored the removal of a reaction that has not arrived yet",
              null,
              {
                rumor: rid,
                reaction: id,
                pubkey: pk,
              },
            );
        });
      const eff = rx
        .remove(id)
        .pipe(Effect.catchTag("RowNotFound", () => Effect.tap(ins, onIns)));
      return cw.queueWrite("reaction retraction", eff);
    },
  };
};
type Omitted =
  | "identitySinceSec"
  | "isBlockedPubkey"
  | "messages"
  | "visibleSinceSec"
  | "resolveContactId"
  | "findContactId"
  | "nowSec"
  | "findContact"
  | "knownReactionKeys"
  | "myPubkey"
  | "reactions"
  | "state";
type Out = Promise<SW.WriteOutcome>;
type OfferEv = LS.BankOfferInboxEvent;
type CtxAll = CI.ChatInboxContext &
  CI.ReactionInboxContext &
  CI.SeenReceiptInboxContext &
  CI.InboxNotificationsContext;
type InboxParams = Omit<CtxAll, Omitted> & {
  applyAppMessage: (ev: LS.AppMessageReceived, del: LS.InboxDelivery) => Out;
  applyBankPaymentOfferSnapshot: (ev: OfferEv) => readonly Snap[];
  contacts: readonly CI.InboxContactRowLike[];
  currentNsec: string | null;
  enabled: boolean;
  kv: KeyValuePort;
  messagesVisibleSinceSec: number | null;
  latestMessages: () => readonly Msg[];
  nostrMessagesLocal: readonly Msg[];
  knownReactionKeysRef: React.MutableRefObject<Set<string>>;
  nostrReactionsLocal: readonly AT.LocalNostrReaction[];
};
type Idx = {
  c: InboxParams["contacts"] | null;
  m: Map<string, CI.InboxContact>;
};
const ownSnap = (e: OfferEv) => e._tag === "OwnBankOfferSnapshotConfirmed";
export const useLinkstrInboxSync = (p: InboxParams) => {
  const setHandler = useSet(LR.wrapInboxHandlerAtom);
  LR.useAtomMount(LR.wrapInboxAtom);
  const { currentNsec, enabled, nostrMessagesLocal: msgs } = p;
  const myPub = currentNsec
    ? (LS.identityFromNsec(currentNsec.trim())?.pubkey ?? null)
    : null;
  const rxRef = useRef(CI.createReactionInboxSessionState());
  const sinceRef = useRef<number | null>(null);
  const idxRef = useRef<Idx>({ c: null, m: new Map() });
  const build = (me: LS.Pubkey): CtxAll => {
    const findContact = (pk: string): CI.InboxContact | null => {
      if (idxRef.current.c !== p.contacts)
        idxRef.current = { c: p.contacts, m: CI.buildContactIndex(p.contacts) };
      const hex = LCon.normalizePubkeyHex(pk);
      return (hex && idxRef.current.m.get(hex)) || null;
    };
    const cidOf = (pk: string) => findContact(pk)?.id ?? null;
    return {
      ...p,
      identitySinceSec: sinceRef.current,
      isBlockedPubkey: (pk: string) => LCon.isBlockedPubkey(p.kv, pk),
      messages: p.latestMessages(),
      visibleSinceSec: p.messagesVisibleSinceSec,
      resolveContactId: cidOf,
      findContactId: cidOf,
      findContact,
      nowSec: AT.nowSeconds(),
      knownReactionKeys: p.knownReactionKeysRef.current,
      myPubkey: me,
      reactions: p.nostrReactionsLocal,
      state: rxRef.current,
    };
  };
  const dispatch = (ev: LS.WrapInboxEvent, del: LS.InboxDelivery): Out => {
    if (!enabled || myPub === null) return SW.FOR_NOW;
    const ctx = build(myPub);
    const cut = sinceRef.current;
    const peerCid = (pk: string) =>
      ctx.findContact(pk)?.id ?? LCon.buildUnknownContactId(pk);
    switch (ev._tag) {
      case "ReactionAdded":
      case "OwnReactionConfirmed":
      case "ReactionRetracted":
      case "OwnRetractionConfirmed":
        return CI.processReactionInboxEvent(ev, ctx);
      case "ChatMessageReceived": {
        const h = CI.applyChatMessageReceived(ev, ctx);
        if (!h.inserted) return h.written;
        if (del === "live") CI.notifyInsertedChatMessage(h.inserted, ctx);
        return SW.allWrites([
          h.written,
          CI.retryDeferredReactions(build(myPub)),
        ]);
      }
      case "OwnChatMessageConfirmed":
        return CI.applyOwnChatMessageConfirmed(ev, ctx);
      case "ChatMessageDeleted":
      case "OwnChatMessageDeletionConfirmed":
        return CI.applyChatMessageDeletion(ev, ctx);
      case "PaymentNoticeReceived": {
        if (ctx.isBlockedPubkey(ev.from)) return SW.FOR_NOW;
        if (cut !== null && ev.sentAt < cut) return SW.NO_WRITE;
        const cid = peerCid(ev.from);
        if (cid) CI.handlePaymentNoticeReceived(ev, cid, del, ctx);
        return SW.NO_WRITE;
      }
      case "BankOfferSnapshotReceived":
      case "OwnBankOfferSnapshotConfirmed": {
        if (cut !== null && ev.sentAt < cut) return SW.NO_WRITE;
        const peer = ownSnap(ev) ? ev.to : ev.from;
        if (ctx.isBlockedPubkey(peer)) return SW.FOR_NOW;
        const cid = peerCid(peer);
        if (!cid) return SW.NO_WRITE;
        const acc = p.applyBankPaymentOfferSnapshot(ev);
        if (!acc.length) {
          const links = { rumor: ev.snapshotId, offer: ev.offerId };
          log(
            "bankOffer.snapshotNotAuthorized",
            "Bank offer snapshot lacks matching authorization",
            { status: ev.status },
            links,
          );
          return SW.FOR_NOW;
        }
        const bm = { contactId: cid, delivery: del, peerPubkey: peer };
        for (const { event: e, offer: o } of acc)
          CI.notifyBankOfferSnapshot(
            o,
            {
              ...bm,
              isOutgoing: o.offererPublicKey === myPub,
              isSelfAuthored: ownSnap(e),
            },
            ctx,
          );
        return SW.FOR_NOW;
      }
      case "SeenReceiptReceived":
        return CI.applySeenReceiptReceived(ev, ctx);
      case "OwnSeenReceiptConfirmed":
        return CI.applyOwnSeenReceiptConfirmed(ev, ctx);
      case "AppMessageReceived":
        return p.applyAppMessage(ev, del);
      case "WrapDropped":
        return SW.NO_WRITE;
    }
  };
  const ref = H.useLatest({ build, dispatch, kv: p.kv });
  useEffect(() => {
    if (!enabled || !currentNsec || myPub === null) return;
    rxRef.current = CI.createReactionInboxSessionState();
    const { kv } = ref.current;
    sinceRef.current =
      AT.getInitialNostrIdentitySource(kv) === "custom"
        ? AT.getInitialNostrIdentitySwitchedAtSec(kv)
        : null;
    setHandler({
      since: LS.UnixSeconds.make(AT.nowSeconds() - 3 * 86400),
      onEvent: async (ev, del) => {
        const r = await ref.current.dispatch(ev, del);
        if (!r.ok) throw new Error(r.error);
        return r.forNow ? "for-now" : undefined;
      },
    });
    return () => setHandler(null);
  }, [currentNsec, enabled, myPub, ref, setHandler]);
  useEffect(
    () => void (myPub && CI.retryDeferredReactions(ref.current.build(myPub))),
    [msgs, myPub, ref],
  );
};
export const useMessagesCommands = () =>
  H.useAsyncAtom(BA.messagesCommandsAtom);
const sec = LS.UnixSeconds.make;
export const useObservedSeenReceiptSync = (p: {
  chatMessages: readonly Msg[];
  documentVisible: boolean;
  seenReceiptsEnabledAtSec: number | null;
  route: AT.RouteWithOptionalId;
  selectedContact: { id?: string | null; npub?: string | null } | null;
  observedIds: ReadonlySet<string>;
  sentReceipts: CI.SentSeenReceipts | undefined;
}): void => {
  const { sendLatestSeenReceipt: sendLatest } = LR.useLinkstrCommands();
  const n = AT.normalizeNpubIdentifier(p.selectedContact?.npub ?? "");
  const [peer, sr] = [n ? LS.decodeNpub(n) : null, p.sentReceipts];
  const sender = useMemo(() => {
    if (peer === null || !sr) return null;
    const mk = (w: { sinceSec: number; seenUpToSec: number } | null) =>
      w &&
      new LS.SeenReceiptDraft({
        to: peer,
        sinceSec: sec(w.sinceSec),
        seenUpToSec: sec(w.seenUpToSec),
        recipientFirst: true,
      });
    return CI.makeSeenReceiptSender({
      confirmed: () => sr.windowsOf(peer),
      record: (w) => sr.record(peer, w),
      send: (now) =>
        sendLatest(() => mk(now())).then(
          (ex) => Exit.isSuccess(ex) && ex.value !== null,
          () => false,
        ),
      schedule: (fn, ms) => {
        const t = setTimeout(fn, ms);
        return () => clearTimeout(t);
      },
    });
  }, [peer, sendLatest, sr]);
  const cid = (p.selectedContact?.id ?? "").trim();
  const sinceSec = Math.floor(p.seenReceiptsEnabledAtSec ?? 0);
  const ok =
    p.documentVisible &&
    p.route.kind === "chat" &&
    cid !== "" &&
    cid === (p.route.id ?? "").trim() &&
    sinceSec > 0;
  const [m, o] = [p.chatMessages, p.observedIds];
  useEffect(
    () => sender?.update(ok ? { messages: m, observedIds: o, sinceSec } : null),
    [m, o, ok, sender, sinceSec],
  );
  useEffect(() => () => sender?.update(null), [sender]);
};
const okSec = (n: number) => Number.isSafeInteger(n) && n > 0;
export const usePeerSeenWindows = (p: {
  contacts: readonly {
    readonly id: string;
    readonly chatPeerSeenSinceSec?: number | null | undefined;
    readonly chatPeerSeenAtSec?: number | null | undefined;
  }[];
  conversations: ConversationsRepository;
  sentReceipts?: CI.SentSeenReceipts | undefined;
}) => {
  const [wRef, sRef] = [
    useRef(new Map<string, CI.PeerSeenWindow>()),
    useRef(new Map<string, number>()),
  ];
  const { conversations: cv, sentReceipts: sr } = p;
  return {
    sentUpToSecByPubkeyRef: sRef,
    recordSentSeenReceipt: (pk: string, up: number, since: number) => {
      const k = pk.trim();
      if (!k) return false;
      if (up > (sRef.current.get(k) ?? 0)) sRef.current.set(k, up);
      return sr?.record(k, { sinceSec: since, seenUpToSec: up }) ?? false;
    },
    getPeerSeenWindow: (cid: string): CI.PeerSeenWindow | null => {
      const r = p.contacts.find((c) => c.id.trim() === cid);
      const [s, a] = [r?.chatPeerSeenSinceSec ?? 0, r?.chatPeerSeenAtSec ?? 0];
      const st = s > 0 && a > s ? { sinceSec: s, seenUpToSec: a } : null;
      const w = wRef.current.get(cid);
      return !w ? st : !st || w.seenUpToSec >= st.seenUpToSec ? w : st;
    },
    advanceContactPeerSeen: (cid: string, w: CI.PeerSeenWindow) => {
      const id = ContactId.fromUnknown(cid);
      const atSec = w.seenUpToSec;
      if (!id.ok || !okSec(atSec)) return NO_WRITE;
      const sinceSec = okSec(w.sinceSec) ? w.sinceSec : null;
      const map = wRef.current;
      map.set(cid, w);
      const out = runWrite(
        Effect.flatMap(cv.ensureDirect(id.value), (c) =>
          cv.setPeerSeen(c.id, { sinceSec, atSec }),
        ),
      );
      void out.then(
        (r) =>
          !r.ok &&
          (map.delete(cid),
          console.warn("[linky][conversations] peer seen write failed", r)),
      );
      return out;
    },
  };
};
export type ChatSendOutcome = "enqueued" | "failed" | "stored";
export interface ChatPrivateImages<F extends CI.PickedFile = File> {
  readonly rejectionOf: (file: F) => I18nKey | null;
  readonly upload: (
    file: F,
    auth: { readonly privateKey: Uint8Array },
  ) => Promise<LS.PrivateImage>;
}
type SendOpts<F extends CI.PickedFile> = {
  clearDraft?: boolean;
  clearReplyContext?: boolean;
  imageFile?: F | null;
  replyContext?: ReplyContext | null;
  text?: string;
};
const OK_ROUTES = new Set(["chat", "contactPay", "bankPaymentOffer"]);
export function useSendChatMessage<F extends CI.PickedFile = File>(s: {
  appendLocalNostrMessage: AT.AppendLocalNostrMessage;
  attachedListing: LS.SharedListing | null;
  chatDraft: string;
  clearAttachedListing: () => void;
  chatSendIsBusy: boolean;
  currentNsec: string | null;
  route: { kind: string };
  replyContext: ReplyContext | null;
  readReplyContext: () => ReplyContext | null;
  selectedContact: AT.ContactIdentityRowLike | null;
  setReplyContext: React.Dispatch<React.SetStateAction<ReplyContext | null>>;
  setChatDraft: React.Dispatch<React.SetStateAction<string>>;
  setChatSendIsBusy: (busy: boolean) => void;
  setStatus: (status: string | null) => void;
  t: Translate;
  triggerChatScrollToBottom: (messageId?: string) => void;
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
  privateImages: ChatPrivateImages<F> | null;
  reportEnqueued?:
    | ((e: { clientId: LS.ClientId; rumorId: LS.RumorId }) => void)
    | undefined;
}) {
  const { enqueueOutbox } = LR.useLinkstrCommands();
  return async (opts?: SendOpts<F>): Promise<ChatSendOutcome> => {
    const { selectedContact: ct, t, privateImages: imgs } = s;
    const fail = (m?: string) => (m && s.setStatus(m), "failed" as const);
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    if (!OK_ROUTES.has(s.route.kind) || !ct || s.chatSendIsBusy)
      return "failed";
    const file = opts?.imageFile ?? null;
    const listing = file || opts?.text !== undefined ? null : s.attachedListing;
    const note = (opts?.text ?? s.chatDraft).trim();
    const text = listing ? LS.sharedListingMessageText(listing, note) : note;
    if ((!text && !file) || (file && !imgs)) return "failed";
    if (!s.currentNsec) return fail(t("profileMissingNpub"));
    const rej = file && imgs ? imgs.rejectionOf(file) : null;
    if (rej) return fail(t(rej));
    s.setChatSendIsBusy(true);
    const [st0, cidStr] = [performance.now(), String(ct.id)];
    diag("send.start", { contact: cidStr });
    const reply = opts?.replyContext ?? s.readReplyContext() ?? s.replyContext;
    const rid = (reply?.replyToId ?? "").trim();
    const clrD = opts?.clearDraft !== false;
    const clrR = (opts?.clearReplyContext ?? clrD) && rid !== "";
    const prevD = s.chatDraft;
    let [dTaken, rTaken, stored] = [false, false, false];
    if (clrD)
      s.setChatDraft((c) => (prevD && c === prevD ? ((dTaken = true), "") : c));
    if (clrR)
      s.setReplyContext((p) =>
        (p?.replyToId ?? "").trim() === rid ? ((rTaken = true), null) : p,
      );
    try {
      if (dTaken || rTaken) await AT.nextFrame();
      const peer = await resolvePeer(s.currentNsec, ct, s.setStatus, t);
      if (!peer) return "failed";
      const cid = LS.ClientId.make(AT.makeLocalId());
      const img =
        file && imgs
          ? await imgs.upload(file, { privateKey: peer.privBytes })
          : null;
      const replyTo = LS.isRumorId(rid) ? rid : undefined;
      const rootStr = (reply?.rootMessageId ?? "").trim();
      const rawRoot = rootStr || replyTo;
      const root = replyTo && LS.isRumorId(rawRoot) ? rawRoot : undefined;
      const sentAt = LS.UnixSeconds.make(AT.nowSeconds());
      const b = {
        to: peer.to,
        clientId: cid,
        sentAt,
        ...(replyTo && { replyTo }),
        ...(root && { root }),
      };
      let op: LS.OutboxOperation;
      if (img)
        op = {
          _tag: "chat.image",
          draft: new LS.ImageMessageDraft({ ...b, image: img }),
        };
      else {
        const dec = decodeText(text);
        if (Result.isFailure(dec)) throw new Error("invalid message text");
        op = {
          _tag: "chat.text",
          draft: new LS.TextMessageDraft({ ...b, content: dec.success }),
        };
      }
      const rumorId = LS.isPubkey(peer.myPubHex)
        ? LS.outboxRumorId(op, peer.myPubHex)
        : null;
      const rf = reply?.replyToId
        ? {
            replyToId: reply.replyToId,
            replyToContent: reply.replyToContent,
            rootMessageId: rootStr || reply.replyToId,
          }
        : {};
      const app = s.appendLocalNostrMessage({
        contactId: cidStr,
        direction: "out",
        content: img ? CI.privateImageMessageContent(img) : text,
        wrapId: `pending:${cid}`,
        rumorId,
        pubkey: peer.myPubHex,
        createdAtSec: sentAt,
        status: "pending",
        clientId: cid,
        ...rf,
      });
      const pid = app.id;
      if (!pid) throw new Error("failed to persist message");
      const stage = (k: string, f = {}) =>
        diag(`send.${k}`, {
          client: cid,
          message: pid,
          ms: msSince(st0),
          ...f,
        });
      stage("appended", { image: img !== null });
      s.triggerChatScrollToBottom(pid);
      const w = await app.written;
      stage("localWritten", { ok: w.ok });
      if (!w.ok) throw new Error(w.error);
      stored = true;
      if (listing) s.clearAttachedListing();
      await AT.nextFrame();
      const t0 = performance.now();
      const ex = await enqueueOutbox({
        op,
        ref: LS.OutboxRef.make(`message:${pid}`),
      });
      const ok = Exit.isSuccess(ex);
      stage("enqueued", {
        enqueueMs: msSince(t0),
        ok,
        rumor: ok ? ex.value.rumorId : null,
      });
      if (!ok) return (err(Cause.pretty(ex.cause)), "stored");
      const rId = ex.value.rumorId;
      if (rId !== rumorId) s.updateLocalNostrMessage(pid, { rumorId: rId });
      if (listing) {
        const { id, image, side } = listing.listing;
        const links = {
          contact: cidStr,
          message: pid,
          rumor: rId,
          pubkey: listing.author,
        };
        log(
          "listings.sharedSent",
          `Shared listing sent: ${side}`,
          {
            hasImage: image !== undefined,
            hasNote: note !== "",
            listingId: id,
          },
          links,
        );
      }
      s.reportEnqueued?.({ clientId: cid, rumorId: rId });
      if (AT.browserReportsOffline()) s.setStatus(t("chatQueued"));
      return "enqueued";
    } catch (e) {
      const k = CI.chatAttachmentErrorKey(e);
      return (k ? s.setStatus(t(k)) : err(String(e ?? "unknown")), "failed");
    } finally {
      if (!stored && clrD)
        s.setChatDraft((c) =>
          !dTaken ? c : c.trim() ? `${prevD}\n${c}` : prevD,
        );
      if (!stored && clrR)
        s.setReplyContext((p) => (rTaken && p === null ? reply : p));
      s.setChatSendIsBusy(false);
    }
  };
}
const isEmoji = Schema.is(LS.Emoji);
export const useSendReaction = (s: {
  appendLocalNostrReaction: AT.AppendLocalNostrReaction;
  currentNsec: string | null;
  reactionsByMessageId: ReadonlyMap<string, AT.LocalNostrReaction[]>;
  route: { kind: string };
  selectedContact: AT.ContactIdentityRowLike | null;
  setStatus: (status: string | null) => void;
  softDeleteLocalNostrReaction: (id: string) => void;
  t: Translate;
  updateLocalNostrReaction: AT.UpdateLocalNostrReaction;
}) => {
  const { enqueueOutbox, retractReaction } = LR.useLinkstrCommands();
  return async (a: {
    emoji: string;
    messageAuthorPubkey: string;
    messageRumorId: string;
    targetKind: LS.TargetKind;
  }) => {
    const { selectedContact: ct, t } = s;
    if (s.route.kind !== "chat" || !ct) return;
    const [rid, emoji, author] = [
      a.messageRumorId.trim(),
      a.emoji.trim(),
      a.messageAuthorPubkey.trim(),
    ];
    if (!LS.isRumorId(rid) || !isEmoji(emoji) || !LS.isPubkey(author)) return;
    const err = (m: string) => s.setStatus(`${t("errorPrefix")}: ${m}`);
    try {
      const peer = await resolvePeer(s.currentNsec, ct, s.setStatus, t);
      if (!peer) return;
      const [offline, to] = [AT.browserReportsOffline(), peer.to];
      const mine = (s.reactionsByMessageId.get(rid) ?? []).filter(
        (r) => r.reactorPubkey.trim() === peer.myPubHex,
      );
      if (mine.length) {
        for (const r of mine) s.softDeleteLocalNostrReaction(r.id);
        const [h, ...tl] = mine
          .map((r) => r.wrapId.trim())
          .filter(LS.isRumorId);
        if (
          h !== undefined &&
          !offline &&
          Exit.isFailure(
            await retractReaction(
              new LS.RetractionDraft({ to, reactionIds: [h, ...tl] }),
            ),
          )
        )
          s.setStatus(t("chatQueued"));
        if (mine.some((r) => r.emoji.trim() === emoji)) return;
      }
      const cid = LS.ClientId.make(AT.makeLocalId());
      const pid = s.appendLocalNostrReaction({
        messageId: rid,
        reactorPubkey: peer.myPubHex,
        emoji,
        createdAtSec: Math.ceil(Date.now() / 1e3),
        wrapId: `pending:${cid}`,
        clientId: cid,
        status: "pending",
      }).id;
      if (!pid) throw new Error("failed to persist reaction");
      const draft = new LS.ReactionDraft({
        to,
        target: rid,
        targetKind: a.targetKind,
        targetAuthor: author,
        emoji,
        clientId: cid,
      });
      const ex = await enqueueOutbox({
        op: { _tag: "reaction", draft },
        ref: LS.OutboxRef.make(`reaction:${pid}`),
      });
      if (Exit.isFailure(ex)) return err(Cause.pretty(ex.cause));
      s.updateLocalNostrReaction(pid, { wrapId: ex.value.rumorId });
      if (offline) s.setStatus(t("chatQueued"));
    } catch (e) {
      err(String(e ?? "unknown"));
    }
  };
};
export interface TokenMessage {
  amount: number;
  clientId: LS.ClientId;
  contactId: ContactId;
  contactNpub: string;
  mint: string;
  tokenText: string;
}
type Res = { status: "sent" | "queued" } | { status: "failed"; error: string };
export type SendTokenMessage = (m: TokenMessage) => Promise<Res>;
export const RELAY_ACCEPT_WAIT_MS = 10_000;
const [SENT, QUEUED] = [
  { status: "sent" } as const,
  { status: "queued" } as const,
];
const failTok = (error: string) => ({ status: "failed" as const, error });
const errOf = (e: unknown) => AT.getUnknownErrorMessage(e, "unknown");
const pubErr = (r: { publishErrors: ReadonlyArray<{ error: string }> }) =>
  r.publishErrors[0]?.error ?? null;
export const useSendTokenMessage = (params: {
  appendLocalNostrMessage: AT.AppendLocalNostrMessage;
  currentNpub: string | null;
  logPayStep: (step: string, data?: AT.PaymentLogData) => void;
  nostrMessagesLocal: readonly Msg[];
  updateLocalNostrMessage: AT.UpdateLocalNostrMessage;
}): SendTokenMessage => {
  const cmds = LR.useLinkstrCommands();
  const ref = H.useLatest(params);
  const queued = useRef(new Set<string>());
  useEffect(
    () =>
      CI.onMessageJobFailed((id) => {
        const c = ref.current.nostrMessagesLocal.find(
          (m) => m.id === id,
        )?.clientId;
        if (c !== undefined) queued.current.delete(c);
      }),
    [ref],
  );
  return async (m) => {
    const [cid, q] = [m.clientId, queued.current];
    const row = () =>
      ref.current.nostrMessagesLocal.find(
        (x) => x.direction === "out" && x.clientId === cid,
      );
    const isSent = () => row()?.status === "sent";
    if (isSent()) return SENT;
    if (q.has(cid)) return QUEUED;
    const s = ref.current;
    if (!s.currentNpub) return failTok("missing npub");
    q.add(cid);
    const batch = {
      amount: m.amount,
      clientId: cid,
      mint: m.mint,
      token: m.tokenText,
      unit: "sat" as const,
    };
    const req = {
      ...s,
      ...cmds,
      batches: [batch],
      contactId: m.contactId,
      contactNpub: m.contactNpub,
      currentNpub: s.currentNpub,
      pendingMessageId: row()?.id ?? null,
    };
    const err = await Auto.publishCashuMessagePayment(req).then(pubErr, errOf);
    if (err !== null) return (q.delete(cid), failTok(err));
    for (
      let w = 0;
      w < RELAY_ACCEPT_WAIT_MS && !isSent() && q.has(cid);
      w += 250
    )
      await AT.sleep(250);
    return isSent() ? SENT : q.has(cid) ? QUEUED : failTok("outbox job failed");
  };
};
const NPUB_RE =
  /(?:nostr:)?npub1[023456789acdefghjklmnpqrstuvwxyz]+(?:@npub\.cash)?/gi;
type Pics = Readonly<Record<string, string | null>>;
export const useUnknownSenderProfiles = ({
  chatMessages: msgs,
  enabled,
  kv,
  setNostrPictureByNpub: setPics,
  unknownContacts: ucs,
}: {
  chatMessages: readonly Msg[];
  enabled: boolean;
  kv: KeyValueStorage;
  setNostrPictureByNpub: React.Dispatch<React.SetStateAction<Pics>>;
  unknownContacts: ReadonlyArray<{ readonly npub?: string | null }>;
}) => {
  const [names, setNames] = LR.useAtom(SCon.unknownNamesAtom);
  const fly = useRef(new Set<string>());
  const namesRef = H.useLatest(names);
  const { fetchProfiles } = LR.useLinkstrCommands();
  const npubs = useMemo(() => {
    const raw = [
      ...ucs.map((c) => c.npub ?? ""),
      ...msgs.flatMap((m) => m.content.match(NPUB_RE) ?? []),
    ];
    return [
      ...new Set(raw.flatMap((r) => AT.normalizeNpubIdentifier(r) ?? [])),
    ];
  }, [msgs, ucs]);
  useEffect(() => {
    let stop = false;
    const apply = (n: string, meta: LS.ProfileMetadata | null) => {
      if (stop) return;
      const v = meta ? AT.getBestNostrName(meta) : null;
      setNames((x) => (x[n] !== undefined ? x : { ...x, [n]: v }));
      const url = LCon.getProfilePictureUrl(meta);
      if (url) setPics((x) => (n in x ? x : { ...x, [n]: url }));
    };
    void (async () => {
      const miss: string[] = [];
      for (const n of npubs) {
        if (namesRef.current[n] !== undefined) continue;
        const c = LCon.loadCachedProfile(kv, n);
        if (c) apply(n, c.metadata);
        else if (enabled && !fly.current.has(n)) miss.push(n);
      }
      if (!miss.length) return;
      miss.forEach((n) => fly.current.add(n));
      try {
        for (const [n, m] of await H.fetchAndCacheProfiles(
          kv,
          fetchProfiles,
          miss,
        ))
          apply(n, m);
      } finally {
        miss.forEach((n) => fly.current.delete(n));
      }
    })();
    return () => void (stop = true);
  }, [enabled, fetchProfiles, kv, namesRef, npubs, setNames, setPics]);
};
type Row<Id> = { readonly id: Id; readonly npub?: string | null };
export const useUnknownSenderReassignment = ({
  contacts: cs,
  hydrated: hyd,
  reassign,
  unknownSenders: us,
}: {
  contacts: readonly Row<ContactId>[];
  hydrated: boolean;
  reassign: (from: string, to: string) => Promise<number>;
  unknownSenders: readonly Row<string>[];
}): void => {
  useEffect(() => {
    if (!hyd) return;
    for (const u of us) {
      const [uid, npub] = [
        u.id.trim(),
        AT.normalizeNpubIdentifier(u.npub ?? ""),
      ];
      if (!uid || !npub) continue;
      const hit = cs.find((c) => {
        const cid = c.id.trim();
        return (
          cid &&
          cid !== uid &&
          AT.normalizeNpubIdentifier(c.npub ?? "") === npub
        );
      });
      if (hit) void reassign(uid, hit.id);
    }
  }, [cs, hyd, reassign, us]);
};
