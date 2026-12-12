import * as L from "@linky-fit/linkstr";
import { Option, Schema as S } from "effect";
import * as Q from "../bankQr/bankPayment";

export const BANK_PAYMENT_OFFER_PHASE_TTL_SEC = 300;
export const BANK_PAYMENT_OFFER_EXTENSION_SEC = 60;
export const BANK_PAYMENT_OFFER_DEFAULT_RECIPIENT_COUNT = 2;
export const BANK_PAYMENT_OFFER_MIN_RECIPIENT_COUNT = 1;
export const BANK_PAYMENT_OFFER_MAX_RECIPIENT_COUNT = 10;
export const BANK_PAYMENT_OFFER_DEFAULT_STAGGER_DELAY_SEC = 0;
export const BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC = 0;
export const BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC = 30;
export const BANK_PAYMENT_OFFER_STAGGER_DELAY_STEP_SEC = 5;
export const PROFILE_STATUS_CURRENCIES = Q.BANK_PAYMENT_OFFER_CURRENCIES;
export type ProfileStatusCurrency = Q.BankPaymentOfferCurrency;

type Cur = Q.BankPaymentOfferCurrency;
type Status = L.BankOfferStatus;
type Ev = L.BankOfferInboxEvent;
type Pk = L.Pubkey;
type OId = L.BankOfferId;
const N = null;
const CURS = Q.BANK_PAYMENT_OFFER_CURRENCIES;
const isCur = Q.isBankPaymentOfferCurrency;
const ST =
  "offered accepted bank_details_sent bank_paid declined accepted_by_other canceled settled".split(
    " ",
  );
const rank = (s: Status) => ST.indexOf(s);
const isOffSt = (s: Status) => !/^(accepted|bank_paid|declined)$/.test(s);
const isTerm = (s: Status) => rank(s) >= 4;
const isWholeEnd = (s: Status) => s === "canceled" || s === "settled";
export const hasBankPaymentOfferTimedPhase = (s: Status) => !isTerm(s);
const clamp = (v: number, lo: number, hi: number, fb: number) =>
  Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fb;
export const clampBankPaymentOfferRecipientCount = (v: number) =>
  clamp(v, 1, 10, 2);
export const clampBankPaymentOfferStaggerDelaySec = (v: number) =>
  clamp(v, 0, 30, 0);

const NonBlank = S.String.check(S.makeFilter((v) => v.trim() !== ""));
const PosFin = S.Finite.check(S.isGreaterThan(0));
const isPos = S.is(PosFin);
const nonEmpty = (v: unknown) =>
  typeof v === "string" && v.trim() ? v.trim() : N;
const posInt = (v: unknown) => (isPos(v) && v >= 1 ? Math.trunc(v) : undefined);
const posUnix = (v: unknown): L.UnixSeconds | undefined => {
  const n = posInt(v);
  return n && L.isUnixSeconds(n) ? n : undefined;
};
const u = (v?: number | null) => (v != null && L.isUnixSeconds(v) ? v : N);

export type BankPaymentOfferInfo = {
  amountSat: number | null;
  amountText: string;
  bankPaidAtSec: number | null;
  currency: Cur | null;
  expiresAtSec: number | null;
  extensionSec: number | null;
  initiatedAtSec: number | null;
  offerId: OId;
  offererPublicKey: Pk | null;
  spdPayload: string | null;
  status: Status;
  statusUpdatedAtSec: number | null;
  text: string;
};
export type BankPaymentOffer = BankPaymentOfferInfo & {
  acceptedAtSec: number | null;
  bankDetailsSentAtSec: number | null;
  clientId: L.ClientId | null;
  content: string;
  createdAtSec: number;
  offererPublicKey: Pk;
  peer: Pk;
  snapshotId: L.RumorId;
};
type Info = BankPaymentOfferInfo;
type Offer = BankPaymentOffer;
type Offers = readonly Offer[];
type Phase = Pick<Info, "expiresAtSec" | "status" | "statusUpdatedAtSec">;
type Stamp = Pick<Info, "bankPaidAtSec" | "status">;

