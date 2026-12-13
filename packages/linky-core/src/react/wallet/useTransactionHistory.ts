import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import { withOnchainTransfers } from "../../lib/onchainTransferHistory";
import * as PRS from "../../lib/paymentRequestStatus";
import { describeRecurringInterval } from "../../lib/recurringPaymentDisplay";
import * as TH from "../../lib/transactionHistory";
import { calculateTransactionHistoryFee as calcFee } from "../../lib/transactionHistoryFee";
import * as HA from "../../state/wallet/history";
import { formatClockTime, formatInteger } from "../../utils/formatting";
import { asNonEmptyString as nonEmpty } from "../../utils/validation";
import { useNostrPictureByNpub } from "../contacts/useProfileCache";
import { useDisplayAmounts, useTranslation } from "../shell";
import { useOnchainTransfers } from "./useOnchainTransfers";
import { useRecurringPaymentOrders } from "./useRecurringPaymentOrders";

export interface ContactSummary {
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
}
export type Tone = "neutral" | "accent" | "warning" | "danger" | "info";
export type TransactionHistory = ReturnType<typeof useTransactionHistory>;
type Item = TH.TransactionItem;
type ReqSt = PRS.TransactionRequestStatus;
type Detail = {
  label: string;
  values: { copyValue?: string; value: string }[];
};
type AmtFmt = Pick<TransactionHistory, "formatAmountText">;
type AmtItem = Pick<Item, "amount" | "direction" | "unit">;
type StrMap = ReadonlyMap<string, string>;
type Fmt = (a: number | null, u: string | null) => string;
const compact = (v: string, max: number, h: number, tl: number) =>
  v.length <= max ? v : `${v.slice(0, h)}...${v.slice(-tl)}`;
