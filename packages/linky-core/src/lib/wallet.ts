import { bip39MnemonicToSeed } from "@linky-fit/identity";
import * as LSH from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import type { PaymentRequestId as ReqId } from "@linky-fit/linkshu/payment-request";
import * as LSTR from "@linky-fit/linkstr";
import type { EnqueueOutboxInput } from "@linky-fit/linkstr-react";
import * as LS from "@linky-fit/linksync";
import type {
  CashuTokenId,
  KeyValueStorage as KV,
} from "@linky-fit/linksync/evolu";
import * as OT from "@linky-fit/onchain-transfer";
import * as PP from "@linky-fit/proxy-payment";
import * as RP from "@linky-fit/recurring-payment";
import { generateMnemonic, validateMnemonic } from "@scure/bip39";
import { wordlist } from "@scure/bip39/wordlists/english.js";
import {
  Cause,
  Effect as E,
  Exit,
  Option as O,
  Result,
  Schema as S,
} from "effect";
import type { I18nKey, Lang, Translate } from "../i18n/index";
import * as INS from "../inspector";
import type * as Plat from "../platform";
import type { Tone } from "../react/wallet";
import type { ReceiveCashuToken } from "../state/linkshu";
import type { ReplyContext } from "../state/messages";
import * as DA from "../utils";
import * as PM from "./chat";
import { readUnknownContactIdPubkey } from "./contacts";
import { FOR_NOW, NO_WRITE, runWrite } from "./misc";
type Arr<T> = readonly T[];
type Msg = DA.LocalNostrMessage;
type Pk = LSTR.Pubkey;
type OptStr = string | null | undefined;
const { asNonEmptyString: ne, normalizeMintUrl: normMint, trimString: tr } = DA;
const decJson = S.decodeUnknownOption(S.fromJsonString(DA.JsonValue));
const isDir = S.is(OT.OnchainTransferDirection);
const AUTO_KEY = "linky.cashu.auto_accepted_message_ids.v1";
const Keys = S.Array(S.String);
type Keyed = Pick<Msg, "id" | "rumorId">;
export const cashuAutoAcceptKey = (m: Keyed) =>
  (m.rumorId ?? "").trim() || m.id.trim();
const readAuto = (kv: KV) => DA.readKvJson(kv, AUTO_KEY, Keys, []);
export const readResolvedCashuAutoAcceptKeys = (kv: KV): ReadonlySet<string> =>
  new Set(readAuto(kv));
export const markCashuAutoAcceptResolved = (kv: KV, m: Keyed) => {
  const k = cashuAutoAcceptKey(m);
  const cur = k ? readAuto(kv) : null;
  if (k && cur && !cur.includes(k))
    DA.writeKvJson(kv, AUTO_KEY, [...cur, k].slice(-1000));
};
export type BankPaymentFields = Record<string, string>;
export interface BankPaymentEdits {
  confirmed: BankPaymentFields | null;
  draft: BankPaymentFields | null;
  payload: string;
}
export const getSpdField = (p: PP.BankPayment, k: string) =>
  (p.fields[k] ?? "").trim();
const disp = (p: PP.BankPayment, k: string) => {
  const v = getSpdField(p, k);
  return k === "ACC" ? (PP.formatDomesticBankAccount(v) ?? v) : v;
};
export const toDateInputValue = (v: string) =>
  /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : "";
export const fromDateInputValue = (v: string) => v.replace(/-/g, "");
export const getOfferContactKey = (c: DA.ContactRowLike) =>
  (c.id ?? "").trim()
    ? `id:${(c.id ?? "").trim()}`
    : `npub:${(c.npub ?? "").trim()}`;
export const getInitialOfferContactKeys = (
  cs: Arr<DA.ContactRowLike>,
  n: number,
) => cs.slice(0, Math.max(0, n)).map(getOfferContactKey).filter(Boolean);
export const clampOfferDelaySec = (v: number) =>
  Number.isFinite(v)
    ? Math.min(
        PP.BANK_PAYMENT_OFFER_MAX_STAGGER_DELAY_SEC,
        Math.max(PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC, Math.trunc(v)),
      )
    : PP.BANK_PAYMENT_OFFER_MIN_STAGGER_DELAY_SEC;
export const OUTCOME_DOTS: Record<
  PP.BankPaymentOfferOutcome,
  { label: I18nKey; tone: "accent" | "danger" | "neutral" }
> = {
  canceled: { label: "spdPaymentOutcomeCanceled", tone: "danger" },
  settled: { label: "spdPaymentOutcomeSettled", tone: "accent" },
  unaccepted: { label: "spdPaymentOutcomeUnaccepted", tone: "neutral" },
};
const RATES: Record<string, keyof DA.FiatRates> = {
  BRL: "brlPerBtc",
  CHF: "chfPerBtc",
  CZK: "czkPerBtc",
  EUR: "eurPerBtc",
  USD: "usdPerBtc",
};
export const parseSpdAmount = (v: string) => {
  const n = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(n)) return null;
  const a = Number.parseFloat(n);
  return Number.isFinite(a) && a > 0 ? a : null;
};
export const getSpdAmountSat = (
  p: PP.BankPayment,
  rates: DA.FiatRates | null,
) => {
  const amt = parseSpdAmount(getSpdField(p, "AM"));
  if (amt === null) return null;
  const cc = getSpdField(p, "CC").toUpperCase();
  if (cc === "SAT" || cc === "SATS") return Math.round(amt);
  const k = RATES[cc];
  const r = rates && k ? rates[k] : null;
  if (!r || r <= 0) return null;
  const sat = Math.round((amt / r) * 1e8);
  return Number.isFinite(sat) && sat > 0 ? sat : null;
};
const LABELS: Record<PP.BankPaymentFieldKey, I18nKey> = {
  ACC: "spdPaymentAccount",
  AM: "spdPaymentAmount",
  BIC: "spdPaymentBic",
  CITY: "spdPaymentCity",
  DT: "spdPaymentDueDate",
  MSG: "spdPaymentMessage",
  RF: "spdPaymentReference",
  RN: "spdPaymentRecipient",
  "X-KS": "spdPaymentConstantSymbol",
  "X-SS": "spdPaymentSpecificSymbol",
  "X-VS": "spdPaymentVariableSymbol",
};
export const getFieldLabelKey = (
  fmt: PP.BankPaymentFormat,
  k: PP.BankPaymentFieldKey,
): I18nKey => (fmt === "pix" && k === "ACC" ? "spdPaymentPixKey" : LABELS[k]);
export const buildSpdRows = (p: PP.BankPayment, t: Translate) =>
  PP.getBankPaymentEditableFieldKeys(p.format).flatMap((key) => {
    const value = disp(p, key);
    return value
      ? [{ key, label: t(getFieldLabelKey(p.format, key)), value }]
      : [];
  });
export const createDraftFields = (p: PP.BankPayment): BankPaymentFields =>
  Object.fromEntries(
    ["CC", "AM", ...PP.getBankPaymentEditableFieldKeys(p.format)].map((k) => [
      k,
      disp(p, k),
    ]),
  );
const ERR: Record<string, readonly [string, I18nKey]> = {
  "bank-payment-invalid-account": ["ACC", "spdPaymentInvalidAccount"],
  "bank-payment-invalid-amount": ["AM", "spdPaymentInvalidAmount"],
  "bank-payment-invalid-bic": ["BIC", "spdPaymentInvalidBic"],
  "bank-payment-invalid-city": ["CITY", "spdPaymentInvalidCity"],
  "bank-payment-invalid-message": ["MSG", "spdPaymentInvalidMessage"],
  "bank-payment-invalid-recipient": ["RN", "spdPaymentInvalidRecipient"],
  "bank-payment-invalid-reference": ["RF", "spdPaymentInvalidReference"],
  "spd-missing-account": ["ACC", "spdPaymentMissingAccount"],
};
export const applyBankPaymentEdits = (
  p: PP.BankPayment,
  fields: BankPaymentFields | null,
) => {
  if (!fields) return { error: null, payment: p };
  try {
    return { error: null, payment: PP.updateBankPaymentFields(p, fields) };
  } catch (e) {
    const hit = e instanceof Error ? ERR[e.message] : undefined;
    return {
      error: hit
        ? { field: hit[0], key: hit[1] }
        : { field: null, key: "spdPaymentEditInvalid" as const },
      payment: null,
    };
  }
};
export const bankPaymentAmountText = (a: {
  amount: number | null;
  amountSat: number | null;
  currency: string;
  displayCurrency: DA.DisplayCurrency;
  displayUnit: string;
  formatDisplayedAmountText: (amountSat: number) => string;
  lang: Lang;
}) =>
  a.displayCurrency === "hidden" && a.amount !== null
    ? "*****"
    : a.amount !== null && a.currency === a.displayCurrency
      ? `~${DA.formatInteger(Math.round(a.amount), a.lang)} ${a.displayUnit}`
      : a.amountSat === null
        ? ""
        : a.formatDisplayedAmountText(a.amountSat);
export interface BankPaymentOfferEntry {
  info: PP.BankPaymentOfferInfo;
  message: Msg;
}
const at = (e: BankPaymentOfferEntry) =>
  e.info.statusUpdatedAtSec || e.message.createdAtSec || 0;
export const compareEntries = (
  a: BankPaymentOfferEntry,
  b: BankPaymentOfferEntry,
) =>
  PP.bankPaymentOfferStatusRank(a.info.status) -
    PP.bankPaymentOfferStatusRank(b.info.status) || at(a) - at(b);
export const findOfferEntries = (
  msgs: Arr<Msg>,
  offerId: string,
): BankPaymentOfferEntry[] => {
  const id = offerId.trim();
  return msgs.flatMap((message) => {
    const info = PP.decodeBankPaymentOffer(message.content);
    return info?.offerId === id && message.contactId.trim()
      ? [{ info, message }]
      : [];
  });
};
export const findPaymentConfirmation = (
  offerMsgs: Arr<Msg>,
  chatMsgs: Arr<Msg>,
  chatId: string,
  offerId: string,
) => {
  const cid = chatId.trim();
  const oid = offerId.trim();
  const paid = new Set(
    offerMsgs.flatMap((m) => {
      if (m.contactId.trim() !== cid) return [];
      const info = PP.decodeBankPaymentOffer(m.content);
      const rid = (m.rumorId ?? "").trim();
      return info?.offerId === oid &&
        (info.status === "bank_paid" || info.status === "settled") &&
        rid
        ? [rid]
        : [];
    }),
  );
  let best: { message: Msg; payload: PM.PrivateImageMessagePayload } | null =
    null;
  for (const m of chatMsgs) {
    if (
      m.contactId.trim() !== cid ||
      (!paid.has((m.replyToId ?? "").trim()) &&
        !paid.has((m.rootMessageId ?? "").trim()))
    )
      continue;
    const payload = PM.parsePrivateImageMessage(m.content);
    if (payload && (!best || m.createdAtSec >= best.message.createdAtSec))
      best = { message: m, payload };
  }
  return best;
};
const PAY_FIELDS: Arr<PP.BankPaymentFieldKey> = [
  "RN",
  "ACC",
  "BIC",
  "RF",
  "X-VS",
  "X-SS",
  "X-KS",
  "MSG",
  "DT",
];
export const buildPaymentRows = (p: PP.BankPayment, t: Translate) => {
  const amt = [getSpdField(p, "AM"), getSpdField(p, "CC")]
    .filter(Boolean)
    .join(" ");
  return [
    ...(amt ? [{ key: "AM", label: t("spdPaymentAmount"), value: amt }] : []),
    ...PAY_FIELDS.flatMap((key) => {
      const value = getSpdField(p, key);
      return value
        ? [{ key, label: t(getFieldLabelKey(p.format, key)), value }]
        : [];
    }),
  ];
};
export const queuedBankPaymentOfferRecipients = (
  rec: PP.BankPaymentOfferStaggerRecord,
  contacts: Arr<DA.ContactRowLike>,
  entries: Arr<BankPaymentOfferEntry>,
) => {
  const byPk = new Map<string, DA.ContactRowLike>();
  for (const c of contacts) {
    const npub = DA.normalizeNpubIdentifier(c.npub ?? "");
    const pk =
      (npub ? LSTR.decodeNpub(npub) : null) ?? readUnknownContactIdPubkey(c.id);
    if (pk) byPk.set(pk, c);
  }
  const offered = new Set(entries.map((e) => e.message.contactId.trim()));
  return rec.pending.flatMap(({ peer }) => {
    const contact = byPk.get(peer) ?? null;
    return contact && offered.has((contact.id ?? "").trim())
      ? []
      : [{ contact, peer }];
  });
};
export const formatRemainingTime = (sec: number, t: Translate) =>
  sec <= 0
    ? t("bankPaymentOfferExpired")
    : t("bankPaymentOfferTimeRemainingClock")
        .replace("{minutes}", String(Math.floor(sec / 60)))
        .replace("{seconds}", String(Math.max(0, sec % 60)).padStart(2, "0"));