// Fixed Czech wire copy for clients that only display `text`.
const OFFER_TEXT: Record<Status, (a: string) => string> = {
  accepted: () => "Nabídka byla přijata. Platební údaje se odesílají.",
  accepted_by_other: () =>
    "Někdo jiný přijal nabídku rychleji. Pro tebe tedy končí.",
  bank_details_sent: (a) =>
    `Platební údaje jsou připravené. Zaplať ${a} do 5 minut.`,
  bank_paid: (a) =>
    `Bankovní platba za ${a} byla označena jako zaplacená. Zkontroluj ji a odešli saty.`,
  canceled: () => "Nabídka byla zrušena. Bankovní platbu už neposílej.",
  declined: (a) => `Nabídka platby za ${a} byla odmítnuta`,
  offered: (a) => `Zaplatíš za mě bankovní platbu ve výši ${a}?`,
  settled: (a) => `Platba za ${a} byla dokončena`,
};
const msgText = (amt: string, st: Status, ext?: number | null) =>
  isPos(ext)
    ? `Potřebuji víc času (+${Math.trunc(ext)} s).`
    : OFFER_TEXT[st](amt);
const OfferWire = S.StructWithRest(
  S.Struct({
    amountText: NonBlank,
    offerId: L.BankOfferId,
    status: L.BankOfferStatus,
    type: S.Literal("linky.bank_payment_offer"),
  }),
  [S.Record(S.String, S.Unknown)],
);
const decodeRaw = S.decodeUnknownOption(S.fromJsonString(OfferWire));
const decodePk = S.decodeUnknownOption(L.Pubkey);
const decodeDraft = S.decodeUnknownOption(L.BankOfferDraft);
export const readBankPaymentOfferCurrency = (v: unknown) => {
  const c = nonEmpty(v)?.toUpperCase() ?? "";
  return isCur(c) ? c : N;
};
const decodeOffer = (content: string): Info | null => {
  if (!content.trimStart().startsWith("{")) return N;
  const m = Option.getOrNull(decodeRaw(content));
  if (!m) return N;
  const amountText = m.amountText.trim();
  const spdPayload = nonEmpty(m["spdPayload"]);
  const qr = spdPayload ? Q.getBankPaymentOfferCurrency(spdPayload) : N;
  const g = (k: string) => posInt(m[k]) ?? N;
  return {
    amountSat: isPos(m["amountSat"]) ? Math.round(m["amountSat"]) : N,
    amountText,
    bankPaidAtSec: g("bankPaidAtSec"),
    currency: readBankPaymentOfferCurrency(m["currency"]) ?? qr,
    expiresAtSec: g("expiresAtSec"),
    extensionSec: g("extensionSec"),
    initiatedAtSec: g("initiatedAtSec"),
    offerId: m.offerId,
    offererPublicKey: Option.getOrNull(decodePk(m["offererPublicKey"])),
    spdPayload,
    status: m.status,
    statusUpdatedAtSec: g("statusUpdatedAtSec"),
    text: nonEmpty(m["text"]) ?? OFFER_TEXT[m.status](amountText),
  };
};
type Opt<T> = { [K in keyof T]?: T[K] | null | undefined };
type Snap = Opt<Omit<Info, "currency" | "offererPublicKey">> &
  Pick<Info, "amountText" | "offerId" | "status"> & {
    currency?: string | null | undefined;
    offerer: Pk;
  };
export const bankOfferContentFromSnapshot = (s: Snap) =>
  L.encodeBankOfferContent({
    amountSat: s.amountSat ?? N,
    amountText: s.amountText,
    bankPaidAtSec: u(s.bankPaidAtSec),
    currency: s.currency ?? N,
    expiresAtSec: u(s.expiresAtSec),
    extensionSec: s.extensionSec ?? N,
    initiatedAtSec: u(s.initiatedAtSec),
    offerId: s.offerId,
    offerer: s.offerer,
    spdPayload: s.spdPayload ?? N,
    status: s.status,
    statusUpdatedAtSec: u(s.statusUpdatedAtSec),
    text: s.text ?? msgText(s.amountText, s.status, s.extensionSec),
  });

