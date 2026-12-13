import type { ContactId } from "@linky-fit/linksync";
import { paidOverlayContact } from "../../lib/paidOverlay";
import type { ContactPayment } from "../../state/wallet/payments";
import type * as T from "../../types/appTypes";
import type { useBankPaymentOfferSettlement as useBPO } from "../messages/useBankPaymentOffers";
import * as UI from "./paymentUi";
import type { useLnAddressPayDraft } from "./usePaymentDrafts";

type BPO = Omit<
  ReturnType<typeof useBPO>,
  "respondToBankPaymentOfferWithGroupState"
>;
interface Params extends UI.SendingUiParams, BPO {
  cashuBalance: number;
  contactPayMethod: "cashu" | "lightning" | null;
  contacts: readonly T.ContactRowLike[];
  payAmount: string;
  pushToast: (m: string) => void;
  respondToBankPaymentOfferWithGroupState: (
    m: T.LocalNostrMessage,
    s: "settled",
  ) => Promise<boolean>;
  settleOnlyEnqueuedTokens?: boolean;
  selectedContact: (T.ContactRowLike & { id?: ContactId | null }) | null;
  openChat: (id: ContactId) => void;
  openLnAddressPay: (ln: string) => void;
  setLnAddressPay: ReturnType<typeof useLnAddressPayDraft>["setLnAddressPay"];
  walletOpRunning: boolean;
}
export const useContactPayments = (p: Params) => {
  const { t, setStatus: set, pushToast: toast } = p;
  const cmd = UI.usePaymentsCommands();
  const sup = UI.useRememberLinkySupport();
  const send = async (args: ContactPayment) => {
    if (!cmd) {
      set(`${t("errorPrefix")}: Cashu storage is not ready`);
      return null;
    }
    const { amountSat, contact: c } = args;
    const name =
      (c.name ?? "").trim() || (c.lnAddress ?? "").trim() || t("appTitle");
    const oc = paidOverlayContact(c);
    p.showPaymentSending({ direction: "out", amountSat, contact: oc });
    const o = await cmd.payContact(args);
    p.dismissPaymentSending();
    if (o._tag === "Sent") {
      for (const err of o.publishErrors) toast(`${t("payFailed")}: ${err}`);
      const tpl = o.queued ? "paidQueuedTo" : "paidSentTo";
      UI.showPaid(p, o.receipt.amount, tpl, { name, contact: oc });
      p.rememberFirstPayment();
      sup(c);
      p.openChat(o.contactId);
      return o.queued ? ("stored" as const) : ("enqueued" as const);
    }
    UI.reportPayFailure(p, o);
    return null;
  };
  return {
    paySelectedContact: async (opt?: { note?: string | null }) => {
      const c = p.selectedContact;
      if (p.walletOpRunning || p.routeKind !== "contactPay" || !c) return;
      const note = (opt?.note ?? "").trim() || null;
      const amt = Number.parseInt(p.payAmount.trim(), 10);
      if (!Number.isFinite(amt) || amt <= 0) return set(t("payInvalidAmount"));
      if (amt > p.cashuBalance && cmd) {
        const f = await cmd.fundsFor(amt);
        if (f._tag !== "Covered") return p.reportShortfall(f);
      }
      if (p.contactPayMethod === "lightning") {
        const ln = (c.lnAddress ?? "").trim();
        const contactId = c.id;
        if (!ln || !contactId) return set(t("payMissingLn"));
        p.setLnAddressPay({ amount: `${amt}`, note: note ?? "", contactId });
        return p.openLnAddressPay(ln);
      }
      await send({ contact: c, amountSat: amt, memo: note });
    },
    settleBankPaymentOffer: async (m: T.LocalNostrMessage) => {
      if (p.walletOpRunning) return;
      const offer = p.getBankPaymentOfferForSettlement(m);
      if (!offer) return set(t("spdPaymentOfferFailed"));
      if (p.isBankPaymentOfferCanceled(offer.offerId))
        return set(t("bankPaymentOfferStatusCanceled"));
      if (!offer.amountSat) return set(t("payInvalidAmount"));
      const cid = m.contactId.trim();
      const contact = p.contacts.find((c) => (c.id ?? "").trim() === cid);
      if (!contact) return set(t("contactNotFound"));
      const sent = await send({
        contact,
        amountSat: offer.amountSat,
        logCompletedOnly: true,
        paymentNoticeContext: "bank_payment_offer",
        paymentNoticeOfferId: offer.offerId,
      });
      if (!sent) return;
      if (sent === "stored" && p.settleOnlyEnqueuedTokens)
        return set(t("bankPaymentOfferSettleNotSent"));
      await p.respondToBankPaymentOfferWithGroupState(m, "settled");
    },
  };
};