export const getUnmatchedBankPaymentOfferStatus = (
  i: Pick<PP.BankPaymentOfferInfo, "bankPaidAtSec" | "status">,
): "accepted_by_other" | "canceled" | null =>
  i.status === "accepted_by_other"
    ? "accepted_by_other"
    : i.bankPaidAtSec !== null
      ? null
      : i.status === "canceled"
        ? "canceled"
        : i.status === "settled"
          ? "accepted_by_other"
          : null;
const OFFER_LABELS: Record<
  Exclude<PP.BankOfferStatus, "bank_details_sent">,
  I18nKey
> = {
  accepted: "bankPaymentOfferStatusAccepted",
  accepted_by_other: "bankPaymentOfferStatusAcceptedByOther",
  bank_paid: "bankPaymentOfferStatusBankPaid",
  canceled: "bankPaymentOfferStatusCanceled",
  declined: "bankPaymentOfferStatusDeclined",
  offered: "bankPaymentOfferStatusOffered",
  settled: "bankPaymentOfferStatusSettled",
};
export const getBankPaymentOfferStatusLabel = (
  st: PP.BankOfferStatus,
  inc: boolean,
  t: Translate,
) =>
  t(
    st === "bank_details_sent"
      ? inc
        ? "bankPaymentOfferStatusBankDetailsReceived"
        : "bankPaymentOfferStatusBankDetailsSent"
      : OFFER_LABELS[st],
  );
export const bankPaymentOfferStatusTones: Record<
  PP.BankOfferStatus,
  "accent" | "info" | "neutral" | "warning"
> = {
  accepted: "accent",
  accepted_by_other: "neutral",
  bank_details_sent: "info",
  bank_paid: "accent",
  canceled: "neutral",
  declined: "neutral",
  offered: "warning",
  settled: "accent",
};
export const bankPaymentOfferMessageRow = (
  o: PP.BankPaymentOffer,
  contactId: string,
  myPk: string,
): Msg => ({
  ...(o.clientId === null ? {} : { clientId: o.clientId }),
  contactId,
  content: o.content,
  createdAtSec: o.createdAtSec,
  direction: o.offererPublicKey === myPk ? "out" : "in",
  id: `bank-payment-offer:${contactId}:${o.offerId}`,
  localOnly: true,
  pubkey: o.offererPublicKey,
  rumorId: o.snapshotId,
  status: "sent",
  wrapId: o.snapshotId,
});
export const compareBankPaymentOfferRows = (a: Msg, b: Msg) =>
  a.createdAtSec - b.createdAtSec || a.id.localeCompare(b.id);
const offerKeys = (m: Msg) => {
  const cid = m.contactId.trim();
  const oid = PP.decodeBankPaymentOffer(m.content)?.offerId;
  const w = m.wrapId.trim();
  const c = (m.clientId ?? "").trim();
  const id = m.id.trim();
  return [
    ...(oid && cid ? [`o:${cid}:${oid}`] : []),
    ...(w ? [`w:${w}`] : []),
    ...(c ? [`c:${c}`] : []),
    ...(id ? [`i:${id}`] : []),
  ];
};
export const mergeBankPaymentOffersIntoChatMessages = (
  chat: Arr<Msg>,
  offers: Arr<Msg>,
) => {
  if (!offers.length) return [...chat];
  const seen = new Set(chat.flatMap(offerKeys));
  const out = [...chat];
  for (const m of offers) {
    const ks = offerKeys(m);
    if (ks.some((k) => seen.has(k))) continue;
    out.push(m);
    for (const k of ks) seen.add(k);
  }
  return out.sort(compareBankPaymentOfferRows);
};
export const mergeBankPaymentOffersIntoLastMessageByContactId = (
  last: ReadonlyMap<string, Msg>,
  offers: Arr<Msg>,
) => {
  const out = new Map(last);
  for (const m of offers) {
    const c = out.get(m.contactId);
    if (!c || m.createdAtSec >= (c.createdAtSec || 0)) out.set(m.contactId, m);
  }
  return out;
};
type Rec = { at: number; info: PP.BankPaymentOfferInfo };
const liveOffer = (o: Rec, now: number) =>
  !PP.isTerminalBankPaymentOfferStatus(o.info.status) &&
  !PP.isBankPaymentOfferExpired(o.info, o.at, now);
const updOffer = (o: Rec) => o.info.statusUpdatedAtSec ?? o.at;
export const bankPaymentOfferToOpen = (
  rows: Arr<Msg>,
  chatId: string,
  nowSec: number,
  isMin: (id: string) => boolean,
) => {
  const rec = rows.flatMap((r): Rec[] => {
    const info =
      r.contactId.trim() === chatId && r.direction === "in"
        ? PP.decodeBankPaymentOffer(r.content)
        : null;
    return info ? [{ at: r.createdAtSec, info }] : [];
  });
  let best: Rec | null = null;
  for (const o of rec) {
    const i = o.info;
    if (i.status !== "offered" || !liveOffer(o, nowSec) || isMin(i.offerId))
      continue;
    const arr = i.initiatedAtSec ?? o.at;
    const overlap = rec.some(
      (x) =>
        x.info.offerId !== i.offerId &&
        x.info.status !== "offered" &&
        x.info.amountText === i.amountText &&
        x.info.amountSat === i.amountSat &&
        (liveOffer(x, nowSec) || updOffer(x) >= arr),
    );
    if (!overlap && (!best || updOffer(o) > updOffer(best))) best = o;
  }
  return best?.info.offerId ?? null;
};
export const BANK_PAYMENT_OFFER_DETAILS_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_details_lock.v1";
export const BANK_PAYMENT_OFFER_STAGGER_LOCK_KEY_PREFIX =
  "linky.bank_payment_offer_stagger_lock.v1";
export const BankPaymentOfferSpdRecord = S.Struct({
  offerId: LSTR.BankOfferId,
  createdAtSec: DA.PositiveFiniteNumber,
  ownerPubkey: S.String,
  pin: S.optional(S.Struct({ delivered: S.Boolean, peer: LSTR.Pubkey })),
  singleTabRiskAccepted: S.optional(S.Literal(true)),
  spdPayload: DA.NonBlankString,
});
export type BankPaymentOfferSpdRecord = typeof BankPaymentOfferSpdRecord.Type;
export const isLiveSpdRecord = (r: BankPaymentOfferSpdRecord, nowSec: number) =>
  r.createdAtSec <= nowSec && nowSec - r.createdAtSec < 3600;
type OId = LSTR.BankOfferId;
type SRec = PP.BankPaymentOfferStaggerRecord;
type P<T> = Promise<T>;
type OKey = { offerId: OId; ownerPubkey: string };
export interface BankPaymentOfferStorage {
  readonly canLockAcrossTabs: () => boolean;
  readonly withLeaseLock: <T>(a: {
    key: string;
    timeoutMs: number;
    fn: () => P<T>;
  }) => P<T>;
  readonly rememberBankPaymentOfferSpdPayload: (
    a: OKey & { singleTabRiskAccepted?: boolean; spdPayload: string },
  ) => P<void>;
  readonly readBankPaymentOfferSpdRecord: (
    a: OKey,
  ) => P<BankPaymentOfferSpdRecord | null>;
  readonly readBankPaymentOfferIdsForSpdPayload: (a: {
    ownerPubkey: string;
    spdPayload: string;
  }) => P<OId[]>;
  readonly reserveBankPaymentOfferBankDetails: (
    a: OKey & { peer: Pk },
  ) => P<boolean>;
  readonly markBankPaymentOfferBankDetailsDelivered: (a: {
    offerId: OId;
    peer: Pk;
  }) => P<void>;
  readonly forgetBankPaymentOfferSpdPayloads: (ids: Arr<OId>) => P<void>;
  readonly readBankPaymentOfferStaggerRecords: (pk: Pk) => SRec[];
  readonly rememberBankPaymentOfferStaggerQueue: (r: SRec) => void;
  readonly forgetBankPaymentOfferStaggerQueue: (id: OId) => void;
  readonly removeBankPaymentOfferStaggerRecipients: (
    id: OId,
    peers: Arr<Pk>,
  ) => void;
  readonly isBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
  ) => boolean;
  readonly setBankPaymentOfferMinimized: (
    chatId: string,
    offerId: string,
    min: boolean,
  ) => void;
}
export type LangKey = "cs" | "de" | "pt" | "sk" | "en";
export const langKey = (l: OptStr): LangKey => {
  const n = (l ?? "").trim().toLowerCase();
  return (
    (["cs", "de", "pt", "sk"] as const).find((k) => n.startsWith(k)) ?? "en"
  );
};
// money|img|listing|bank|activity|remNamed|remUnnamed|remManyFew|remManyOther|remBody|remManyBody
const RAW: Record<LangKey, string> = {
  cs: "Přijali jste peníze|Obrázek|Nabídka: {t}|Dorazily ti saty za bankovní platbu|Nová aktivita v Linky|Připraveno k odeslání: {n}|Platba je připravena k odeslání|Připraveno k odeslání: {c} platby|Připraveno k odeslání: {c} plateb|Otevřete aplikaci a odešlete platbu.|Otevřete aplikaci a odešlete platby.",
  de: "Du hast Geld erhalten|Bild|Angebot: {t}|Deine Sats für die Bankzahlung sind angekommen|Neue Aktivität in Linky|Bereit zum Senden: {n}|Zahlung bereit zum Senden|{c} Zahlungen bereit zum Senden|{c} Zahlungen bereit zum Senden|Öffne die App, um die Zahlung zu senden.|Öffne die App, um die Zahlungen zu senden.",
  pt: "Você recebeu dinheiro|Imagem|Anúncio: {t}|Seus sats pelo pagamento bancário chegaram|Nova atividade no Linky|Pronto para enviar: {n}|Pagamento pronto para enviar|{c} pagamentos prontos para enviar|{c} pagamentos prontos para enviar|Abra o app para enviar o pagamento.|Abra o app para enviar os pagamentos.",
  sk: "Prijali ste peniaze|Obrázok|Ponuka: {t}|Prišli vám saty za bankovú platbu|Nová aktivita v Linky|Pripravené na odoslanie: {n}|Platba je pripravená na odoslanie|Pripravené na odoslanie: {c} platby|Pripravené na odoslanie: {c} platieb|Otvorte aplikáciu a odošlite platbu.|Otvorte aplikáciu a odošlite platby.",
  en: "You received money|Image|Listing: {t}|Your sats for the bank payment have arrived|New activity in Linky|Ready to send {n}|Ready to send payment|Ready to send {c} payments|Ready to send {c} payments|Open the app to send the payment.|Open the app to send the payments.",
};
const copyRow = (l: OptStr) => RAW[langKey(l)].split("|");
export const getReceivedMoneyCopyForLanguage = (l: OptStr) => copyRow(l)[0]!;
export const getChatAttachmentCopyForLanguage = (
  l: OptStr,
  k: "image" | "pdf",
) => (k === "pdf" ? "PDF" : copyRow(l)[1]!);
export const getChatTextNotificationCopyForLanguage = (
  l: OptStr,
  text: string,
) => {
  const s = LSTR.parseSharedListingMessage(text);
  return s
    ? s.note || copyRow(l)[2]!.replace("{t}", s.shared.listing.title)
    : text;
};
export const getRecurringReminderCopyForLanguage = (
  l: OptStr,
  notes: Arr<string | null> | null,
) => {
  const c = copyRow(l);
  const n = notes?.length ?? 0;
  return n > 1
    ? { title: c[n < 5 ? 7 : 8]!.replace("{c}", String(n)), body: c[10]! }
    : {
        title: notes?.[0] ? c[5]!.replace("{n}", notes[0]) : c[6]!,
        body: c[9]!,
      };
};
export const getBankPaymentReimbursementCopyForLanguage = (l: OptStr) =>
  copyRow(l)[3]!;
export const getNewActivityCopyForLanguage = (l: OptStr) => copyRow(l)[4]!;
const emitIns = (
  channel: "app.log" | "cashu",
  tag: string,
  summary: string,
  links: Record<string, string>,
  mint: string | null,
  payload: unknown,
) => {
  if (!INS.getInspectorEmissionEnabled()) return;
  INS.reportInspectorRows([
    {
      at: Date.now(),
      channel,
      tag,
      summary,
      links,
      ...(mint === null ? {} : { context: { mint } }),
      payload,
    },
  ]);
};
export const reportCashuSendForgotten = (a: {
  mint: string;
  reason: "message-published" | "payment-request-posted";
  operationId: string;
}) =>
  emitIns(
    "cashu",
    "send.forgotten",
    `pending send closed — ${a.reason}`,
    { operation: a.operationId },
    a.mint,
    a,
  );