const expiresAt = (o: Phase, at: number) => {
  if (isTerm(o.status)) return N;
  if (o.expiresAtSec && o.expiresAtSec > 0) return o.expiresAtSec;
  const u0 = o.statusUpdatedAtSec;
  const t = u0 && u0 > 0 ? u0 : at;
  return Number.isFinite(t) && t > 0 ? Math.trunc(t) + 300 : N;
};
const isExpired = (o: Phase, at: number, now: number) => {
  const e = expiresAt(o, at);
  return e !== N && now >= e;
};
const expired = (o: Offer, now: number) => isExpired(o, o.createdAtSec, now);
const bankPaidAt = (o: Stamp & { statusUpdatedAtSec: number | null }) =>
  o.bankPaidAtSec ?? (o.status === "bank_paid" ? o.statusUpdatedAtSec : N);
const showsDet = (i: Stamp) =>
  /^bank_(details_sent|paid)$/.test(i.status) || i.bankPaidAtSec !== N;
const showsAcc = (i: Stamp) => i.status === "accepted" || showsDet(i);
const updatedAt = (o: Offer) => o.statusUpdatedAtSec ?? o.createdAtSec;
export const bankPaymentOffersOf = (offers: Offers, id: OId) =>
  offers.filter((o) => o.offerId === id);
const findOffer = (offers: Offers, peer: Pk, id: OId) =>
  offers.find((o) => o.peer === peer && o.offerId === id) ?? N;
export const newBankPaymentOfferClientId = () =>
  L.ClientId.make(crypto.randomUUID());

const mkDraft = (
  a: Record<string, unknown>,
  amt: string,
  status: Status,
  ext?: number,
) => {
  const o: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(a)) if (v !== undefined) o[k] = v;
  o["amountText"] = amt;
  o["clientId"] = newBankPaymentOfferClientId();
  o["status"] = status;
  o["text"] = msgText(amt, status, ext);
  if (ext) o["extensionSec"] = ext;
  return Option.getOrNull(decodeDraft(o));
};
type OfferedArgs = Pick<Info, "amountSat" | "amountText" | "offerId"> & {
  currency?: Cur | null;
  expiresAtSec?: number | null;
  offerer: Pk;
  to: Pk;
};
export const bankPaymentOfferedDraft = (a: OfferedArgs) =>
  a.to === a.offerer
    ? N
    : mkDraft(
        {
          ...a,
          amountSat: posInt(a.amountSat),
          currency: a.currency ?? undefined,
          expiresAtSec: posUnix(a.expiresAtSec),
        },
        a.amountText.trim(),
        "offered",
      );
export type BankPaymentOfferResponseOptions = {
  expiresAtSec?: number | null;
  extensionSec?: number | null;
  spdPayload?: string | null;
  withPush?: boolean;
};
const responseDraft = (
  o: Offer,
  st: Status,
  me: Pk,
  now: number,
  opts: BankPaymentOfferResponseOptions = {},
) => {
  if (o.peer === me || isOffSt(st) !== (o.offererPublicKey === me)) return N;
  const spd = (opts.spdPayload ?? o.spdPayload ?? "").trim() || undefined;
  return mkDraft(
    {
      amountSat: posInt(o.amountSat),
      bankPaidAtSec: posUnix(bankPaidAt(o)),
      currency: o.currency ?? undefined,
      expiresAtSec: posUnix(opts.expiresAtSec),
      initiatedAtSec: posUnix(o.initiatedAtSec ?? o.createdAtSec),
      offerId: o.offerId,
      offerer: o.offererPublicKey,
      pushMark: opts.withPush,
      sentAt: posUnix(Math.max(now, updatedAt(o))),
      spdPayload: spd,
      to: o.peer,
    },
    o.amountText,
    st,
    posInt(opts.extensionSec),
  );
};

export type BankPaymentOfferState = { offers: Offers; pending: readonly Ev[] };
type State = BankPaymentOfferState;
export const emptyBankPaymentOfferState: State = { offers: [], pending: [] };
export type AppliedBankPaymentOfferSnapshot = { event: Ev; offer: Offer };
export type BankPaymentOfferSnapshotResult = {
  accepted: readonly AppliedBankPaymentOfferSnapshot[];
  state: State;
};
type Meta = Pick<Ev, "clientId" | "sentAt" | "snapshotId"> & {
  content: string;
  peer: Pk;
};
const snapPeer = (e: Ev): Pk =>
  e._tag === "BankOfferSnapshotReceived" ? e.from : e.to;
