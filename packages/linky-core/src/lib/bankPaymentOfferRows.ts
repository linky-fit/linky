import * as PP from "@linky-fit/proxy-payment";
import type { LocalNostrMessage as Msg } from "../types/appTypes";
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
export const compareBankPaymentOfferRows = (a: Msg, b: Msg): number =>
  a.createdAtSec - b.createdAtSec || a.id.localeCompare(b.id);
const keys = (m: Msg): string[] => {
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
  chat: readonly Msg[],
  offers: readonly Msg[],
): Msg[] => {
  if (!offers.length) return [...chat];
  const seen = new Set(chat.flatMap(keys));
  const out = [...chat];
  for (const m of offers) {
    const ks = keys(m);
    if (ks.some((k) => seen.has(k))) continue;
    out.push(m);
    for (const k of ks) seen.add(k);
  }
  return out.sort(compareBankPaymentOfferRows);
};
export const mergeBankPaymentOffersIntoLastMessageByContactId = (
  last: ReadonlyMap<string, Msg>,
  offers: readonly Msg[],
): Map<string, Msg> => {
  const out = new Map(last);
  for (const m of offers) {
    const c = out.get(m.contactId);
    if (!c || m.createdAtSec >= (c.createdAtSec || 0)) out.set(m.contactId, m);
  }
  return out;
};
type Rec = { at: number; info: PP.BankPaymentOfferInfo };
const live = (o: Rec, now: number) =>
  !PP.isTerminalBankPaymentOfferStatus(o.info.status) &&
  !PP.isBankPaymentOfferExpired(o.info, o.at, now);
const upd = (o: Rec) => o.info.statusUpdatedAtSec ?? o.at;
export const bankPaymentOfferToOpen = (
  rows: readonly Msg[],
  chatId: string,
  nowSec: number,
  isMin: (id: string) => boolean,
): string | null => {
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
    if (i.status !== "offered" || !live(o, nowSec) || isMin(i.offerId))
      continue;
    const arr = i.initiatedAtSec ?? o.at;
    const overlap = rec.some(
      (x) =>
        x.info.offerId !== i.offerId &&
        x.info.status !== "offered" &&
        x.info.amountText === i.amountText &&
        x.info.amountSat === i.amountSat &&
        (live(x, nowSec) || upd(x) >= arr),
    );
    if (!overlap && (!best || upd(o) > upd(best))) best = o;
  }
  return best?.info.offerId ?? null;
};