const tokIdMemo = DA.boundedMemo(
  (s: string): CashuTokenId => LS.createIdFromString<"CashuToken">(s),
  5_000,
);
export const createCashuTokenId = (token: string) => tokIdMemo(token.trim());
export const CASHU_TOKEN_STATE_ACCEPTED = "accepted";
export const CASHU_TOKEN_STATE_ERROR = "error";
const STATES = [
  "accepted",
  "error",
  "externalized",
  "issued",
  "pending",
  "reserved",
] as const;
export const normalizeCashuTokenState = (v: unknown) => {
  const n = String(v ?? "").trim();
  return STATES.find((s) => s === n) ?? null;
};
export const extractCashuTokenFromText = (text: string) => {
  const raw = text.trim();
  return !raw || PP.isBankPaymentPayload(raw) || PP.decodeBankPaymentOffer(raw)
    ? null
    : LSH.extractTokenText(raw);
};
export const isStandaloneCashuTokenMessage = (text: string) =>
  LSH.parseTokenText(text) !== null;
export const tokenProofsKey = DA.boundedMemo((text: string) => {
  const s = LSH.tokenProofSecrets(text);
  return s === null ? null : [...s].sort().join(" ");
}, 5_000);
export const isOpenTransfer = (t: LSH.TokenTransfer) =>
  t.kind === "send"
    ? t.status === "issued" ||
      t.status === "pending" ||
      t.status === "externalized"
    : t.status === "pending" || t.status === "failed";
export const canReturnTransfer = isOpenTransfer;
export const isIssuedTransfer = (t: LSH.TokenTransfer) =>
  t.kind === "send" && t.status === "issued";
export const isPendingDeferredReceive = (op: LSH.StoredOperation) =>
  op.kind === "deferredReceive" && op.status === "pending";
export const isShownDeferredReceive = (op: LSH.StoredOperation) =>
  isPendingDeferredReceive(op) && op.unit === "sat";
export const isInterruptedReceive = (t: LSH.TokenTransfer) =>
  t.kind === "receive" &&
  (t.status === "pending" ||
    (t.status === "failed" && DA.isStoredCashuErrorTransient(t.error)));
export const takenTokenProofs = (
  ts: Arr<LSH.TokenTransfer>,
  ops: Arr<LSH.StoredOperation>,
): ReadonlySet<string> => {
  const resumable = new Set(
    ts.filter(isInterruptedReceive).map((t) => tokenProofsKey(t.tokenText)),
  );
  const texts = [
    ...ts.map((t) => t.tokenText),
    ...ops.flatMap((o) =>
      o.kind === "deferredReceive" && o.tokenText ? [o.tokenText] : [],
    ),
  ];
  return new Set(
    texts.flatMap((t) => {
      const k = tokenProofsKey(t);
      return k === null || resumable.has(k) ? [] : [k];
    }),
  );
};
export const receivedTokenProofs = (
  ts: Arr<LSH.TokenTransfer>,
): ReadonlySet<string> =>
  new Set(
    ts.flatMap((t) => {
      const k =
        t.kind === "receive" && t.status === "done"
          ? tokenProofsKey(t.tokenText)
          : null;
      return k === null ? [] : [k];
    }),
  );
export const sentTokenClaims = (
  ts: Arr<LSH.TokenTransfer>,
  proofs: Arr<LSH.StoredProof>,
): ReadonlyMap<string, boolean> => {
  const out = new Set(
    proofs.flatMap((p) => (p.operationId ? [p.operationId] : [])),
  );
  const m = new Map<string, boolean>();
  for (const t of ts) {
    if (t.kind !== "send") continue;
    const k = tokenProofsKey(t.tokenText);
    if (k !== null) m.set(k, t.status === "done" && !out.has(t.id));
  }
  return m;
};
const DECLINE = "linky:req-decline:v1";
export const buildCashuPaymentRequestMessage = PR.encodeNostrPaymentRequest;
const hasNip17 = (tags: Arr<Arr<string>>) => {
  const nips = tags.filter(([k]) => k === "n").flatMap(([, ...v]) => v);
  return nips.length === 0 || nips.includes("17");
};
export const parseCashuPaymentRequestMessage = (value: string) => {
  const d = PR.decodePaymentRequest(value);
  if (
    !d ||
    d.nutroot ||
    (d.unit ?? "sat") !== "sat" ||
    (d.amount !== null && (!Number.isFinite(d.amount) || d.amount <= 0))
  )
    return null;
  const lockTo =
    d.lock === null
      ? null
      : d.lock.kind === "P2PK" && d.lock.tags.length === 0
        ? LSH.parseP2pkPubkey(d.lock.data)
        : undefined;
  if (lockTo === undefined || (d.lock !== null && lockTo === null)) return null;
  const nt =
    d.transports.find(
      (t) =>
        t.type === "nostr" &&
        hasNip17(t.tags) &&
        LSTR.decodeNprofile(t.target) !== null,
    ) ?? null;
  const np = nt ? LSTR.decodeNprofile(nt.target) : null;
  const pt = d.transports.find((t) => t.type === "post") ?? null;
  return {
    amount: d.amount === null ? null : Math.trunc(d.amount),
    description: d.description,
    encodedRequest: d.encoded,
    lockTo,
    mintUrls: [...d.mints],
    mintsAdvisory: d.mintsAdvisory,
    outsideMintFee:
      d.methods.find((m) => m.method === "bolt11")?.fee ??
      Math.max(0, ...d.methods.map((m) => m.fee)),
    preferredTransport:
      d.transports.flatMap((t) =>
        t === pt ? ["post" as const] : t === nt ? ["nostr" as const] : [],
      )[0] ?? null,
    requestId: d.id,
    transportNprofile: np ? nt!.target : null,
    transportPostUrl: pt?.target ?? null,
    transportPubkeyHex: np?.pubkey ?? null,
    transportRelays: np ? [...np.relays] : [],
    unit: "sat" as const,
  };
};
export type CashuPaymentRequestMessageInfo = NonNullable<
  ReturnType<typeof parseCashuPaymentRequestMessage>
>;
export const paymentRequestIdOfPayment = (c: string) =>
  PR.decodePaymentRequestPayload(c)?.requestId ?? null;
export const buildLinkyPaymentRequestDeclineMessage = (rid: string) =>
  `${DECLINE}:${tr(rid)}`;
export const parseLinkyPaymentRequestDeclineMessage = (v: string) => {
  const n = tr(v);
  return n.startsWith(`${DECLINE}:`)
    ? { requestRumorId: tr(n.slice(DECLINE.length + 1)) || null }
    : null;
};
const REQ_MATCH = [
  "direction",
  "isEdited",
  "rumorId",
  "content",
  "pubkey",
  "contactId",
  "editedAtSec",
] as const;
export const isCurrentChatPaymentRequest = (
  rev: Msg,
  req: CashuPaymentRequestMessageInfo,
  rec: DA.ContactRowLike,
  msgs: Arr<Msg>,
  curRec: DA.ContactRowLike | null,
) => {
  const cur = msgs.find((m) => m.id === rev.id);
  if (
    !cur ||
    !curRec ||
    rev.direction !== "in" ||
    rev.isEdited ||
    !rev.rumorId ||
    !REQ_MATCH.every((k) => cur[k] === rev[k]) ||
    rec.id !== rev.contactId ||
    curRec.id !== rec.id ||
    curRec.npub !== rec.npub ||
    LSTR.decodeNpub(rec.npub ?? "") !== rev.pubkey
  )
    return false;
  const p = parseCashuPaymentRequestMessage(rev.content);
  return (
    p !== null &&
    p.encodedRequest === req.encodedRequest &&
    p.amount === req.amount &&
    p.requestId === req.requestId
  );
};
const LEGACY_KEY = "linky.lastAcceptedCashuToken.v1";
let drainInFlight = false;
export const drainLegacyAcceptedCashuToken = async (
  kv: Plat.KeyValuePort,
  receive: ReceiveCashuToken,
) => {
  if (drainInFlight) return;
  drainInFlight = true;
  try {
    const tok = (kv.getItem(LEGACY_KEY) ?? "").trim();
    if (!tok) return kv.removeItem(LEGACY_KEY);
    const out = await receive(tok);
    if (
      !(Result.isFailure(out) && DA.isTransientCashuErrorTag(out.failure._tag))
    )
      kv.removeItem(LEGACY_KEY);
  } catch {
    /* runtime shut down mid-receive: retry next launch */
  } finally {
    drainInFlight = false;
  }
};
type ProofSt = { readonly id: LS.CashuProofId; readonly state: string | null };
export const legacyProofsToMarkSpent = <
  T extends ProofSt & { readonly ownerId: LS.OwnerId },
>(
  legacy: Arr<T>,
  shardCopies: Arr<ProofSt>,
  legacyOwnerIds: ReadonlySet<string>,
): Arr<T> => {
  const spent = new Set(
    shardCopies.filter((p) => p.state === "spent").map((p) => p.id),
  );
  return legacy.filter(
    (p) =>
      legacyOwnerIds.has(p.ownerId) && p.state !== "spent" && spent.has(p.id),
  );
};
export { inferLightningAddressFromLnurlTarget } from "@linky-fit/linkshu";
export const lnurlProxyFallback =
  (proxyOrigin: string | null): LSH.LnurlFallback =>
  async (url) => {
    if (proxyOrigin === null) throw new Error("LNURL request failed");
    return fetch(`${proxyOrigin}/api/lnurlp?url=${encodeURIComponent(url)}`, {
      headers: { Accept: "application/json" },
    });
  };
export const makeLnurlInvoiceFetcher = (proxyOrigin: string | null) => {
  const fb = lnurlProxyFallback(proxyOrigin);
  return (
    target: string,
    amount: number,
    comment?: string,
    preview?: LSH.LnurlPayPreview | null,
  ) =>
    LSH.fetchLnurlInvoiceForTarget(
      target,
      amount,
      comment,
      fb,
      preview ?? undefined,
    );
};
type ManualContact = {
  id: LS.ContactId;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
};
const SCAN_PFX =
  /^(lnbc|lntb|lnbcrt|lnurl|cashu|creq|npub|nprofile|nevent|note|nostr)/i;
export const normalizeSearch = (v: OptStr) =>
  (v ?? "").trim().toLocaleLowerCase();
export const shouldTryLinkyAlias = (raw: string) => {
  const v = raw.trim();
  return (
    Boolean(v) &&
    !/[@:/]/.test(v) &&
    !SCAN_PFX.test(v) &&
    /^[a-z0-9._-]+$/i.test(v)
  );
};
export const contactSearchFields = (c: ManualContact) => {
  const ln = (c.lnAddress ?? "").trim();
  const at = ln.indexOf("@");
  return [
    (c.name ?? "").trim(),
    ln,
    at > 0 ? ln.slice(0, at) : "",
    (c.npub ?? "").trim(),
  ].filter(Boolean);
};
export const findExactContact = (cs: Arr<ManualContact>, q: string) => {
  const n = normalizeSearch(q);
  return n
    ? (cs.find(
        (c) => normalizeSearch(c.name) === n || normalizeSearch(c.npub) === n,
      ) ?? null)
    : null;
};
type MeltPatch = LS.TransactionPatch & { readonly status: "ok" | "error" };
type SettledMelt = {
  readonly operationId: LSH.OperationId;
  readonly mint: LSH.MintUrl;
  readonly quoteId: LSH.QuoteId;
  readonly patch: MeltPatch;
};
const decM = S.decodeUnknownOption(
  S.fromJsonString(S.Struct({ meltQuoteId: S.optional(S.String) })),
);
const quoteOf = (j: string | null) =>
  (j ? O.getOrNull(decM(j))?.meltQuoteId : null) || null;
const failPatch = (mint: LSH.MintUrl, quoteId: LSH.QuoteId): MeltPatch => {
  const f = new LSH.PaymentFailed({ mint, quoteId, detail: null });
  return { status: "error", error: DA.describeTaggedCashuError(f) ?? f._tag };
};
export const meltTransactionPatch = (
  r: LSH.MeltResumeResult,
): MeltPatch | null =>
  r.status === "paid" && r.receipt !== null
    ? {
        status: "ok",
        amount: r.receipt.paidAmount,
        ...(r.receipt.feePaid > 0 ? { fee: r.receipt.feePaid } : {}),
      }
    : r.status === "unpaid"
      ? failPatch(r.mint, r.quoteId)
      : null;
export const settledMeltOfResult = (
  r: LSH.MeltResumeResult,
): SettledMelt | null => {
  const patch = meltTransactionPatch(r);
  return patch
    ? { operationId: r.operationId, mint: r.mint, quoteId: r.quoteId, patch }
    : null;
};
export const settledMeltOfOperation = (
  op: LSH.StoredOperation,
): SettledMelt | null =>
  op.kind !== "melt" || op.status === "pending" || op.quoteId === null
    ? null
    : {
        operationId: op.id,
        mint: op.mint,
        quoteId: op.quoteId,
        patch:
          op.status === "paid"
            ? { status: "ok", amount: op.amount }
            : failPatch(op.mint, op.quoteId),
      };