const upsert = (offers: Offers, o: Offer) => [
  ...offers.filter((x) => x.peer !== o.peer || x.offerId !== o.offerId),
  o,
];
const stamp = (k: Offer | null, i: Stamp, at: number) => ({
  acceptedAtSec: k?.acceptedAtSec ?? (showsAcc(i) ? at : N),
  bankDetailsSentAtSec: k?.bankDetailsSentAtSec ?? (showsDet(i) ? at : N),
});
const withStamp = (st: State, k: Offer, i: Stamp, at: number) => {
  const m = stamp(k, i, at);
  const eq =
    m.acceptedAtSec === k.acceptedAtSec &&
    m.bankDetailsSentAtSec === k.bankDetailsSentAtSec;
  return eq ? st : { ...st, offers: upsert(st.offers, { ...k, ...m }) };
};
const mkOffer = (k: Offer | null, info: Info, offerer: Pk, m: Meta): Offer => ({
  ...info,
  ...stamp(k, info, m.sentAt),
  clientId: m.clientId,
  content: m.content,
  createdAtSec: k ? Math.min(k.createdAtSec, m.sentAt) : m.sentAt,
  offererPublicKey: offerer,
  peer: m.peer,
  snapshotId: m.snapshotId,
});
const isStale = (k: Offer, ev: Pick<Ev, "sentAt" | "status">, off: boolean) => {
  // Offerer's choice overrides a pending acceptance regardless of timestamp.
  if (off && ev.status === "accepted_by_other" && k.status === "accepted")
    return false;
  const at = updatedAt(k);
  const bad =
    !off &&
    ev.status !== "bank_paid" &&
    k.status !== "offered" &&
    k.status !== ev.status;
  const old =
    ev.sentAt < at || (ev.sentAt === at && rank(ev.status) < rank(k.status));
  return old || (isWholeEnd(k.status) && ev.status !== k.status) || bad;
};
const hasWholeEnd = (g: Offers) => g.some((o) => isWholeEnd(o.status));
const applySnap = (
  st: State,
  ev: Ev,
  me: Pk,
  now: number,
): BankPaymentOfferSnapshotResult => {
  const noop = { accepted: [], state: st };
  const peer = snapPeer(ev);
  const { offerId, offerer, sentAt, snapshotId, status } = ev;
  const isOff =
    (ev._tag === "BankOfferSnapshotReceived" ? ev.from : me) === offerer;
  const same = bankPaymentOffersOf(st.offers, offerId);
  const k = findOffer(st.offers, peer, offerId);
  const badTerms =
    k !== N &&
    (k.amountSat !== ev.amountSat ||
      k.amountText !== ev.amountText ||
      k.initiatedAtSec !== ev.initiatedAtSec);
  const badOwner =
    isOff !== isOffSt(status) || (offerer !== peer && offerer !== me);
  if (badOwner || same.some((o) => o.offererPublicKey !== offerer) || badTerms)
    return noop;
  const wait =
    !k ||
    (status === "bank_paid" && !/^bank_(details_sent|paid)$/.test(k.status));
  if (!isOff && wait) {
    const rest = st.pending.filter((p) => p.snapshotId !== snapshotId);
    const pending = [...rest, ev].slice(-256);
    return { accepted: [], state: { ...st, pending } };
  }
  if (k && isStale(k, ev, isOff))
    return { accepted: [], state: withStamp(st, k, ev, sentAt) };
  const bankPaidAtSec = status === "bank_paid" ? sentAt : N;
  const { expiresAtSec, extensionSec, spdPayload, currency } = k ?? {};
  const fix =
    isOff || !k
      ? {}
      : { bankPaidAtSec, expiresAtSec, extensionSec, spdPayload, currency };
  const snapObj = { ...ev, statusUpdatedAtSec: sentAt, ...fix };
  const content = bankOfferContentFromSnapshot(snapObj);
  const info = decodeOffer(content);
  if (!info?.offererPublicKey) return noop;
  if (
    !isTerm(info.status) &&
    (hasWholeEnd(same) || isExpired(info, sentAt, now))
  )
    return noop;
  const meta = { ...ev, content, peer };
  const offer = mkOffer(k, info, info.offererPublicKey, meta);
  let next: State = {
    offers: upsert(st.offers, offer),
    pending: st.pending.filter((p) => p.snapshotId !== snapshotId),
  };
  const accepted: AppliedBankPaymentOfferSnapshot[] = [{ event: ev, offer }];
  if (!isOff) return { accepted, state: next };
  const q = next.pending
    .filter((x) => x.offerId === offerId && snapPeer(x) === peer)
    .sort((a, b) => a.sentAt - b.sentAt);
  for (const p of q) {
    const st2 = { ...next, pending: next.pending.filter((c) => c !== p) };
    const r = applySnap(st2, p, me, now);
    next = r.state;
    accepted.push(...r.accepted);
  }
  return { accepted, state: next };
};
const applyReceipt = (st: State, peer: Pk, r: L.BankOfferReceipt) => {
  const info = decodeOffer(r.content);
  if (!info?.offererPublicKey) return { offer: N, state: st };
  const k = findOffer(st.offers, peer, info.offerId);
  if (k && isStale(k, r, isOffSt(info.status)))
    return { offer: k, state: withStamp(st, k, info, r.sentAt) };
  const meta = { ...r, peer, snapshotId: r.rumorId };
  const offer = mkOffer(k, info, info.offererPublicKey, meta);
  return { offer, state: { ...st, offers: upsert(st.offers, offer) } };
};

