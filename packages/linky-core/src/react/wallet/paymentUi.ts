import type { ReceiveReceipt } from "@linky-fit/linkshu";
import { useAtomSet } from "@linky-fit/linkstr-react";
import { transactionIdForOperation } from "@linky-fit/linksync";
import { useCallback, type Dispatch, type SetStateAction } from "react";
import type { I18nKey, Translate } from "../../i18n/index";
import { isLinkyContact } from "../../lib/feedbackContact";
import type * as PO from "../../lib/paidOverlay";
import * as RM from "../../lib/receivingMint";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import * as Onb from "../../state/contacts/onboarding";
import * as Pay from "../../state/wallet/payments";
import type { LoggedPaymentEventParams } from "../../types/appTypes";
import type { DisplayAmountParts as DAP } from "../../utils/displayAmounts";
import { useAsyncAtom, useRegistry } from "../helpers";
export { useAsyncAtom, useRegistry };
export { getUnknownErrorMessage } from "../../utils/unknown";

export type Shortfall = Exclude<Pay.FundsCheck, { readonly _tag: "Covered" }>;
export type SetStatus = Dispatch<SetStateAction<string | null>>;
interface UiBase {
  formatDisplayedAmountParts: (n: number) => DAP;
  showPaidOverlay: (t?: string, d?: PO.PaidOverlayDetails) => void;
  t: Translate;
}
export interface SendingUiParams extends UiBase {
  dismissPaymentSending: () => void;
  rememberFirstPayment: () => void;
  reportShortfall: (s: Shortfall) => void;
  routeKind: string;
  setStatus: SetStatus;
  showPaymentSending: (d: PO.PaidOverlayDetails) => void;
}
export interface ReceiveUiParams extends UiBase, RM.ReceivingMintBookkeeping {
  logPaymentEvent: (e: LoggedPaymentEventParams) => void;
  rememberCashuTokenKnown: (...tokens: readonly string[]) => void;
}
export const paymentCopy = (tpl: string, a: DAP, name = "") =>
  tpl
    .replace("{amount}", a.approxPrefix + a.amountText)
    .replace("{unit}", a.unitLabel)
    .replace("{name}", name);
export const fmtAmt = (f: (n: number) => DAP, n: number) =>
  paymentCopy("{amount} {unit}", f(n));
type PaidOpt = {
  dir?: "in" | "out";
  name?: string;
  contact?: PO.PaidOverlayContact | null;
};
export const showPaid = (p: UiBase, amt: number, tpl: I18nKey, o?: PaidOpt) =>
  p.showPaidOverlay(
    amt > 0
      ? paymentCopy(p.t(tpl), p.formatDisplayedAmountParts(amt), o?.name)
      : p.t("cashuAccepted"),
    {
      direction: o?.dir ?? "out",
      amountSat: amt > 0 ? amt : null,
      ...(o?.contact !== undefined && { contact: o.contact }),
    },
  );
const ERR = {
  AuthorizationChanged: "payApprovalChanged",
  MissingIdentity: "profileMissingNpub",
  MissingContactNpub: "chatMissingContactNpub",
  InvalidContact: "payFailed",
  Insufficient: "payInsufficient",
  NetworkError: "payNetworkError",
} as const satisfies Record<string, I18nKey>;
type E = keyof typeof ERR;
const isErr = (s: string): s is E => s in ERR;
type PayErr =
  | Shortfall
  | { _tag: "Failed"; detail: string; insufficient?: boolean }
  | { _tag: "Pending" | "InvalidAmount" | "Busy" | "Invalid" | E };
export const reportPayFailure = (p: SendingUiParams, o: PayErr, sf = false) => {
  const { t, setStatus: s } = p;
  if (o._tag === "Pending") {
    s(t("payPending"));
    p.rememberFirstPayment();
    return true;
  }
  if (o._tag === "NeedsMintMove") p.reportShortfall(o);
  else if (sf && o._tag === "Insufficient")
    p.reportShortfall({ _tag: "Insufficient" });
  else if (o._tag === "InvalidAmount")
    s(`${t("errorPrefix")}: ${t("payInvalidAmount")}`);
  else if (o._tag === "Failed")
    s(o.insufficient ? t("payInsufficient") : `${t("payFailed")}: ${o.detail}`);
  else if (isErr(o._tag)) s(t(ERR[o._tag]));
  return false;
};
export const recordReceive = (
  p: ReceiveUiParams,
  r: ReceiveReceipt,
  o?: { raw?: string; cid?: string | null; extra?: Record<string, string> },
) => {
  p.rememberCashuTokenKnown(...(o?.raw ? [o.raw, r.tokenText] : [r.tokenText]));
  RM.touchReceivingMint(r.mint, p);
  p.logPaymentEvent({
    direction: "in",
    status: "ok",
    transactionId: transactionIdForOperation(r.operationId),
    amount: r.amount,
    contactId: o?.cid ?? null,
    details: { acceptedToken: r.tokenText, ...o?.extra },
    mint: r.mint,
    note: readCashuTokenMemo(r.tokenText),
    unit: r.unit,
    method: "cashu_receive",
  });
};
export const usePaymentsCommands = () => useAsyncAtom(Pay.paymentsCommandsAtom);
export const useRememberFirstPayment = () => {
  const set = useAtomSet(Onb.contactsOnboardingHasPaidAtom);
  return useCallback(() => set(true), [set]);
};
export const useRememberLinkySupport = () => {
  const set = useAtomSet(Onb.contactsOnboardingHasSupportedAtom);
  return (c: { readonly npub?: string | null } | null) =>
    void (c && isLinkyContact(c) && set(true));
};