export const isPendingTransactionOf = (
  r: LS.TransactionRecord,
  m: Omit<SettledMelt, "patch">,
) =>
  r.status === "pending" &&
  (r.id === LS.transactionIdForOperation(m.operationId) ||
    (r.mint === m.mint && quoteOf(r.detailsJson) === m.quoteId));
export const reportMeltHistoryResolved = (a: {
  quoteId: string;
  status: MeltPatch["status"];
  transactionId: string;
}) =>
  emitIns(
    "cashu",
    "melt.historyResolved",
    `pending payment history entry → ${a.status}`,
    { quote: a.quoteId, transaction: a.transactionId },
    null,
    a,
  );
type MintHolding = { readonly balance: number; readonly pending: number };
const EMPTY_HOLD: MintHolding = { balance: 0, pending: 0 };
export const mintHoldings = (
  proofs: Arr<LSH.StoredProof>,
  deferred: Arr<LSH.StoredOperation> = [],
): ReadonlyMap<string, MintHolding> => {
  const map = new Map<string, MintHolding>();
  const add = (mint: string, b: number, p: number) => {
    const k = normMint(mint);
    const cur = map.get(k) ?? EMPTY_HOLD;
    map.set(k, { balance: cur.balance + b, pending: cur.pending + p });
  };
  for (const p of proofs) if (p.state === "available") add(p.mint, p.amount, 0);
  for (const d of deferred) add(d.mint, 0, d.amount);
  return map;
};
export const holdingOf = (hs: ReadonlyMap<string, MintHolding>, mint: string) =>
  hs.get(normMint(mint)) ?? EMPTY_HOLD;
type MintRow = Partial<
  Pick<
    DA.LocalMintInfoRow,
    "feesJson" | "id" | "infoJson" | "isDeleted" | "lastSeenAtSec" | "url"
  >
>;
export const isMintDeletedRow = (r: MintRow) =>
  r.isDeleted === 1 || r.isDeleted === "1";
const seenAt = (r: MintRow) => (r.lastSeenAtSec ?? 0) || 0;
const hasTxt = (v: OptStr) => Boolean((v ?? "").trim().length);
const cmpMint = (a: MintRow, b: MintRow) =>
  seenAt(a) - seenAt(b) ||
  Number(hasTxt(a.infoJson)) - Number(hasTxt(b.infoJson)) ||
  Number(hasTxt(a.feesJson)) - Number(hasTxt(b.feesJson));
export const getActiveMintInfoRows = (rows: DA.LocalMintInfoRow[]) =>
  rows
    .filter((r) => !isMintDeletedRow(r))
    .sort((a, b) => seenAt(b) - seenAt(a));
export const getMintInfoDedupedRows = (
  rows: DA.LocalMintInfoRow[],
  defUrl: string | null,
  mainUrl: string,
) => {
  const best = new Map<string, DA.LocalMintInfoRow>();
  for (const r of rows) {
    const k = normMint(r.url ?? "");
    if (!k) continue;
    const p = best.get(k);
    if (!p || cmpMint(r, p) > 0) best.set(k, r);
  }
  const main = normMint(defUrl ?? mainUrl);
  return [...best.entries()]
    .sort(
      ([ka, a], [kb, b]) =>
        Number(kb === main) - Number(ka === main) || seenAt(b) - seenAt(a),
    )
    .map(([canonicalUrl, row]) => ({ canonicalUrl, row }));
};
export const getMintInfoByUrlMap = (rows: DA.LocalMintInfoRow[]) => {
  const map = new Map<string, DA.LocalMintInfoRow>();
  for (const r of rows) {
    const u = normMint(r.url ?? "");
    if (!u) continue;
    const p = map.get(u);
    if (!p || (isMintDeletedRow(p) && !isMintDeletedRow(r))) map.set(u, r);
  }
  return map;
};
export const getEncounteredMintUrls = (
  proofs: Arr<{
    readonly mint: string;
    readonly state: LSH.StoredProof["state"];
  }>,
) =>
  [
    ...new Set(
      proofs
        .filter((p) => p.state === "available")
        .flatMap((p) => normMint(p.mint) || []),
    ),
  ].sort();
const badJson = (v: OptStr) => hasTxt(v) && O.isNone(decJson(v));
export const repairStoredMintInfoRow = (
  r: DA.LocalMintInfoRow,
): DA.LocalMintInfoRow => {
  const ib = badJson(r.infoJson);
  const fb = badJson(r.feesJson);
  return !ib && !fb
    ? r
    : {
        ...r,
        feesJson: fb ? null : r.feesJson,
        infoJson: ib ? null : r.infoJson,
        lastCheckedAtSec: null,
      };
};
const iconUrl = (mint: OptStr, info: OptStr) => {
  const t = (info ?? "").trim();
  const base = normMint(mint);
  if (!t || !base) return null;
  try {
    const raw = LSH.findMintInfoIconValue(JSON.parse(t), new Set());
    return raw ? new URL(raw, base).toString() : null;
  } catch {
    return null;
  }
};
export const resolveMintIcon = (
  mint: OptStr,
  info: OptStr,
  failed: ReadonlySet<string>,
): DA.MintIcon => {
  const { origin, host } = DA.getMintOriginAndHost(mint);
  if (!origin)
    return {
      origin: null,
      url: DA.GENERIC_MINT_ICON_DATA_URL,
      host,
      failed: false,
    };
  const url =
    [
      iconUrl(mint, info),
      DA.getMintIconOverride(host),
      `${origin}/favicon.ico`,
      DA.GENERIC_MINT_ICON_DATA_URL,
    ].find((c): c is string => c !== null && !failed.has(c)) ?? null;
  return { origin, url, host, failed: url === null };
};
export const mintInfoRowFields = (
  info: LSH.MintInfo,
): Pick<DA.LocalMintInfoRow, "feesJson" | "infoJson" | "supportsMpp"> => ({
  supportsMpp: info.supportsMpp ? "1" : null,
  feesJson:
    info.inputFeePpk === null
      ? null
      : JSON.stringify({ ppk: info.inputFeePpk }),
  infoJson: JSON.stringify({ name: info.name, icon_url: info.iconUrl }),
});
const dupGroups = (rows: DA.LocalMintInfoRow[]) => {
  const act = rows.filter((r) => !isMintDeletedRow(r));
  if (act.length < 2) return [];
  const g = new Map<string, DA.LocalMintInfoRow[]>();
  for (const r of act) {
    const k = normMint(r.url ?? "");
    if (k && r.id) g.set(k, [...(g.get(k) ?? []), r]);
  }
  return [...g.entries()].filter(([, l]) => l.length > 1);
};
export const buildMintDedupeSignature = (rows: DA.LocalMintInfoRow[]) =>
  dupGroups(rows)
    .map(
      ([k, g]) =>
        `${k}:${g
          .map((r) => r.id)
          .sort()
          .join(",")}`,
    )
    .sort()
    .join("|");
export const dedupeMintInfoRows = (rows: DA.LocalMintInfoRow[]) => {
  const gs = dupGroups(rows);
  if (!gs.length) return null;
  const next = [...rows];
  let changed = false;
  const patch = (id: string, p: Partial<DA.LocalMintInfoRow>) => {
    const i = next.findIndex((r) => r.id === id);
    if (i >= 0) {
      next[i] = { ...next[i], ...p };
      changed = true;
    }
  };
  for (const [k, g] of gs) {
    const best = [...g].sort((a, b) => cmpMint(b, a))[0];
    const bu = normMint(best.url);
    if (bu && bu !== k) patch(best.id, { url: k });
    for (const r of g) if (r.id !== best.id) patch(r.id, { isDeleted: 1 });
  }
  return changed ? next : null;
};
export const getMintFeePpk = (feesJson: OptStr) => {
  const t = (feesJson ?? "").trim();
  if (!t) return null;
  try {
    const p: unknown = JSON.parse(t);
    return DA.isRecord(p) && typeof p.ppk === "number" && Number.isFinite(p.ppk)
      ? p.ppk
      : null;
  } catch {
    return null;
  }
};
export const storedMintSpelling = (
  bs: Arr<{ readonly mint: string; readonly amount: number }>,
  mint: string,
) => {
  const k = normMint(mint);
  return (
    bs
      .filter((e) => e.amount > 0 && normMint(e.mint) === k)
      .sort((a, b) => b.amount - a.amount)[0]?.mint ?? mint
  );
};
export const isSpellingOf = (mint: string | null) => {
  const k = normMint(mint);
  return (stored: string) => k !== "" && normMint(stored) === k;
};
type Check =
  | { readonly _tag: "found"; readonly txid: string }
  | { readonly _tag: "notFound" }
  | { readonly _tag: "failed"; readonly message: string };
export const checkOnchainPayouts = (
  transfers: Arr<OnchainTransferView>,
  addr: string,
  esplora: OT.EsploraClient,
): E.Effect<
  Arr<{ readonly id: LS.OnchainTransferId; readonly check: Check }>
> =>
  E.gen(function* () {
    const wait = transfers
      .filter(
        (t) =>
          t.direction === "send" &&
          t.phase === "sent" &&
          t.payoutAddress === addr,
      )
      .sort((a, b) => a.createdAtSec - b.createdAtSec);
    if (!wait.length) return [];
    const txs = yield* E.result(esplora.addressTransactions(addr));
    if (Result.isFailure(txs)) {
      const message = txs.failure.message;
      return wait.map(({ id }) => ({
        id,
        check: { _tag: "failed", message } as const,
      }));
    }
    const claimed = new Set(
      transfers.flatMap((t) =>
        t.direction === "send"
          ? [t.update?.txid, t.foundPayoutTxid].filter((x) => x != null)
          : [],
      ),
    );
    return wait.map(({ id, amount, createdAtSec }) => {
      const txid = OT.findPayout({
        transactions: txs.success,
        payoutAddress: addr,
        amount,
        notBeforeSec: createdAtSec,
        claimedTxids: claimed,
      });
      if (txid === null) return { id, check: { _tag: "notFound" } as const };
      claimed.add(txid);
      return { id, check: { _tag: "found", txid } as const };
    });
  });
const jsonMemo = DA.boundedMemo((v: string) => O.getOrNull(decJson(v)), 5_000);
const parseJson = (v: string | null) => (v ? jsonMemo(v) : null);
export const readJsonRecord = (
  v: DA.JsonValue | null,
): Record<string, DA.JsonValue> | null =>
  v !== null && DA.isRecord(v) ? v : null;
export const readStringArrayFromJson = (v: DA.JsonValue | null | undefined) =>
  Array.isArray(v) ? v.map(ne).filter((e): e is string => e !== null) : [];
const reqIdOf = (d: DA.JsonValue | null) => ne(readJsonRecord(d)?.requestId);
const usedIds = (d: DA.JsonValue | null) => {
  const r = readJsonRecord(d);
  return [
    ...new Set([
      ...readStringArrayFromJson(r?.usedTokenIds),
      ...readStringArrayFromJson(r?.usedInputTokens).map(createCashuTokenId),
    ]),
  ];
};
const issuedId = (d: DA.JsonValue | null) => {
  const r = readJsonRecord(d);
  const l = ne(r?.issuedToken);
  return ne(r?.issuedTokenId) ?? (l ? createCashuTokenId(l) : null);
};
const mergeD = (
  a: DA.JsonValue | null,
  b: DA.JsonValue | null,
): DA.JsonValue | null => {
  const ra = readJsonRecord(a);
  const rb = readJsonRecord(b);
  return ra || rb ? { ...(ra ?? {}), ...(rb ?? {}) } : null;
};
export const transactionTitleKey = (x: {
  category: LS.TransactionCategory;
  direction: LS.TransactionDirection;
  method: string | null;
}): I18nKey =>
  x.category === "lightning"
    ? x.direction === "in"
      ? x.method === "lightning_address"
        ? "transactionTopupLnAddress"
        : "transactionTopupInvoice"
      : x.method === "lightning_address"
        ? "transactionPaidLightningAddress"
        : "transactionPaidLightningInvoice"
    : x.category === "contacts"
      ? x.direction === "in"
        ? "transactionReceivedFromContact"
        : "transactionSentToContact"
      : x.method === "cashu_receive"
        ? "transactionCashuInserted"
        : x.method === "cashu_restore"
          ? "transactionCashuRestored"
          : "transactionCashuIssued";
export const isPaymentRequestTransaction = (x: {
  details: DA.JsonValue | null;
  direction: LS.TransactionDirection;
  method: string | null;
}) =>
  x.direction === "in" &&
  x.method === "cashu_chat" &&
  reqIdOf(x.details) !== null;
const settledSt = (op: LSH.StoredOperation): LS.TransactionStatus | null =>
  op.kind === "send" || op.kind === "receive"
    ? null
    : op.status === "paid" || op.status === "done"
      ? "ok"
      : op.status === "unpaid" || op.status === "failed"
        ? "error"
        : null;