const groupBy = <K, T>(xs: readonly T[], key: (x: T) => K) =>
  xs.reduce(
    (m, x) => m.set(key(x), [...(m.get(key(x)) ?? []), x]),
    new Map<K, T[]>(),
  );
const minBy = <T>(xs: readonly T[], cmp: (a: T, b: T) => number) =>
  [...xs].sort(cmp)[0] ?? N;
const byUpd = (a: Offer, b: Offer) => updatedAt(a) - updatedAt(b);
const own = (offers: Offers, me: Pk) =>
  offers.filter((o) => o.offererPublicKey === me);
const ownByOffer = (offers: Offers, me: Pk) =>
  groupBy(own(offers, me), (o) => o.offerId);
const hasDet = (o: Offer) => o.bankDetailsSentAtSec !== N;
export type ActiveBankPaymentOffers = {
  nextExpiryAtSec: number | null;
  peers: ReadonlySet<Pk>;
};
export const activeBankPaymentOffers = (offers: Offers, now: number) => {
  const peers = new Set<Pk>();
  let next: number | null = N;
  for (const g of groupBy(offers, (o) => o.offerId).values())
    if (!hasWholeEnd(g))
      for (const o of g) {
        if (isTerm(o.status)) continue;
        const e = expiresAt(o, o.createdAtSec);
        if (e !== N && now >= e) continue;
        if (e !== N) next = next === N ? e : Math.min(next, e);
        peers.add(o.peer);
      }
  return { nextExpiryAtSec: next, peers };
};
export const isBankPaymentOfferCanceled = (offers: Offers, id: OId) =>
  offers.some((o) => o.offerId === id && o.status === "canceled");
export type BankPaymentOfferResponderStep = {
  candidate: Offer | null;
  ended: boolean;
  losers: Offers;
  offerId: OId;
  winner: Offer | null;
};
export const bankPaymentOfferResponderSteps = (offers: Offers, me: Pk) =>
  Array.from(ownByOffer(offers, me), ([offerId, g]) => {
    if (hasWholeEnd(g))
      return { candidate: N, ended: true, losers: [], offerId, winner: N };
    const byD = (a: Offer, b: Offer) =>
      (a.bankDetailsSentAtSec ?? 0) - (b.bankDetailsSentAtSec ?? 0);
    const byA = (a: Offer, b: Offer) =>
      byUpd(a, b) || a.peer.localeCompare(b.peer);
    const winner = minBy(g.filter(hasDet), byD);
    const accs = g.filter((o) => o.status === "accepted");
    const candidate = winner ? N : minBy(accs, byA);
    const chosen = winner ?? candidate;
    const isL = (o: Offer) =>
      o.peer !== chosen?.peer && /^(offered|accepted)$/.test(o.status);
    const losers = chosen ? g.filter(isL) : [];
    return { candidate, ended: false, losers, offerId, winner };
  });
