import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import * as LS from "@linky-fit/linkshu";
import * as PR from "@linky-fit/linkshu/payment-request";
import * as Linkstr from "@linky-fit/linkstr";
import { createId, type ContactsRepository } from "@linky-fit/linksync";
import * as PP from "@linky-fit/proxy-payment";
import type { Translate } from "../../i18n/index";
import { ContactId } from "../../lib/evoluIds";
import { lnurlProxyFallback } from "../../lib/lnurlPay";
import { onchainPayoutTarget } from "../../lib/onchainTransfers";
import * as PRM from "../../lib/paymentRequestMessage";
import type { SiteLoginRequest } from "../../lib/siteLogin";
import { runWrite } from "../../lib/storeWrite";
import type { ScanEntryPoint } from "../../state/shell/scan";
import type { WalletCommands } from "../../state/wallet/walletCommands";
import type { ContactRowLike } from "../../types/appTypes";
import { parseNativeDeepLinkUrl } from "../../utils/deepLinks";
import { formatErrorStatus } from "../helpers";
import type { SetStatus } from "./paymentUi";

type Req = PRM.CashuPaymentRequestMessageInfo;
type SaveOpts = { navigateToTokens?: boolean; navigateToWallet?: boolean };
export type ScanDestination =
  | {
      readonly route: "onchainSend";
      readonly payoutAddress: string;
      readonly amount?: number;
    }
  | { readonly route: "bankPayment"; readonly spdPayload: string }
  | { readonly route: "profile" }
  | { readonly route: "contact"; readonly id: ContactId }
  | { readonly route: "lnAddressPay"; readonly lnAddress: string }
  | { readonly route: "lnInvoicePay"; readonly invoice: string }
  | {
      readonly route: "recurringPaymentNew";
      readonly contactId: ContactId;
      readonly amountSat: number | null;
    };