const TX_RANK: Record<LS.TransactionStatus, number> = {
  ok: 0,
  pending: 1,
  declined: 2,
  error: 2,
};
export interface TransactionItem {
  amount: number | null;
  category: LS.TransactionCategory;
  contactId: string | null;
  createdAtSec: number;
  details: DA.JsonValue | null;
  direction: LS.TransactionDirection;
  error: string | null;
  fee: number | null;
  hiddenReason: "duplicate" | null;
  id: string;
  isReturned: boolean;
  method: string | null;
  mint: string | null;
  note: string | null;
  pendingLabel: string | null;
  status: LS.TransactionStatus;
  unit: string | null;
}
const mapItem = (
  r: LS.TransactionRecord,
  op: LSH.StoredOperation | null,
  details: DA.JsonValue | null,
): TransactionItem => {
  const note = ne(r.note);
  return {
    amount: r.amount,
    category: r.category,
    contactId: r.contactId,
    createdAtSec: r.createdAtSec,
    details,
    direction: r.direction,
    error: ne(r.error),
    fee: r.fee,
    hiddenReason: null,
    id: r.id,
    isReturned: op?.kind === "send" && op.status === "returned",
    method: ne(r.method),
    mint: ne(r.mint),
    note:
      r.category === "lightning" ? LSH.formatLightningDescription(note) : note,
    pendingLabel: ne(r.pendingLabel),
    status:
      r.status === "pending" ? ((op && settledSt(op)) ?? "pending") : r.status,
    unit: ne(r.unit),
  };
};
const betterTx = (a: TransactionItem, b: TransactionItem) =>
  TX_RANK[a.status] !== TX_RANK[b.status]
    ? TX_RANK[a.status] < TX_RANK[b.status]
    : (a.contactId === null) !== (b.contactId === null)
      ? a.contactId !== null
      : a.createdAtSec < b.createdAtSec;