export type BankPaymentOfferDetailsPin = { delivered: boolean; peer: Pk };
const detailsRecipient = (
  s: BankPaymentOfferResponderStep,
  pin: BankPaymentOfferDetailsPin | null,
) => {
  if (s.ended || pin?.delivered) return N;
  if (!pin) return s.candidate;
  const all = [s.winner, s.candidate, ...s.losers];
  const p = all.find((o) => o?.peer === pin.peer);
  if (!p || (s.winner && s.winner !== p)) return N;
  return /^(accepted|bank_details_sent)$/.test(p.status) ? p : N;
};
const hasWork = (offers: Offers, me: Pk, now: number) =>
  [...ownByOffer(offers, me).values()].some(
    (g) =>
      !g.some((o) => isWholeEnd(o.status) || hasDet(o)) &&
      g.some((o) => o.status === "accepted" && !expired(o, now)),
  );
export type BankPaymentOfferExpiryGroup = {
  expiresAtSec: number;
  offers: Offers;
};
const ownExpiries = (offers: Offers, me: Pk, now: number) => {
  const live = own(offers, me).filter((o) => !isTerm(o.status));
  return Array.from(groupBy(live, (o) => o.offerId).values(), (g) => {
    const top = Math.max(...g.map((o) => rank(o.status)));
    const exps = g
      .filter((o) => rank(o.status) === top)
      .map((o) => expiresAt(o, o.createdAtSec) ?? now);
    return { expiresAtSec: Math.max(...exps), offers: g };
  });
};
export type BankPaymentOfferGroupResponse = { offer: Offer; withPush: boolean };
export type BankPaymentOfferGroupResponses = {
  alreadyDone: boolean;
  targets: readonly BankPaymentOfferGroupResponse[];
};
export const bankPaymentOfferGroupResponses = (
  offers: Offers,
  id: OId,
  next: "canceled" | "settled",
) => {
  const g = bankPaymentOffersOf(offers, id);
  const byP = (a: Offer, b: Offer) =>
    rank(b.status) - rank(a.status) || byUpd(a, b);
  const active = g.filter((o) => rank(o.status) >= 1 && rank(o.status) <= 3);
  const push = next === "canceled" ? minBy(active, byP) : N;
  const need = (o: Offer) =>
    o.status !== next && !(next === "canceled" && o.status === "settled");
  const targets = g
    .filter(need)
    .map((offer) => ({ offer, withPush: offer === push }));
  return { alreadyDone: g.some((o) => o.status === next), targets };
};
export type BankPaymentOfferOutcome = "unaccepted" | "canceled" | "settled";
const outcomeOf = (o: Offer): BankPaymentOfferOutcome | null => {
  if (o.status === "settled" && bankPaidAt(o) !== N) return "settled";
  return hasDet(o) ? "canceled" : o.acceptedAtSec === N ? "unaccepted" : N;
};
const recentOutcomes = (offers: Offers, me: Pk, now: number, limit: number) => {
  const out = new Map<Pk, BankPaymentOfferOutcome[]>();
  const byNew = (a: Offer, b: Offer) =>
    b.createdAtSec - a.createdAtSec || b.offerId.localeCompare(a.offerId);
  for (const [peer, g] of groupBy(own(offers, me), (o) => o.peer)) {
    const recent: BankPaymentOfferOutcome[] = [];
    for (const o of g.sort(byNew)) {
      if (recent.length >= limit) break;
      if (!isTerm(o.status) && !expired(o, now)) continue;
      const res = outcomeOf(o);
      if (res) recent.unshift(res);
    }
    if (recent.length) out.set(peer, recent);
  }
  return out;
};

export const BankPaymentOfferStaggerRecord = S.Struct({
  amountSat: S.NullOr(PosFin),
  amountText: NonBlank,
  currency: S.optional(S.NullOr(S.Literals(CURS))),
  createdAtSec: PosFin,
  expiresAtSec: PosFin,
  offerId: L.BankOfferId,
  ownerPubkey: L.Pubkey,
  pending: S.Array(S.Struct({ dueAtSec: PosFin, peer: L.Pubkey })),
});
export type BankPaymentOfferStaggerRecord =
  typeof BankPaymentOfferStaggerRecord.Type;
type StaggerRec = BankPaymentOfferStaggerRecord;
type StaggerArgs = Pick<
  Info,
  "amountSat" | "amountText" | "currency" | "offerId"