export const readLnurlSuccessMessage = (item: Item) => {
  const d = TH.readJsonRecord(item.details);
  const msg = nonEmpty(d?.lnurlSuccessMessage);
  if (msg) return msg;
  const url = nonEmpty(d?.lnurlSuccessUrl);
  const desc = nonEmpty(d?.lnurlSuccessUrlDescription);
  return url ? (desc ? `${desc} ${url}` : url) : null;
};
const buildPill = (t: Translate, i: Item, req: ReqSt) => {
  const pill = (tone: Tone, k: I18nKey) => ({ tone, label: t(k) });
  if (i.hiddenReason === "duplicate")
    return pill("neutral", "transactionDuplicate");
  if (i.isReturned) return pill("neutral", "transactionReturned");
  const pend = req === "pending" || i.status === "pending";
  if (pend || i.pendingLabel === "pending")
    return pill("warning", "transactionPending");
  if (req === "declined")
    return pill("neutral", "paymentRequestStatusDeclined");
  if (i.status === "error" || i.status === "declined")
    return pill("danger", "transactionFailed");
  return null;
};
const buildDetails = (t: Translate, i: Item, tokRef: StrMap, fmt: Fmt) => {
  const d = TH.readJsonRecord(i.details);
  const arr = TH.readStringArrayFromJson;
  const res = (leg: string[], ids: Parameters<typeof arr>[0]) => [
    ...new Set([...leg, ...arr(ids).flatMap((id) => tokRef.get(id) ?? [])]),
  ];
  const usedTokens = res(arr(d?.usedInputTokens), d?.usedTokenIds);
  const legG = [d?.gainedToken, d?.acceptedToken].flatMap(
    (v) => nonEmpty(v) ?? [],
  );
  const gainedTokens = res(legG, d?.gainedTokenIds);
  const { amount, fee: fallbackFee } = i;
  const fIn = { amount, fallbackFee, gainedTokens, usedTokens };
  const fee = i.direction === "out" ? calcFee(fIn) : null;
  const inv = nonEmpty(d?.lightningInvoice);
  const invDesc = inv ? getLightningInvoicePreview(inv)?.description : null;
  const pre = nonEmpty(d?.lightningPreimage);
  const url = nonEmpty(d?.lnurlSuccessUrl);
  const desc = nonEmpty(d?.lnurlSuccessUrlDescription);
  const rows: Detail[] = [];
  const add = (k: I18nKey, v: string | null | undefined, cp?: string) => {
    if (!v) return;
    const item = cp ? { value: v, copyValue: cp } : { value: v };
    rows.push({ label: t(k), values: [item] });
  };
  const toVal = (v: string) => ({
    copyValue: v,
    value: compact(v, 28, 12, 12),
  });
  const addT = (k: I18nKey, toks: string[]) => {
    if (toks.length) rows.push({ label: t(k), values: toks.map(toVal) });
  };
  add("paymentsHistoryFee", fee !== null ? fmt(fee, i.unit) : "");
  add("transactionDetailMint", i.mint);
  add("transactionDetailError", i.error);
  addT("transactionDetailUsedToken", usedTokens);
  addT("transactionDetailGainedToken", gainedTokens);
  add("transactionDetailLnurlSuccessMessage", nonEmpty(d?.lnurlSuccessMessage));
  if (url)
    add("transactionDetailLnurlSuccessUrl", desc ? `${desc} ${url}` : url, url);
  add("transactionDetailLightningMemo", i.note === null ? invDesc : null);
  if (inv)
    add("transactionDetailLightningInvoice", compact(inv, 20, 8, 6), inv);
  if (pre)
    add("transactionDetailLightningPreimage", compact(pre, 20, 8, 6), pre);
  return rows;
};
export const useTransactionHistory = () => {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText: fmtSat } = useDisplayAmounts();
  const nostrPictureByNpub = useNostrPictureByNpub();
  const orders = useRecurringPaymentOrders();
  const tokRef = useAtomValue(HA.tokenByReferenceIdAtom);
  const contactsById = useAtomValue(HA.historyContactsByIdAtom);
  const allTx = useAtomValue(HA.allTransactionsAtom);
  const recv = useAtomValue(HA.receivedSatByRequestIdAtom);
  const transactionsById = useAtomValue(HA.transactionsByIdAtom);
  const declined = useAtomValue(HA.declinedRequestIdsAtom);
  const onchain = useOnchainTransfers();
  const recurringIntervalById: StrMap = useMemo(() => {
    const f = (o: (typeof orders)[number]) =>
      [o.id, describeRecurringInterval(o.schedule.interval, t)] as const;
    return new Map(orders.map(f));
  }, [orders, t]);
  const entries = useMemo(
    () =>
      withOnchainTransfers(
        allTx.filter((i) => !i.hiddenReason),
        onchain,
      ),
    [allTx, onchain],
  );
  const formatAmountText: Fmt = (a, u) =>
    a === null
      ? ""
      : u && u !== "sat"
        ? `${formatInteger(a, lang)} ${u}`
        : fmtSat(a);
  return {
    entries,
    transactionsById,
    contactsById,
    nostrPictureByNpub,
    recurringIntervalById,
    t,
    formatAmountText,
    formatTimeText: (sec: number) => formatClockTime(sec, lang),
    getRequestStatus: (i: Item) =>
      PRS.transactionRequestStatus(i, recv, declined),
    buildProblemStatusPill: (i: Item, st: ReqSt) => buildPill(t, i, st),
    buildDetailEntries: (i: Item) =>
      buildDetails(t, i, tokRef, formatAmountText),
    buildTitle: (i: Item) => {
      if (TH.isPaymentRequestTransaction(i)) return t("requestPaymentLabel");
      const c = i.contactId ? contactsById.get(i.contactId) : null;
      if (!c) return t(TH.transactionTitleKey(i));
      const inD = i.direction === "in";
      const k = inD
        ? "transactionReceivedFromContact"
        : "transactionSentToContact";
      return c.name || c.lnAddress || t(k);
    },
  };
};
export const signedAmountText = (h: AmtFmt, i: AmtItem) => {
  const s = i.direction === "in" ? "+" : "−";
  return i.amount === null
    ? ""
    : `${s} ${h.formatAmountText(i.amount, i.unit)}`;
};
export const historyAmountText = (h: AmtFmt, i: AmtItem) =>
  i.direction === "in"
    ? h.formatAmountText(i.amount, i.unit)
    : signedAmountText(h, i);