const setNew = <K, V>(m: Map<K, V>, k: K, v: V) => {
  if (!m.has(k)) m.set(k, v);
};
export const buildTransactionHistory = (
  records: Arr<LS.TransactionRecord>,
  ops: Arr<LSH.StoredOperation>,
) => {
  const byTx = new Map<string, LSH.StoredOperation>();
  const byLeg = new Map<string, LSH.StoredOperation>();
  for (const op of ops) {
    byTx.set(LS.transactionIdForOperation(op.id), op);
    if (op.kind === "melt" && op.quoteId)
      byLeg.set(`q:${op.mint}|${op.quoteId}`, op);
    if (op.kind === "send" && op.tokenText)
      byLeg.set(`t:${createCashuTokenId(op.tokenText)}`, op);
    if (op.kind === "melt" && op.invoice) byLeg.set(`i:out:${op.invoice}`, op);
    if (op.kind === "topup" && op.invoice) byLeg.set(`i:in:${op.invoice}`, op);
  }
  const opFor = (r: LS.TransactionRecord, d: DA.JsonValue | null) => {
    const direct = byTx.get(r.id);
    if (direct) return direct;
    const rec = readJsonRecord(d);
    const mq = ne(rec?.meltQuoteId);
    const inv = ne(rec?.lightningInvoice);
    for (const k of [
      mq && r.mint ? `q:${r.mint}|${mq}` : "",
      ...[issuedId(d), ...usedIds(d)].map((t) => (t ? `t:${t}` : "")),
      inv ? `i:${r.direction}:${inv}` : "",
    ])
      if (k && byLeg.has(k)) return byLeg.get(k)!;
    return null;
  };
  const evKey = new Map<string, string>();
  const items = records
    .map((r) => {
      const details = parseJson(r.detailsJson);
      const op = opFor(r, details);
      const g = readStringArrayFromJson(
        readJsonRecord(details)?.gainedTokenIds,
      )[0];
      const k = g ? `g:${g}` : op ? `o:${op.id}` : "";
      if (k) evKey.set(r.id, k);
      return mapItem(r, op, details);
    })
    .sort(
      (a, b) =>
        b.createdAtSec - a.createdAtSec ||
        (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
    );
  const req = new Map<string, TransactionItem>();
  const ful = new Map<string, TransactionItem>();
  const emit = new Map<string, TransactionItem>();
  const sp = new Map<string, TransactionItem>();
  for (const x of items) {
    const rid = reqIdOf(x.details);
    if (rid) {
      if (isPaymentRequestTransaction(x)) setNew(req, rid, x);
      else if (x.status === "ok") setNew(ful, rid, x);
    }
    if (x.status !== "ok") continue;
    const iss = issuedId(x.details);
    if (iss) setNew(emit, iss, x);
    for (const t of usedIds(x.details)) setNew(sp, t, x);
  }
  const folded = items.filter((x) => {
    const rid = reqIdOf(x.details);
    if (rid) {
      if (isPaymentRequestTransaction(x)) return req.get(rid)?.id === x.id;
      if (req.has(rid)) return false;
      if (x.status === "ok") return ful.get(rid)?.id === x.id;
    }
    const iss = issuedId(x.details);
    return !iss || !sp.has(iss);
  });
  const best = new Map<string, TransactionItem>();
  for (const x of folded) {
    const k = evKey.get(x.id);
    if (k && (!best.has(k) || betterTx(x, best.get(k)!))) best.set(k, x);
  }
  return {
    transactions: folded.map((x): TransactionItem => {
      const k = evKey.get(x.id);
      let out: TransactionItem =
        k && best.get(k) !== x ? { ...x, hiddenReason: "duplicate" } : x;
      const em = usedIds(out.details)
        .map((t) => emit.get(t))
        .find((e) => e && e.id !== out.id);
      if (em) out = { ...out, details: mergeD(out.details, em.details) };
      const rid = reqIdOf(x.details);
      const f =
        rid && isPaymentRequestTransaction(x) ? ful.get(rid) : undefined;
      return f ? { ...out, details: mergeD(out.details, f.details) } : out;
    }),
  };
};
export const deriveDeclinedRequestIds = (
  rows: Arr<Pick<LS.MessageRecord, "content" | "rumorId" | "createdAtSec">>,
) => {
  const byR = new Map<string, string>();
  for (const r of rows) {
    const c = r.content ?? "";
    const rid = /creq[ab]/i.test(c) ? ne(r.rumorId) : null;
    const req = rid
      ? (parseCashuPaymentRequestMessage(c)?.requestId ?? "").trim()
      : "";
    if (rid && req) byR.set(rid, req);
  }
  const out = new Set<string>();
  if (!byR.size) return out;
  for (const r of rows) {
    const c = r.content ?? "";
    if (!c.includes(DECLINE)) continue;
    const rid = (
      parseLinkyPaymentRequestDeclineMessage(c)?.requestRumorId ?? ""
    ).trim();
    const req = rid ? byR.get(rid) : undefined;
    if (req) out.add(req);
  }
  return out;
};
export const readRepeatablePayment = (
  x: TransactionItem,
  byId: ReadonlyMap<string, { lnAddress: string | null; npub: string | null }>,
) => {
  if (
    x.direction !== "out" ||
    x.status !== "ok" ||
    x.amount === null ||
    (x.method !== "cashu_chat" && x.method !== "lightning_address") ||
    (x.unit && x.unit !== "sat") ||
    !x.contactId
  )
    return null;
  const c = byId.get(x.contactId);
  return c && (c.npub || c.lnAddress)
    ? { amountSat: x.amount, contactId: x.contactId }
    : null;
};
type Answer = "declined" | "paid";
export type PaymentRequestStatus = Answer | "requested";
export type ReceivedSatByRequestId = ReadonlyMap<ReqId, number>;
export type TransactionRequestStatus = "declined" | "paid" | "pending" | null;
type ConvMsg = Pick<
  Msg,
  "content" | "createdAtSec" | "direction" | "replyToId" | "rumorId"
>;
export const receivedSatByRequestId = (
  records: Arr<{
    readonly amount: number | null;
    readonly detailsJson: string | null;
    readonly direction: string;
    readonly method: string | null;
    readonly status: string;
    readonly unit: string | null;
  }>,
): ReceivedSatByRequestId => {
  const m = new Map<ReqId, number>();
  for (const r of records) {
    if (
      r.direction !== "in" ||
      r.status !== "ok" ||
      r.method !== "cashu_receive" ||
      r.unit !== "sat" ||
      r.amount === null
    )
      continue;
    const req = reqIdOf(parseJson(r.detailsJson));
    if (req === null) continue;
    const id = PR.PaymentRequestId.make(req);
    m.set(id, (m.get(id) ?? 0) + r.amount);
  }
  return m;
};
export const paidAtSecByRequestId = (
  records: Arr<{
    readonly createdAtSec: number;
    readonly detailsJson: string | null;
    readonly direction: string;
    readonly status: string;
  }>,
): ReadonlyMap<ReqId, number> => {
  const m = new Map<ReqId, number>();
  for (const r of records) {
    if (r.direction !== "out" || r.status !== "ok") continue;
    const req = reqIdOf(parseJson(r.detailsJson));
    if (req === null) continue;
    const id = PR.PaymentRequestId.make(req);
    const prev = m.get(id);
    if (prev === undefined || r.createdAtSec < prev) m.set(id, r.createdAtSec);
  }
  return m;
};
export const isRequestPaidInFull = (
  rec: ReceivedSatByRequestId,
  id: ReqId,
  amount: number | null,
) => {
  const sat = rec.get(id) ?? 0;
  return sat > 0 && sat >= (amount ?? 0);
};
export const transactionRequestStatus = (
  item: TransactionItem,
  rec: ReceivedSatByRequestId,
  declined: ReadonlySet<string>,
): TransactionRequestStatus => {
  if (!isPaymentRequestTransaction(item)) return null;
  const id = reqIdOf(item.details);
  if (id === null) return null;
  return isRequestPaidInFull(rec, PR.PaymentRequestId.make(id), item.amount)
    ? "paid"
    : declined.has(id)
      ? "declined"
      : "pending";
};
const partsOf = DA.boundedMemo((c: string) => {
  const req = parseCashuPaymentRequestMessage(c);
  const pay = PR.decodePaymentRequestPayload(c);
  return {
    request: req && { amount: req.amount, requestId: req.requestId },
    payment: pay
      ? { requestId: pay.requestId }
      : extractCashuTokenFromText(c) === null
        ? null
        : { requestId: null },
    isDecline: parseLinkyPaymentRequestDeclineMessage(c) !== null,
  };
}, 5_000);
export const paymentRequestAnswersByRumorId = (
  msgs: Arr<ConvMsg>,
  rec: ReceivedSatByRequestId,
) => {
  const reqs: {
    amount: number | null;
    direction: ConvMsg["direction"];
    requestId: ReqId | null;
    rumorId: string;
  }[] = [];
  for (const m of msgs) {
    const rid = tr(m.rumorId);
    const { request } = partsOf(m.content);
    if (rid && request)
      reqs.push({ ...request, direction: m.direction, rumorId: rid });
  }
  const latest = new Map<string, { at: number; st: Answer }>();
  const ans = (rid: string, at: number, st: Answer) => {
    const p = latest.get(rid);
    if (!p || p.at <= at) latest.set(rid, { at, st });
  };
  for (const m of msgs) {
    const { isDecline, payment } = partsOf(m.content);
    const at = m.createdAtSec || 0;
    const rTo = tr(m.replyToId);
    if (isDecline && rTo) ans(rTo, at, "declined");
    if (!payment || m.direction !== "out") continue;
    for (const r of reqs)
      if (
        r.direction === "in" &&
        ((r.requestId !== null && payment.requestId === r.requestId) ||
          rTo === r.rumorId)
      )
        ans(r.rumorId, at, "paid");
  }
  const out = new Map([...latest].map(([id, { st }]) => [id, st] as const));
  for (const r of reqs)
    if (
      r.direction === "out" &&
      r.requestId !== null &&
      isRequestPaidInFull(rec, r.requestId, r.amount)
    )
      out.set(r.rumorId, "paid");
  return out;
};
export const requestIdFulfilledBy = (
  pay: Pick<Msg, "content" | "direction">,
  conv: Arr<Pick<Msg, "content" | "direction">>,
) => {
  if (pay.direction !== "in") return null;
  const id = partsOf(pay.content).payment?.requestId ?? null;
  return id !== null &&
    conv.some(
      (m) =>
        m.direction === "out" && partsOf(m.content).request?.requestId === id,
    )
    ? id
    : null;
};
export interface NewOnchainTransferDraft {
  readonly direction: OT.OnchainTransferDirection;
  readonly amount: number | null;
  readonly payoutAddress: string;
}
const isReq = S.is(OT.OnchainTransferRequest);
const FINISHED = new Set<OT.OnchainTransferPhase>([
  "completed",
  "denied",
  "cancelled",
  "refunded",
]);
const NETS: Arr<OT.BitcoinNetwork> = ["mainnet", "testnet", "regtest"];
const col = (v: string | null) => (v && v.length <= 1000 ? v : null);
const isUser = (
  r: { readonly role: string | null; readonly peerPubkey: string | null },
  op: string,
) => r.role === "user" && r.peerPubkey === op;
export const onchainTransferView = (
  r: LS.OnchainTransferRecord,
  op: Pk,
  hist: {
    readonly paidAtSec: ReadonlyMap<ReqId, number>;
    readonly received: ReceivedSatByRequestId;
  },
) => {
  if (!isUser(r, op) || !isDir(r.direction)) return null;
  const update = OT.decodeTransferUpdateColumn(r.updateJson);
  const fee = update?.fee ?? OT.serviceFee(r.amount, r.feeBasisPoints);
  const sendAmount =
    update?.sendAmount ?? OT.amountWithServiceFee(r.amount, r.feeBasisPoints);
  const amount = update === null ? r.amount : sendAmount - fee;
  const req = r.userPaymentRequest
    ? parseCashuPaymentRequestMessage(r.userPaymentRequest)
    : null;
  const phase = OT.onchainTransferPhase({
    direction: r.direction,
    update,
    userCancelledAtSec: r.cancelledAtSec,
    sentAtSec:
      r.sentAtSec ?? hist.paidAtSec.get(PR.PaymentRequestId.make(r.id)) ?? null,
    requestPaid:
      r.direction === "receive" &&
      req?.requestId != null &&
      isRequestPaidInFull(hist.received, req.requestId, req.amount ?? amount),
    payoutTxid: r.payoutTxid,
  });
  return {
    id: r.id,
    createdAtSec: r.createdAtSec,
    direction: r.direction,
    amount,
    fee,
    sendAmount,
    phase,
    update,
    payoutAddress: r.payoutAddress,
    depositAddress: r.depositAddress,
    operatorPaymentRequest: r.operatorPaymentRequest,
    foundPayoutTxid: r.payoutTxid,
    anyAmount: r.direction === "receive" && req?.amount === null,
  };
};
export type OnchainTransferView = NonNullable<
  ReturnType<typeof onchainTransferView>
>;
export const isFinishedOnchainTransferPhase = (p: OT.OnchainTransferPhase) =>
  FINISHED.has(p);
export const unfinishedOnchainTransfers = (ts: Arr<OnchainTransferView>) =>
  ts
    .filter((t) => !FINISHED.has(t.phase))
    .sort(
      (a, b) => b.createdAtSec - a.createdAtSec || b.id.localeCompare(a.id),
    );
export const openOnchainReceive = (ts: Arr<OnchainTransferView>) =>
  unfinishedOnchainTransfers(ts).find(
    (t) =>
      t.direction === "receive" &&
      t.anyAmount &&
      (t.phase === "waitingForDetails" || t.phase === "awaitingDeposit"),
  ) ?? null;
export const isOnchainSendUnpaid = (
  t: Pick<OnchainTransferView, "direction" | "phase">,
) =>
  t.direction === "send" &&
  (t.phase === "waitingForDetails" || t.phase === "readyToSend");
export const newOnchainTransferProblem = (
  d: NewOnchainTransferDraft,
  cfg: OT.OnchainConfig,
) => {
  if (cfg.paused) return "paused" as const;
  if (d.direction === "receive")
    return OT.isOfferedAmount(cfg, "receive", null)
      ? null
      : ("anyAmountUnavailable" as const);
  if (d.amount === null || !OT.isOfferedAmount(cfg, "send", d.amount))
    return "amountMissing" as const;
  const addr = d.payoutAddress.trim();
  return !addr
    ? ("payoutAddressMissing" as const)
    : OT.isValidBitcoinAddress(addr, cfg.network)
      ? null
      : ("payoutAddressInvalid" as const);
};
const isPosInt = (n: number) => Number.isSafeInteger(n) && n > 0;
export const planOnchainTransfer = (p: {
  readonly draft: NewOnchainTransferDraft;
  readonly config: OT.OnchainConfig;
  readonly id: LS.OnchainTransferId;
  readonly nowSec: number;
  readonly operator: Pk;
  readonly userPaymentRequest: string | null;
}): {
  readonly request: OT.OnchainTransferRequest;
  readonly row: LS.OnchainTransferInsert;
} | null => {
  const { draft, config, id, nowSec, operator, userPaymentRequest } = p;
  const send = draft.direction === "send";
  const feeBps = OT.serviceFeeBasisPoints(config, draft.direction);
  const rowAmt = send ? draft.amount : (config.minReceiveAmount ?? null);
  if (
    rowAmt === null ||
    !isPosInt(nowSec) ||
    !isPosInt(rowAmt) ||
    !Number.isSafeInteger(feeBps) ||
    feeBps < 0
  )
    return null;
  const addr =
    OT.canonicalBitcoinAddress(draft.payoutAddress.trim(), config.network) ??
    "";
  const request: OT.OnchainTransferRequest = {
    v: 1,
    type: "request",
    transferId: id,
    direction: draft.direction,
    ...(draft.amount === null ? {} : { amount: draft.amount }),
    feeBasisPoints: feeBps,
    ...(send
      ? { payoutAddress: addr }
      : {
          refund: { to: "sender" },
          ...(userPaymentRequest === null
            ? {}
            : { paymentRequest: userPaymentRequest }),
        }),
  };
  if (!isReq(request)) return null;
  const payout = send ? col(addr) : null;
  const userReq = send ? null : col(userPaymentRequest);
  return {
    request,
    row: {
      id,
      createdAtSec: nowSec,
      role: "user",
      peerPubkey: operator,
      direction: draft.direction,
      amount: rowAmt,
      feeBasisPoints: feeBps,
      ...(payout ? { payoutAddress: payout } : {}),
      ...(send ? {} : { refundToSender: true }),
      ...(userReq ? { userPaymentRequest: userReq } : {}),
    },
  };
};
const transferPatch = (
  row: {
    readonly role: string | null;
    readonly peerPubkey: string | null;
    readonly updateJson: string | null;
  },
  op: Pk,
  u: OT.OnchainTransferUpdate,
) => {
  if (
    !isUser({ role: row.role ?? "user", peerPubkey: row.peerPubkey ?? op }, op)
  )
    return null;
  if (
    OT.newerTransferUpdate(OT.decodeTransferUpdateColumn(row.updateJson), u) !==
    u
  )
    return null;
  const updateJson = col(OT.encodeTransferUpdateColumn(u));
  if (!updateJson) return null;
  const depositAddress = col(u.depositAddress ?? null);
  const operatorPaymentRequest = col(u.paymentRequest ?? null);
  return {
    updateJson,
    ...(depositAddress ? { depositAddress } : {}),
    ...(operatorPaymentRequest ? { operatorPaymentRequest } : {}),
  };
};
export const newestOnchainConfig = (events: Arr<LSTR.AppDataEvent>, op: Pk) => {
  for (const e of [...events].sort((a, b) => b.createdAt - a.createdAt)) {
    if (e.author !== op) continue;
    const cfg = OT.decodeOnchainConfig(e);
    if (O.isSome(cfg)) return cfg.value;
  }
  return null;
};
export const onchainSendPaymentRequest = (
  t: Pick<OnchainTransferView, "id" | "sendAmount">,
  mintUrl: string,
  op: Pk,
) =>
  buildCashuPaymentRequestMessage({
    amount: t.sendAmount,
    mintUrls: [mintUrl],
    recipientNprofile: LSTR.encodeNprofile(op, []),
    requestId: PR.PaymentRequestId.make(t.id),
  });
export const onchainPayoutTarget = (text: string) => {
  const uri = PR.parseBip321Uri(text);
  const address = uri === null ? text.trim() : uri.address;
  return address && NETS.some((n) => OT.isValidBitcoinAddress(address, n))
    ? { address, amountSat: uri?.amountSat ?? null }
    : null;
};
export type HistoryEntry =
  | { readonly kind: "transaction"; readonly item: TransactionItem }
  | {
      readonly kind: "onchainTransfer";
      readonly transfer: OnchainTransferView;
    };
export const historyEntryTime = (e: HistoryEntry) =>
  e.kind === "transaction" ? e.item.createdAtSec : e.transfer.createdAtSec;
export const withOnchainTransfers = (
  txs: Arr<TransactionItem>,
  transfers: Arr<OnchainTransferView>,
): Arr<HistoryEntry> => {
  const ids = new Set<string>(transfers.map(({ id }) => id));
  return [
    ...txs
      .filter((i) => i.status !== "ok" || !ids.has(reqIdOf(i.details) ?? ""))
      .map((item) => ({ kind: "transaction" as const, item })),
    ...transfers
      .filter((t) => FINISHED.has(t.phase))
      .map((transfer) => ({ kind: "onchainTransfer" as const, transfer })),
  ].sort((a, b) => historyEntryTime(b) - historyEntryTime(a));
};
export const applyOnchainTransferAppMessage = (
  ev: LSTR.AppMessageReceived,
  p: {
    readonly operator: Pk | null;
    readonly transfers: LS.OnchainTransfersRepository;
    readonly onUpdated?: (
      u: OT.OnchainTransferUpdate,
      r: LS.OnchainTransferStoredRow,
    ) => void;
  },
) => {
  const u = DA.operatorTransferUpdate(ev, p.operator);
  if (p.operator === null || u === null) return NO_WRITE;
  const op = p.operator;
  let pend = false;
  return runWrite(
    E.flatMap(p.transfers.byId(u.transferId), (row) => {
      const patch = row && transferPatch(row, op, u);
      pend =
        row === null ||
        (patch !== null && (row.role === null || row.peerPubkey === null));
      if (!row || !patch || pend) return E.void;
      return p.transfers.update(u.transferId, patch).pipe(
        E.tap(() =>
          E.sync(() => {
            INS.reportAppLog({
              tag: "onchainTransfer.updateReceived",
              summary: `On-chain operator moved the transfer to ${u.status} (revision ${u.revision})`,
              links: {
                onchainTransfer: u.transferId,
                paymentRequest: u.transferId,
                rumor: ev.messageId,
              },
              payload: {
                status: u.status,
                revision: u.revision,
                fee: u.fee,
                sendAmount: u.sendAmount,
                txid: u.txid ?? null,
                confirmations: u.confirmations ?? null,
                receivedAmount: u.receivedAmount ?? null,
                refundTxid: u.refundTxid ?? null,
                reason: u.reason ?? null,
              },
            });
            p.onUpdated?.(u, row);
          }),
        ),
      );
    }),
  ).then((o) => (o.ok && pend ? FOR_NOW : o));
};
type Dir = OT.OnchainTransferDirection;
type Ph = OT.OnchainTransferPhase;
export const ONCHAIN_TRANSFER_TITLE_KEYS: Record<Dir, I18nKey> = {
  send: "onchainSendTitle",
  receive: "onchainReceiveTitle",
};
export const ONCHAIN_TRANSFER_HISTORY_TITLE_KEYS: Record<Dir, I18nKey> = {
  send: "onchainSendHistoryTitle",
  receive: "onchainReceiveHistoryTitle",
};
export const ONCHAIN_TRANSFER_PHASE_LABEL_KEYS: Record<Ph, I18nKey> = {
  waitingForDetails: "onchainTransferPhaseWaitingForDetails",
  readyToSend: "onchainTransferPhaseReadyToSend",
  sent: "onchainTransferPhaseSent",
  awaitingDeposit: "onchainTransferPhaseAwaitingDeposit",
  depositSeen: "onchainTransferPhaseDepositSeen",
  depositConfirming: "onchainTransferPhaseDepositConfirming",
  shortDeposit: "onchainTransferPhaseShortDeposit",
  waitingForEcash: "onchainTransferPhaseWaitingForEcash",
  completed: "onchainTransferPhaseCompleted",
  denied: "onchainTransferPhaseDenied",
  cancelled: "onchainTransferPhaseCancelled",
  refunded: "onchainTransferPhaseRefunded",
};
export const ONCHAIN_TRANSFER_PHASE_TONES: Record<Ph, Tone> = {
  waitingForDetails: "info",
  readyToSend: "warning",
  sent: "info",
  awaitingDeposit: "warning",
  depositSeen: "info",
  depositConfirming: "info",
  shortDeposit: "danger",
  waitingForEcash: "info",
  completed: "accent",
  denied: "danger",
  cancelled: "neutral",
  refunded: "neutral",
};
export const UNSUCCESSFUL_PHASES: ReadonlySet<Ph> = new Set([
  "denied",
  "cancelled",
  "refunded",
  "shortDeposit",
]);
export const onchainTransferHistoryAmount = (
  t: Pick<
    OnchainTransferView,
    "amount" | "anyAmount" | "direction" | "phase" | "sendAmount" | "update"
  >,
) =>
  t.phase === "denied" || t.phase === "cancelled" || t.phase === "refunded"
    ? (t.update?.refundAmount ?? t.update?.receivedAmount ?? null)
    : t.direction === "send"
      ? t.sendAmount
      : t.anyAmount && t.update?.receivedAmount === undefined
        ? null
        : t.amount;
export const formatServiceFeePercent = (bps: number, lang: string) =>
  new Intl.NumberFormat(DA.normalizeLocale(lang), {
    style: "percent",
    maximumFractionDigits: 2,
  }).format(bps / 10_000);
export type AmountText = Pick<
  ReturnType<typeof DA.makeExactAmountText>,
  "btc" | "exact" | "sats"
> & { readonly display: (amountSat: number) => string };
const END_HINTS = {
  denied: "onchainTransferDeniedHint",
  cancelled: "onchainTransferCancelledHint",
  refunded: "onchainTransferRefundedHint",
} as const;
export const phaseHint = (
  tr: OnchainTransferView,
  sendBusy: boolean,
  t: Translate,
  a: AmountText,
) => {
  const amt = a.display(tr.amount);
  const ph = tr.phase;
  if (ph === "waitingForDetails")
    return t(
      tr.direction === "send"
        ? sendBusy
          ? "onchainSendPayingHint"
          : "onchainSendUnpaidHint"
        : "onchainTransferWaitingForDetailsHint",
    );
  if (ph === "readyToSend") return t("onchainSendReadyHint");
  if (ph === "sent") return t("onchainSendSentHint").replace("{amount}", amt);
  if (ph === "awaitingDeposit")
    return t("onchainReceiveAwaitingDepositHint").replace(
      "{amount}",
      `${a.sats(tr.sendAmount)} (${a.btc(tr.sendAmount)})`,
    );
  if (ph === "depositSeen" || ph === "depositConfirming") return null;
  if (ph === "shortDeposit") {
    const rec = tr.update?.receivedAmount ?? 0;
    return t("onchainReceiveShortDepositHint")
      .replace("{received}", a.exact(rec))
      .replace("{missing}", a.exact(tr.sendAmount - rec))
      .replace("{total}", a.exact(tr.sendAmount));
  }
  if (ph === "waitingForEcash")
    return t("onchainReceiveWaitingForEcashHint").replace("{amount}", amt);
  if (ph === "completed")
    return t(
      tr.direction === "send"
        ? "onchainSendCompletedHint"
        : "onchainReceiveCompletedHint",
    ).replace("{amount}", amt);
  return tr.update?.reason?.trim() || t(END_HINTS[ph]);
};
export const notifyOnchainTransferUpdate = (
  u: OT.OnchainTransferUpdate,
  tr: Pick<LS.OnchainTransferStoredRow, "amount" | "direction" | "sentAtSec">,
  ctx: Pick<
    PM.InboxNotificationsContext,
    | "formatDisplayedAmountText"
    | "isAppVisible"
    | "maybeShowPwaNotification"
    | "pushToast"
    | "t"
  > & {
    readonly route: DA.RouteWithOptionalId;
    readonly openOnchainTransfer: (id: LS.OnchainTransferId) => void;
  },
) => {
  if (
    (ctx.route.kind === "onchainTransfer" && ctx.route.id === u.transferId) ||
    !isDir(tr.direction) ||
    tr.amount === null ||
    (u.status === "accepted" &&
      tr.direction === "send" &&
      tr.sentAtSec !== null)
  )
    return;
  const send = tr.direction === "send";
  const fmt = ctx.formatDisplayedAmountText;
  const text =
    u.status === "accepted"
      ? ctx
          .t(
            send
              ? "onchainSendReadyNotification"
              : "onchainReceiveReadyNotification",
          )
          .replace("{total}", fmt(u.sendAmount))
          .replace("{amount}", fmt(tr.amount))
      : u.status === "completed" && send
        ? ctx
            .t("onchainSendCompletedNotification")
            .replace("{amount}", fmt(tr.amount))
        : u.status === "denied"
          ? ctx.t("onchainTransferDeniedNotification")
          : u.status === "refunded"
            ? ctx.t("onchainTransferRefundedNotification")
            : null;
  if (!text) return;
  PM.showVisibleToast(ctx, text, {
    onClick: () => ctx.openOnchainTransfer(u.transferId),
  });
  void ctx.maybeShowPwaNotification(
    ctx.t("appTitle"),
    text,
    `onchain_${u.transferId}`,
  );
};
const reqLinks = (req: ReqId | null, op: string | null) => ({
  ...(req === null ? {} : { paymentRequest: req }),
  ...(op === null ? {} : { operation: op }),
});
export const reportPaymentRequestPlanned = (a: {
  readonly requestId: ReqId | null;
  readonly amount: number;
  readonly plan: string;
  readonly fee: number | null;
  readonly mint: string | null;
  readonly sourceMint: string | null;
  readonly addsMint: boolean;
  readonly acceptedMints: Arr<string>;
}) =>
  emitIns(
    "app.log",
    "paymentRequest.planned",
    `pay ${a.amount} sat request: ${a.plan}`,
    reqLinks(a.requestId, null),
    a.mint,
    a,
  );
export const reportPaymentRequestLightningMove = (a: {
  readonly requestId: ReqId | null;
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly moveAmount: number;
  readonly outcome: "moved" | "failed";
  readonly operationId: string | null;
  readonly feePaid: number | null;
  readonly detail: string | null;
}) =>
  emitIns(
    "cashu",
    "paymentRequest.lightningMove",
    `request move ${a.moveAmount} sat ${a.outcome}`,
    reqLinks(a.requestId, a.operationId),
    a.targetMint,
    a,
  );
export const reportPaymentRequestDelivery = (a: {
  readonly requestId: ReqId | null;
  readonly transport: "nostr" | "post";
  readonly outcome: "delivered" | "queued" | "failed";
  readonly operationId: string;
  readonly amount: number;
  readonly mint: string;
  readonly detail: string | null;
}) =>
  emitIns(
    "app.log",
    "paymentRequest.delivery",
    `request payload over ${a.transport} ${a.outcome}`,
    reqLinks(a.requestId, a.operationId),
    a.mint,
    a,
  );
export const pendingTokenTransfers = (
  ts: Arr<LSH.TokenTransfer>,
  proofs: Arr<LSH.StoredProof>,
) => {
  const out = new Set(
    proofs
      .filter((p) => p.state === "handedOut" || p.state === "externalized")
      .map((p) => p.operationId),
  );
  return ts
    .filter(
      (t) =>
        t.kind === "send" &&
        (isOpenTransfer(t) || (t.status === "done" && out.has(t.id))),
    )
    .sort((a, b) => b.createdAt - a.createdAt);
};
export const tokenChatMessages = (msgs: Arr<Msg>) => {
  const byToken = new Map<string, Msg[]>();
  for (const m of msgs) {
    const raw =
      extractCashuTokenFromText(m.content) ??
      extractCashuTokenFromText(m.originalContent ?? "");
    const k = raw === null ? null : tokenProofsKey(raw);
    if (k === null) continue;
    const list = byToken.get(k) ?? [];
    if (
      !list.some(
        (x) => x.contactId === m.contactId && x.direction === m.direction,
      )
    )
      list.push(m);
    byToken.set(k, list);
  }
  return (tok: string): Arr<Msg> =>
    byToken.get(tokenProofsKey(tok) ?? "") ?? [];
};
type SendExit<A> = Exit.Exit<A, { readonly _tag: string }>;
export type EnqueueOutbox = (
  i: EnqueueOutboxInput,
) => Promise<SendExit<LSTR.EnqueueReceipt>>;
export type SendPaymentNotice = (
  d: LSTR.PaymentNoticeDraft,
) => Promise<SendExit<LSTR.PaymentNoticeReceipt>>;
const isRumor = S.is(LSTR.RumorId);
const decTok = S.decodeUnknownResult(
  S.Union([LSTR.CashuTokenText, LSTR.PaymentRequestPayloadText]),
);
const reqNpub = (npub: string) => {
  const pk = LSTR.decodeNpub(npub);
  if (!pk) throw new Error("invalid npub");
  return pk;
};
const failMsg = (c: Cause.Cause<{ readonly _tag: string }>) =>
  O.match(Cause.findErrorOption(c), {
    onNone: () => Cause.pretty(c),
    onSome: (e) => e._tag,
  });
const runSend = async <A>(fn: () => Promise<SendExit<A>>) => {
  try {
    const exit = await fn();
    return Exit.isSuccess(exit)
      ? { ok: true as const, value: exit.value }
      : { ok: false as const, error: failMsg(exit.cause) };
  } catch (e) {
    return {
      ok: false as const,
      error: DA.getUnknownErrorMessage(e, "publish failed"),
    };
  }
};
export const publishCashuMessagePayment = async (p: {
  appendLocalNostrMessage: DA.AppendLocalNostrMessage;
  batches: Arr<{
    amount: number;
    clientId?: LSTR.ClientId;
    mint: string;
    token: string;
    unit: string | null;
  }>;
  contactId: LS.ContactId;
  contactNpub: string;
  currentNpub: string;
  dependencies?: { makeId?: () => string; nowSec?: () => number };
  enqueueOutbox: EnqueueOutbox;
  logPayStep: (step: string, data?: DA.PaymentLogData) => void;
  nostrMessagesLocal: Arr<Msg>;
  paymentNoticeContext?: LSTR.PaymentNoticeContext;
  paymentNoticeOfferId?: string;
  pendingMessageId: string | null;
  recipientRelays?: Arr<LSTR.RelayUrl>;
  replyContext?: ReplyContext | null;
  sendPaymentNotice: SendPaymentNotice;
  updateLocalNostrMessage: DA.UpdateLocalNostrMessage;
}) => {
  const [myPk, contactPk] = [reqNpub(p.currentNpub), reqNpub(p.contactNpub)];
  const mkId = p.dependencies?.makeId ?? DA.makeLocalId;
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
  const failBatch = (clientId: string, token: string, error: string) => {
    p.logPayStep("publish-failed", { clientId, error });
    unpublished.add(token);
    publishErrors.push({ clientId, error, token });
  };
  for (const b of [...p.batches].reverse()) {
    const text = b.token.trim();
    p.logPayStep("plan-send-token", {
      amount: b.amount,
      mint: b.mint,
      token: DA.previewTokenText(b.token),
    });
    const clientId = b.clientId ?? LSTR.ClientId.make(mkId());
    p.logPayStep("publish-pending", {
      clientId,
      token: DA.previewTokenText(text),
    });
    const tok = decTok(text);
    if (Result.isFailure(tok)) {
      failBatch(clientId, text, "invalid cashu token");
      continue;
    }
    const base = {
      clientId,
      content: text,
      pubkey: myPk,
      status: "pending" as const,
      wrapId: `pending:${clientId}`,
    };
    let localId: string;
    if (canReuse && !reused) {
      localId = p.pendingMessageId ?? "";
      reused = true;
      const w = await p.updateLocalNostrMessage(localId, {
        ...base,
        localOnly: false,
      });
      if (!w.ok) throw new Error(w.error);
    } else {
      const rc = p.replyContext;
      const app = p.appendLocalNostrMessage({
        ...base,
        contactId: p.contactId,
        createdAtSec: now(),
        direction: "out",
        rumorId: null,
        ...(rc?.replyToId
          ? {
              replyToContent: rc.replyToContent,
              replyToId: rc.replyToId,
              rootMessageId: (rc.rootMessageId ?? "").trim() || rc.replyToId,
            }
          : {}),
      });
      localId = app.id;
      const w = await app.written;
      if (!w.ok) throw new Error(w.error);
    }
    if (!localId) throw new Error("failed to persist message");
    const res = await runSend(() =>
      p.enqueueOutbox({
        op: {
          _tag: "chat.token",
          draft: new LSTR.TokenMessageDraft({
            to: contactPk,
            token: tok.success,
            clientId,
            ...(relays.length ? { recipientRelays: [...relays] } : {}),
            ...(replyTo === undefined ? {} : { replyTo }),
            ...(root === undefined ? {} : { root }),
          }),
        },
        ref: LSTR.OutboxRef.make(`message:${localId}`),
      }),
    );
    if (!res.ok) {
      failBatch(clientId, text, res.error);
      continue;
    }
    p.updateLocalNostrMessage(localId, {
      createdAtSec: res.value.sentAt,
      rumorId: res.value.rumorId,
    });
    p.logPayStep("publish-ok", { clientId, messageId: res.value.rumorId });
    published.add(text);
  }
  if (published.size > 0) {
    const clientId = LSTR.ClientId.make(mkId());
    const offerId = (p.paymentNoticeOfferId ?? "").trim();
    void runSend(() =>
      p.sendPaymentNotice(
        new LSTR.PaymentNoticeDraft({
          to: contactPk,
          clientId,
          ...(p.paymentNoticeContext === undefined
            ? {}
            : { context: p.paymentNoticeContext }),
          ...(offerId ? { offerId } : {}),
        }),
      ),
    ).then((r) =>
      p.logPayStep("payment-notice-publish", {
        anySuccess: r.ok,
        clientId,
        error: r.ok ? null : r.error,
        wrapId: r.ok ? r.value.recipientCopy.wrapId : null,
      }),
    );
  }
  return {
    hasPendingMessages: unpublished.size > 0,
    publishErrors,
    publishedTokenTexts: [...published],
    unpublishedTokenTexts: [...unpublished],
  };
};
export interface ReceivingMintBookkeeping {
  readonly isMintDeleted: (mintUrl: string) => boolean;
  readonly mintInfoByUrl: ReadonlyMap<
    string,
    { readonly lastCheckedAtSec?: number | null | undefined }
  >;
  readonly refreshMintInfo: (mintUrl: string) => Promise<void> | void;
  readonly touchMintInfo: (mintUrl: string, nowSec: number) => void;
}
export const touchReceivingMint = (
  mint: string,
  b: ReceivingMintBookkeeping,
) => {
  const cleaned = mint.trim().replace(/\/+$/, "");
  if (!cleaned || b.isMintDeleted(cleaned)) return;
  const ex = b.mintInfoByUrl.get(cleaned);
  b.touchMintInfo(cleaned, DA.nowSeconds());
  if (ex && !ex.lastCheckedAtSec) void b.refreshMintInfo(cleaned);
};
const parseNum = (v: string) => {
  const n = v.trim().replace(",", ".");
  if (!/^\d+(?:\.\d*)?$/.test(n)) return null;
  const p = Number.parseFloat(n);
  return Number.isFinite(p) && p > 0 ? p : null;
};
export const recurringAmountFromInput = (i: {
  amountSat: string;
  displayCurrency: DA.DisplayCurrency;
  displayValue: string | null;
  fiatRates: DA.FiatRates | null;
}): RP.RecurringAmount | null => {
  const sat = Number.parseInt(i.amountSat.trim(), 10);
  const ok = Number.isFinite(sat) && sat > 0;
  if (!DA.isFiatDisplayCurrency(i.displayCurrency))
    return ok ? { amount: sat, unit: "sat" } : null;
  const fiat =
    (i.displayValue === null ? null : parseNum(i.displayValue)) ??
    (ok && i.fiatRates
      ? DA.convertSatToFiat(sat, i.displayCurrency, i.fiatRates)
      : null);
  return fiat === null ? null : RP.fiatRecurringAmount(fiat, i.displayCurrency);
};
const fmts = new Map<string, Intl.NumberFormat>();
const fmtFiat = (v: number, lang?: string) => {
  const loc = DA.normalizeLocale(lang);
  let f = fmts.get(loc);
  if (!f)
    fmts.set(
      loc,
      (f = new Intl.NumberFormat(loc, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      })),
    );
  return f.format(v);
};
export const formatRecurringAmountText = (
  amt: RP.RecurringAmount,
  o: {
    displayCurrency: DA.DisplayCurrency;
    fiatRates: DA.FiatRates | null;
    formatSat: (sat: number) => DA.DisplayAmountParts;
    lang?: string;
  },
) => {
  const parts: DA.DisplayAmountParts = (() => {
    if (o.displayCurrency === "hidden") return o.formatSat(0);
    if (RP.isFiatRecurringAmount(amt) && amt.unit === o.displayCurrency)
      return {
        amountText: fmtFiat(RP.recurringFiatValue(amt), o.lang),
        approxPrefix: "",
        unitLabel: DA.getDisplayUnitLabel(amt.unit, o.lang),
      };
    const sat = RP.recurringAmountSat(amt, o.fiatRates);
    if (sat === null)
      return {
        amountText: "…",
        approxPrefix: "",
        unitLabel: DA.getDisplayUnitLabel(o.displayCurrency, o.lang),
      };
    const p = o.formatSat(sat);
    return RP.isFiatRecurringAmount(amt) && !p.approxPrefix
      ? { ...p, approxPrefix: "~" }
      : p;
  })();
  return [`${parts.approxPrefix}${parts.amountText}`, parts.unitLabel.trim()]
    .filter(Boolean)
    .join(" ");
};
const REC_INT_KEYS: Record<
  RP.RecurringIntervalUnit,
  readonly [I18nKey, I18nKey]