> & {
  delaySec: number;
  firstSentAtSec: number;
  ownerPubkey: Pk;
  peers: readonly Pk[];
};
const staggerQueue = (a: StaggerArgs): StaggerRec | null => {
  if (!a.peers.length) return N;
  const { delaySec: d, firstSentAtSec: t, peers, ...rest } = a;
  const pending = peers.map((peer, i) => ({ dueAtSec: t + (i + 1) * d, peer }));
  return { ...rest, createdAtSec: t, expiresAtSec: t + 300, pending };
};
const staggerExpired = (r: StaggerRec, now: number) =>
  r.createdAtSec > now || now >= r.expiresAtSec;
const staggerOpen = (r: StaggerRec, offers: Offers) =>
  !bankPaymentOffersOf(offers, r.offerId).some(
    (o) => o.status !== "offered" && o.status !== "declined",
  );
export type BankPaymentOfferStaggerDue = {
  alreadyOffered: readonly Pk[];
  nextDueAtSec: number | null;
  send: readonly Pk[];
};
const staggerDue = (r: StaggerRec, offers: Offers, now: number) => {
  const alreadyOffered: Pk[] = [];
  const send: Pk[] = [];
  let next: number | null = N;
  for (const { dueAtSec: d, peer } of r.pending)
    if (d > now) next = next === N ? d : Math.min(next, d);
    else
      (findOffer(offers, peer, r.offerId) ? alreadyOffered : send).push(peer);
  return { alreadyOffered, nextDueAtSec: next, send };
};

export const parseProfileGeneralStatus = (
  status?: string | null,
): { currencies: Cur[]; text: string | null } => {
  const s = nonEmpty(status);
  if (!s) return { currencies: [], text: N };
  const lines = s.split(/\r?\n/);
  const last = nonEmpty(lines.at(-1))?.toUpperCase();
  const parts = last ? last.split(/\s*,\s*/).filter(Boolean) : [];
  const allOk = parts.every((p) => isCur(p) || p === "BTC" || p === "USD");
  const ok = parts.length > 0 && new Set(parts).size === parts.length && allOk;
  const text = nonEmpty(lines.slice(0, -1).join("\n"));
  return ok
    ? { currencies: parts.filter(isCur), text }
    : { currencies: [], text: s };
};
export const buildProfileGeneralStatus = (p: {
  currencies: readonly Cur[];
  text: string | null | undefined;
}) => {
  const list = CURS.filter((c) => p.currencies.includes(c)).join(", ");
  return [nonEmpty(p.text), list].filter(Boolean).join("\n") || N;
};
export const advertisedProxyPaymentCurrencies = (
  doc: Pick<L.ListingsDocument, "proxyPaymentCurrencies"> | null,
  status?: string | null,
) => {
  const l = doc?.proxyPaymentCurrencies;
  return l === undefined
    ? parseProfileGeneralStatus(status).currencies
    : CURS.filter((c) => l.includes(c));
};

export {
  applyReceipt as applyBankPaymentOfferReceipt,
  applySnap as applyBankPaymentOfferSnapshot,
  bankPaidAt as bankPaymentOfferBankPaidAtSec,
  decodeOffer as decodeBankPaymentOffer,
  detailsRecipient as bankPaymentOfferDetailsRecipient,
  expiresAt as bankPaymentOfferExpiresAtSec,
  findOffer as findBankPaymentOffer,
  hasWork as hasPendingBankPaymentOfferResponderWork,
  isExpired as isBankPaymentOfferExpired,
  isOffSt as isOffererBankPaymentOfferStatus,
  isTerm as isTerminalBankPaymentOfferStatus,
  isWholeEnd as isWholeOfferTerminalStatus,
  msgText as bankPaymentOfferMessageText,
  ownExpiries as ownBankPaymentOfferExpiries,
  rank as bankPaymentOfferStatusRank,
  recentOutcomes as recentBankPaymentOfferOutcomesByPeer,
  responseDraft as bankPaymentOfferResponseDraft,
  showsAcc as showsBankPaymentOfferAcceptance,
  showsDet as showsBankPaymentOfferBankDetails,
  snapPeer as bankPaymentOfferSnapshotPeer,
  staggerDue as bankPaymentOfferStaggerDue,
  staggerExpired as isBankPaymentOfferStaggerRecordExpired,
  staggerOpen as isBankPaymentOfferStaggerQueueOpen,
  staggerQueue as bankPaymentOfferStaggerQueue,
  updatedAt as offerUpdatedAtSec,
};
