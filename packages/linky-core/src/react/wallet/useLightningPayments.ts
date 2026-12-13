import * as LS from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useReducer } from "react";
import { paidOverlayContact } from "../../lib/paidOverlay";
import * as Conf from "../../state/shell/confirmations";
import type * as Pay from "../../state/wallet/payments";
import type { LightningInvoicePayment } from "../../state/wallet/walletCommands";
import * as UI from "./paymentUi";
import { useKnownLnAddressPayContact as useKnownLn } from "./usePaymentDrafts";

const penA = Conf.pendingLightningInvoiceAtom;
const quoA = Conf.lightningInvoiceQuoteAtom;
const postA = Conf.postPaySaveContactAtom;
const invPay = (k: Pay.PayInvoiceOutcome["_tag"]): LightningInvoicePayment =>
  k === "Paid"
    ? "paid"
    : /Pending|Failed|NetworkError/.test(k)
      ? "unknown"
      : "notSent";
export const useLightningPayments = (
  p: UI.SendingUiParams & { leaveToWallet: () => void },
) => {
  const { t, setStatus: set } = p;
  const reg = UI.useRegistry();
  const cmd = UI.usePaymentsCommands();
  const sup = UI.useRememberLinkySupport();
  const pen = useAtomValue(penA);
  const [round, requote] = useReducer((r: number) => r + 1, 0);
  const { knownLnAddressPayContact: contact } = useKnownLn(p.routeKind);
  useEffect(() => {
    if (!pen || pen.amountSat === null || !cmd) return reg.set(quoA, null);
    const { invoice } = pen;
    const ac = new AbortController();
    const setQ = (outcome: Pay.QuoteLightningInvoiceOutcome | "pending") =>
      !ac.signal.aborted && reg.set(quoA, { invoice, outcome });
    const fail = (e: unknown) => {
      const detail = UI.getUnknownErrorMessage(e, "quote failed");
      setQ({ _tag: "Failed", detail });
    };
    setQ("pending");
    void cmd.quoteLightningInvoice(invoice).then(setQ, fail);
    return () => ac.abort();
  }, [cmd, pen, reg, round]);
  const noCmd = () => set(`${t("errorPrefix")}: Cashu storage is not ready`);
  const payInv = async (inv: string, opts?: Pay.PayInvoiceOptions) => {
    if (!cmd) {
      noCmd();
      return "Invalid" as const;
    }
    const prev = LS.getLightningInvoicePreview(inv.trim());
    const amt = prev?.amountSat ?? opts?.amountSat ?? null;
    p.showPaymentSending({ direction: "out", amountSat: amt });
    const o = await cmd.payLightningInvoice(inv, opts);
    p.dismissPaymentSending();
    if (o._tag === "Paid") {
      UI.showPaid(p, o.receipt.paidAmount, "paidSent");
      p.rememberFirstPayment();
    } else if (!UI.reportPayFailure(p, o, true)) return o._tag;
    if (/^(manual|lnInvoice)Pay$/.test(p.routeKind)) p.leaveToWallet();
    return o._tag;
  };
  return {
    payLightningInvoiceWithCashu: async (inv: string, amt?: number) =>
      invPay(await payInv(inv, amt != null ? { amountSat: amt } : undefined)),
    payLightningAddressWithCashu: async (
      lnAddress: string,
      amountSat: number,
      comment: string | null = null,
      preview: LS.LnurlPayPreview | null = null,
    ) => {
      if (!cmd) return noCmd();
      const oc = paidOverlayContact(contact);
      p.showPaymentSending({ direction: "out", amountSat, contact: oc });
      const args = { lnAddress, amountSat, contact, comment, preview };
      const o = await cmd.payLightningAddress(args);
      p.dismissPaymentSending();
      if (o._tag === "Paid") {
        const paid = o.receipt.paidAmount;
        const { lightningAddress: ln, successAction: sa } = o;
        p.rememberFirstPayment();
        sup(contact);
        const name =
          (contact?.name ?? "").trim() ||
          LS.getLnurlPayDisplayText(lnAddress.trim());
        UI.showPaid(p, paid, "paidSentTo", { name, contact: oc });
        if (sa?.tag === "message")
          set(t("lnurlSuccessActionMessage").replace("{message}", sa.message));
        else if (sa?.tag === "url") {
          const msg = t("lnurlSuccessActionUrl");
          const d = sa.description ?? "";
          set(msg.replace("{description}", d).replace("{url}", sa.url));
        }
        if (ln && !contact?.id)
          reg.set(postA, { lnAddress: ln, amountSat: paid });
      } else if (!UI.reportPayFailure(p, o, true)) return;
      p.leaveToWallet();
    },
    closeLightningInvoiceConfirmation: () => reg.set(penA, null),
    confirmLightningInvoicePayment: async () => {
      if (!pen) return;
      const inv = pen.invoice;
      const st = reg.get(quoA);
      const q = st?.invoice === inv ? st.outcome : null;
      const quote = q && q !== "pending" && q._tag === "Quoted" ? q : undefined;
      const ended = await payInv(inv, { quote });
      if (ended === "Paid" || ended === "Pending") reg.set(penA, null);
      else requote();
    },
  };
};