> = {
  hour: ["recurringEveryHour", "recurringEveryNHours"],
  day: ["recurringEveryDay", "recurringEveryNDays"],
  week: ["recurringEveryWeek", "recurringEveryNWeeks"],
  month: ["recurringEveryMonth", "recurringEveryNMonths"],
};
const RUN = {
  paid: "recurringRunPaid",
  failed: "recurringRunFailed",
  skipped: "recurringRunSkipped",
} as const;
const p2 = (n: number) => String(n).padStart(2, "0");
export const describeRecurringInterval = (
  i: RP.RecurringInterval,
  t: Translate,
) =>
  i.count === 1
    ? t(REC_INT_KEYS[i.unit][0])
    : t(REC_INT_KEYS[i.unit][1]).replace("{count}", String(i.count));
export const recurringLastRunLabel = (
  o: RP.RecurringPaymentOrder,
  t: Translate,
) => (o.lastRunStatus ? t(RUN[o.lastRunStatus]) : null);
export const epochToDateTimeLocal = (sec: number) => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
export const dateTimeLocalToEpoch = (v: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
    v.trim(),
  );
  if (!m) return null;
  const s = Math.floor(
    new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime() /
      1000,
  );
  return Number.isFinite(s) ? s : null;
};
export const nextFullHourSec = (s: number) => (Math.floor(s / 3600) + 1) * 3600;
export interface RecurringPaymentInput {
  amount: RP.RecurringAmount;
  contactId: string;
  firstDueAtSec: number;
  interval: RP.RecurringInterval;
  note: string | null;
}
export const recurringPaymentColumns = (
  i: RecurringPaymentInput,
  contactId: LS.ContactId,
) => ({
  ...(i.note === null ? {} : { note: i.note }),
  contactId,
  amount: i.amount.amount,
  unit: i.amount.unit,
  intervalUnit: i.interval.unit,
  intervalCount: i.interval.count,
  anchorAtSec: i.firstDueAtSec,
  timeZone: RP.currentTimeZone(),
});
export const readContactId = (cid: string) => {
  const d = LS.ContactId.fromUnknown(cid);
  return d.ok ? d.value : null;
};
export const recurringPaymentUpdate = (
  p: RP.RecurringPaymentPatch,
): LS.RecurringPaymentPatch => ({
  ...(p.lastRunAtSec !== undefined ? { lastRunAtSec: p.lastRunAtSec } : {}),
  ...(p.lastRunStatus !== undefined ? { lastRunStatus: p.lastRunStatus } : {}),
  ...(p.pausedAtSec !== undefined ? { pausedAtSec: p.pausedAtSec } : {}),
  ...(p.progress !== undefined ? { progress: p.progress } : {}),
});
type RailContact = Pick<DA.ContactRowLike, "lnAddress" | "npub">;
export const recurringRecipient = (
  c: RailContact | undefined,
  rail: RP.RecurringRail,
) => (rail === "cashu" ? c?.npub : c?.lnAddress)?.trim() || null;
export const pickRecurringRail = (
  c: RailContact | undefined,
  payWithCashu: boolean,
): RP.RecurringRail | null =>
  payWithCashu && recurringRecipient(c, "cashu")
    ? "cashu"
    : recurringRecipient(c, "lightning")
      ? "lightning"
      : null;