export interface UseScannedTextHandlerParams<TContact extends ContactRowLike> {
  canPayCashuRequest: (request: Req) => boolean;
  closeScan: () => void;
  contacts: readonly TContact[];
  currentNpub: string | null;
  extractCashuTokenFromText: (text: string) => string | null;
  contactsRepository: Pick<ContactsRepository, "insert">;
  lightningInvoiceAutoPayLimit: number;
  lnurlProxyOrigin: string | null;
  navigate: (destination: ScanDestination) => void;
  onchainSendEnabled: boolean;
  onContactIdentifierScanned: ((identifier: string) => Promise<void>) | null;
  openSavedContact: (npub: string) => void;
  payCashuPaymentRequest: (requestInfo: Req) => Promise<void>;
  payLightningInvoiceWithCashu: WalletCommands["payLightningInvoiceWithCashu"];
  requestLightningInvoiceConfirmation: (p: LS.LightningInvoicePreview) => void;
  requestLnurlAuthConfirmation: (p: LS.LnurlAuthPreview) => void;
  requestLnurlWithdrawConfirmation: (p: LS.LnurlWithdrawPreview) => void;
  requestLinkauthLogin: (link: string) => Promise<void>;
  requestSiteLoginConfirmation: (login: SiteLoginRequest) => Promise<void>;
  saveCashuFromText: (text: string, opts?: SaveOpts) => Promise<void>;
  scanAcceptsBankPayment: boolean;
  scanEntryPoint: ScanEntryPoint | null;
  setStatus: SetStatus;
  t: Translate;
}
const parseReq = PRM.parseCashuPaymentRequestMessage;
const EMPTY_INV = { amountSat: null, description: null, expiresAtSec: null };
export const useScannedTextHandler =
  <TContact extends ContactRowLike>(s: UseScannedTextHandlerParams<TContact>) =>
  async (rawValue: string, entryPoint?: ScanEntryPoint): Promise<void> => {
    const raw = rawValue.trim();
    if (!raw) return;
    const ep = entryPoint ?? s.scanEntryPoint;
    const err = (m: string) => `${s.t("errorPrefix")}: ${m}`;
    const close = <R>(fn: () => R) => (s.closeScan(), fn());
    const nav = (d: ScanDestination) => close(() => s.navigate(d));
    const fail = (m: string) => close(() => s.setStatus(m));
    const noRecv = () =>
      ep === "receive" && (fail(s.t("scanReceiveUnsupportedPayment")), true);
    const openOnchain = (text: string) => {
      const tgt = s.onchainSendEnabled ? onchainPayoutTarget(text) : null;
      if (!tgt) return false;
      if (noRecv()) return true;
      const amt = tgt.amountSat === null ? {} : { amount: tgt.amountSat };
      nav({ route: "onchainSend", payoutAddress: tgt.address, ...amt });
      return true;
    };
    let text = (parseNativeDeepLinkUrl(raw)?.text ?? raw).trim();
    const nc = Linkstr.parseNostrConnectUri(text);
    if (nc) {
      const login: SiteLoginRequest = { channel: "relay", request: nc };
      return close(() => void s.requestSiteLoginConfirmation(login));
    }
    if (isLinkauthLink(text))
      return close(() => void s.requestLinkauthLogin(text));
    const bip321 = PR.parseBip321Uri(text);
    if (bip321) {
      const canPayCashuRequest = (c: string) => {
        const r = parseReq(c);
        return r !== null && s.canPayCashuRequest(r);
      };
      const leg = PR.pickBip321PayableLeg(bip321, { canPayCashuRequest });
      if (!leg) {
        if (!openOnchain(text)) fail(s.t("scanUnsupportedBitcoinUri"));
        return;
      }
      text = leg.value;
    }
    if (PP.isBankPaymentPayload(text)) {
      if (noRecv()) return;
      if (!s.scanAcceptsBankPayment) return fail(err(s.t("scanUnsupported")));
      try {
        const { payload: spdPayload } = PP.parseBankPayment(text);
        return nav({ route: "bankPayment", spdPayload });
      } catch (e) {
        const miss = e instanceof Error && e.message === "spd-missing-account";
        const k = miss ? "spdPaymentMissingAccount" : "scanUnsupported";
        return fail(err(s.t(k)));
      }
    }
    const norm = text.replace(/^(nostr|lightning|cashu):/i, "").trim();
    const req = parseReq(norm) ?? parseReq(text) ?? parseReq(raw);
    if (req)
      return noRecv() ? undefined : close(() => s.payCashuPaymentRequest(req));
    const ex = s.extractCashuTokenFromText;
    const cashu = ex(norm) ?? ex(text) ?? ex(raw);
    const save = s.saveCashuFromText;
    if (cashu) return close(() => save(cashu, { navigateToWallet: true }));
    try {
      const pk = Linkstr.decodeNpub(norm);
      if (pk) {
        const npub = Linkstr.encodeNpub(pk);
        if ((s.currentNpub ?? "").trim() === npub)
          return (fail(s.t("contactIsYou")), s.navigate({ route: "profile" }));
        const hit = s.contacts.find((c) => (c.npub ?? "").trim() === npub);
        if (hit)
          return (
            fail(s.t("contactExists")),
            void (
              hit.id &&
              s.navigate({ route: "contact", id: ContactId.orThrow(hit.id) })
            )
          );
        if (ep === "contacts" && s.onContactIdentifierScanned)
          return (await s.onContactIdentifierScanned(npub), s.closeScan());
        const row = { id: createId<"Contact">(), npub };
        const res = await runWrite(s.contactsRepository.insert(row));
        if (res.ok) {
          s.setStatus(s.t("contactSaved"));
          s.openSavedContact(npub);
        } else s.setStatus(err(res.error));
        return s.closeScan();
      }
    } catch {
      /* not a valid npub */
    }
    const openLn = () =>
      void (!noRecv() && nav({ route: "lnAddressPay", lnAddress: norm }));
    if (LS.isLightningAddress(norm)) return openLn();
    const auth = LS.parseLnurlAuthTarget(norm);
    if (auth) return close(() => s.requestLnurlAuthConfirmation(auth));
    if (LS.isLnurlWithdrawTarget(norm)) {
      try {
        const fb = lnurlProxyFallback(s.lnurlProxyOrigin);
        const p = await LS.fetchLnurlWithdrawPreview(norm, fb);
        return close(() => s.requestLnurlWithdrawConfirmation(p));
      } catch (e) {
        if (!(e instanceof LS.LnurlTagMismatchError))
          return fail(formatErrorStatus(s.t, e));
      }
    }
    if (LS.isLnurlPayTarget(norm)) return openLn();
    if (/^(lnbc|lntb|lnbcrt)/i.test(norm)) {
      if (noRecv()) return;
      const p = LS.getLightningInvoicePreview(norm);
      s.closeScan();
      const lim = s.lightningInvoiceAutoPayLimit;
      if (p?.amountSat != null && p.amountSat <= lim)
        return void (await s.payLightningInvoiceWithCashu(norm));
      if (p && p.amountSat === null)
        return s.navigate({ route: "lnInvoicePay", invoice: norm });
      const fb = { invoice: norm, ...EMPTY_INV };
      return s.requestLightningInvoiceConfirmation(p ?? fb);
    }
    if (!openOnchain(norm)) fail(err(s.t("scanUnsupported")));
  };