export const requestMintUrls = ({
  allowTestMints,
  defaultMintUrl,
  mainMintUrl,
  mintUrls,
}: {
  readonly allowTestMints: boolean;
  readonly defaultMintUrl: string | null;
  readonly mainMintUrl: string;
  readonly mintUrls: Arr<string>;
}) => [
  ...new Set(
    [
      normMint(defaultMintUrl ?? mainMintUrl) || mainMintUrl,
      ...mintUrls.map(normMint),
    ].filter((m) => m && !DA.isHiddenTestMint(m, allowTestMints)),
  ),
];
const validMn = (m: string | null) => {
  const t = (m ?? "").trim();
  return t && validateMnemonic(t, wordlist) ? t : null;
};
const seedOf = async (m: string) =>
  LSH.Bip39Seed.make(await E.runPromise(bip39MnemonicToSeed(m)));
export const resolveLinkshuSeed = async (
  session: Plat.SignedInSession,
  {
    readCashuMnemonic,
    writeCashuMnemonic,
  }: Pick<Plat.SecretsPort, "readCashuMnemonic" | "writeCashuMnemonic">,
) => {
  const unr = (k: keyof Plat.SessionSecrets) =>
    session.degraded && session.unreadable.has(k);
  if (unr("cashuMnemonic")) return null;
  const { cashuMnemonic, appMnemonic } = session.secrets;
  const hasCashu = Boolean(cashuMnemonic?.trim());
  const valid =
    validMn(hasCashu ? cashuMnemonic : appMnemonic) ??
    validMn(await readCashuMnemonic());
  if (valid) return seedOf(valid);
  if (!hasCashu && unr("appMnemonic")) return null;
  const gen = generateMnemonic(wordlist, 256);
  await writeCashuMnemonic(gen);
  return seedOf(validMn(await readCashuMnemonic()) ?? gen);
};
export const allowTestMintsByDefault = (isDev: boolean, mainMint: string) =>
  isDev || DA.isTestMintUrl(mainMint);
export const resolveAllowTestMints = (stored: boolean | null, def: boolean) =>
  stored ?? def;
export const withoutHiddenTestMints = <T extends { readonly mint: string }>(
  items: Arr<T>,
  allow: boolean,
): Arr<T> =>
  allow ? items : items.filter((i) => !DA.isHiddenTestMint(i.mint, allow));
export const visibleWalletBalances = (
  bs: LSH.WalletBalances,
  allow: boolean,
): LSH.WalletBalances => {
  const perMint = withoutHiddenTestMints(bs.perMint, allow);
  if (perMint === bs.perMint) return bs;
  const amts = perMint.map((b) => b.amount);
  return new LSH.WalletBalances({
    total: LSH.NonNegativeAmount.make(amts.reduce((s, a) => s + a, 0)),
    spendable: LSH.NonNegativeAmount.make(Math.max(0, ...amts)),
    perMint,
  });
};
export const readCashuTokenMemo = (t: string) =>
  (LSH.parseTokenText(t)?.memo ?? "").trim() || null;
export const getMintDisplay = (m: OptStr) => {
  const t = (m ?? "").trim();
  if (!t) return null;
  try {
    return new URL(t).host;
  } catch {
    return t;
  }
};
const tokenIn = DA.boundedMemo((text: string) => {
  if (PP.decodeBankPaymentOffer(text) || PM.parsePrivateImageMessage(text))
    return null;
  const tokenRaw = extractCashuTokenFromText(text);
  const parsed = tokenRaw ? LSH.parseTokenText(tokenRaw) : null;
  return parsed && tokenRaw ? { parsed, tokenRaw } : null;
}, 5_000);
export const getCashuTokenMessageInfo = (
  text: string,
  taken: ReadonlySet<string> = new Set(),
  allowTest = true,
  claims: ReadonlyMap<string, boolean> = new Map(),
  received: ReadonlySet<string> = new Set(),
) => {
  const tok = tokenIn(text);
  if (!tok) return null;
  const { parsed: p, tokenRaw } = tok;
  const k = tokenProofsKey(tokenRaw) ?? "";
  const cl = claims.get(k);
  const sent: "claimed" | "unclaimed" | null =
    cl === undefined ? null : cl ? "claimed" : "unclaimed";
  return {
    tokenRaw,
    memo: (p.memo ?? "").trim() || null,
    mintDisplay: getMintDisplay(p.mint),
    mintUrl: p.mint,
    amount: p.amount,
    unit: p.unit,
    isHiddenTestMint: DA.isHiddenTestMint(p.mint, allowTest),
    isValid: !taken.has(k),
    received: received.has(k),
    sent,
  };
};
export type CashuTokenMessageInfo = NonNullable<
  ReturnType<typeof getCashuTokenMessageInfo>
>;
export const cashuTokenStateKey = (
  i: CashuTokenMessageInfo,
  out: boolean,
): I18nKey | null => {
  const own = out ? i.sent : null;
  return own === "claimed"
    ? "cashuTokenClaimed"
    : own !== null || i.isValid
      ? null
      : !out && i.received
        ? "cashuAccepted"
        : "cashuInvalid";
};
const sumToks = (toks: Arr<string>) => {
  let sum = 0;
  for (const t of toks) {
    const p = LSH.parseTokenText(t);
    if (!p) return null;
    sum += p.amount;
  }
  return sum;
};
export const calculateTransactionHistoryFee = ({
  amount,
  fallbackFee,
  gainedTokens,
  usedTokens,
}: {
  amount: number | null;
  fallbackFee: number | null;
  gainedTokens: Arr<string>;
  usedTokens: Arr<string>;
}) => {
  if (
    amount === null ||
    !Number.isFinite(amount) ||
    amount < 0 ||
    !usedTokens.length
  )
    return fallbackFee;
  const used = sumToks(usedTokens);
  const gained = gainedTokens.length ? sumToks(gainedTokens) : 0;
  if (used === null || gained === null) return fallbackFee;
  const fee = used - Math.trunc(amount) - gained;
  return fee >= 0 ? fee : fallbackFee;
};
