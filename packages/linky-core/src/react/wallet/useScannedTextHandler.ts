import { isFeatureEnabled } from "../../platform/features";
import type { WalletCommands } from "../../state/wallet/walletCommands";
import { isLinkauthLink } from "@linky-fit/linkauth/signer";
import {
  decodeNpub,
  encodeNpub,
  parseNostrConnectUri,
  type NostrConnectRequest,
} from "@linky-fit/linkstr";
import { createId, type ContactsRepository } from "@linky-fit/linksync";
import React from "react";
import { asksForSiteLogin } from "../../lib/connectedApps";
import { ContactId } from "../../lib/evoluIds";
import {
  lnurlLookupErrorMessage,
  loadLnurlWithdrawPreview,
} from "../../lib/lnurlLookup";
import {
  isLightningAddress,
  isLnurlPayTarget,
  isLnurlWithdrawTarget,
  LnurlTagMismatchError,
  parseLnurlAuthTarget,
  type LnurlAuthPreview,
  type LnurlWithdrawPreview,
} from "@linky-fit/linkshu";
import {
  parseBip321Uri,
  pickBip321PayableLeg,
} from "@linky-fit/linkshu/payment-request";
import { parseNativeDeepLinkUrl } from "../../utils/deepLinks";
import {
  getLightningInvoicePreview,
  type LightningInvoicePreview,
} from "@linky-fit/linkshu";
import {
  isBankPaymentPayload,
  parseBankPayment,
} from "@linky-fit/proxy-payment";
import {
  parseCashuPaymentRequestMessage,
  type CashuPaymentRequestMessageInfo,
} from "../../lib/paymentRequestMessage";
import { onchainPayoutTarget } from "../../lib/onchainTransfers";
import { runWrite } from "../../lib/storeWrite";
import type { ScanEntryPoint } from "../../state/shell/scan";
import type { ContactRowLike } from "../../types/appTypes";
import type { Translate } from "../../i18n/index";
import type { SiteLoginRequest } from "../../lib/siteLogin";

/** The screens scanned text opens, with the values each needs. */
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
  /** Whether a mint the wallet holds pays the request; otherwise a BIP-321 Lightning leg goes first. */
  canPayCashuRequest: (request: CashuPaymentRequestMessageInfo) => boolean;
  closeScan: () => void;
  contacts: readonly TContact[];
  currentNpub: string | null;
  extractCashuTokenFromText: (text: string) => string | null;
  contactsRepository: Pick<ContactsRepository, "insert">;
  lightningInvoiceAutoPayLimit: number;
  /** Where LNURL requests the device cannot make directly are proxied. */
  lnurlProxyOrigin: string | null;
  /** Opens the screen scanned text leads to. */
  navigate: (destination: ScanDestination) => void;
  /** Whether a bitcoin address opens the on-chain send instead of being unsupported. */
  onchainSendEnabled: boolean;
  onContactIdentifierScanned: ((identifier: string) => Promise<void>) | null;
  /** Opens the contact's page once the just-saved row is read back. */
  openSavedContact: (npub: string) => void;
  payCashuPaymentRequest: (
    requestInfo: CashuPaymentRequestMessageInfo,
  ) => Promise<void>;
  payLightningInvoiceWithCashu: WalletCommands["payLightningInvoiceWithCashu"];
  requestLightningInvoiceConfirmation: (
    preview: LightningInvoicePreview,
  ) => void;
  requestLnurlAuthConfirmation: (preview: LnurlAuthPreview) => void;
  requestLnurlWithdrawConfirmation: (preview: LnurlWithdrawPreview) => void;
  requestAppConnection: (link: NostrConnectRequest) => void;
  requestLinkauthLogin: (link: string) => Promise<void>;
  requestSiteLoginConfirmation: (login: SiteLoginRequest) => Promise<void>;
  saveCashuFromText: (
    text: string,
    options?: { navigateToTokens?: boolean; navigateToWallet?: boolean },
  ) => Promise<void>;
  scanAcceptsBankPayment: boolean;
  scanEntryPoint: ScanEntryPoint | null;
  setStatus: React.Dispatch<React.SetStateAction<string | null>>;
  t: Translate;
}

export const useScannedTextHandler = <TContact extends ContactRowLike>({
  canPayCashuRequest,
  closeScan,
  contacts,
  currentNpub,
  extractCashuTokenFromText,
  contactsRepository,
  lightningInvoiceAutoPayLimit,
  lnurlProxyOrigin,
  navigate,
  onchainSendEnabled,
  onContactIdentifierScanned,
  openSavedContact,
  payCashuPaymentRequest,
  payLightningInvoiceWithCashu,
  requestLightningInvoiceConfirmation,
  requestLnurlAuthConfirmation,
  requestLnurlWithdrawConfirmation,
  requestAppConnection,
  requestLinkauthLogin,
  requestSiteLoginConfirmation,
  saveCashuFromText,
  scanAcceptsBankPayment,
  scanEntryPoint,
  setStatus,
  t,
}: UseScannedTextHandlerParams<TContact>) => {
  return React.useCallback(
    async (
      rawValue: string,
      entryPoint?: ScanEntryPoint,
      /** Whether the user closed the scanner that read the text, which drops a lookup's late answer. */
      isClosed: () => boolean = () => false,
    ) => {
      const raw = rawValue.trim();
      if (!raw) return;
      const activeEntryPoint = entryPoint ?? scanEntryPoint;

      /** Opens the on-chain send for a bitcoin address; false when `text` names none. */
      const openOnchainSend = (text: string): boolean => {
        const target = onchainSendEnabled ? onchainPayoutTarget(text) : null;
        if (target === null) return false;
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
        } else {
          navigate({
            route: "onchainSend",
            payoutAddress: target.address,
            ...(target.amountSat === null ? {} : { amount: target.amountSat }),
          });
        }
        closeScan();
        return true;
      };

      const parsedDeepLink = parseNativeDeepLinkUrl(raw);
      let scanText = (parsedDeepLink?.text ?? raw).trim();

      const nostrConnect = parseNostrConnectUri(scanText);
      if (nostrConnect) {
        closeScan();
        if (!asksForSiteLogin(nostrConnect)) {
          requestAppConnection(nostrConnect);
          return;
        }
        void requestSiteLoginConfirmation({
          channel: "relay",
          request: nostrConnect,
        });
        return;
      }

      if (isLinkauthLink(scanText)) {
        closeScan();
        void requestLinkauthLogin(scanText);
        return;
      }

      // BIP 321 / BIP 21 — unified `bitcoin:` URI. The address part is
      // onchain (Linky doesn't settle onchain) so we promote the best
      // available off-chain leg (a Cashu request a held mint pays or that was paid before > BOLT11 >
      // LNURL > lightning address > any Cashu request) into `scanText` and
      // let the rest of the handler dispatch it through the existing flows.
      // Unrecognized extension params (Ark, silent payments, BOLT12 `lno`)
      // are ignored per spec.
      const bip321 = parseBip321Uri(scanText);
      if (bip321) {
        const leg = pickBip321PayableLeg(bip321, {
          canPayCashuRequest: (creq) => {
            const request = parseCashuPaymentRequestMessage(creq);
            return request !== null && canPayCashuRequest(request);
          },
        });
        if (!leg) {
          if (openOnchainSend(scanText)) return;
          setStatus(t("scanUnsupportedBitcoinUri"));
          closeScan();
          return;
        }
        scanText = leg.value;
      }

      if (isBankPaymentPayload(scanText)) {
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
          closeScan();
          return;
        }

        if (!scanAcceptsBankPayment || !isFeatureEnabled("proxyPayments")) {
          setStatus(`${t("errorPrefix")}: ${t("scanUnsupported")}`);
          closeScan();
          return;
        }

        try {
          const payment = parseBankPayment(scanText);
          closeScan();
          navigate({
            route: "bankPayment",
            spdPayload: payment.payload,
          });
          return;
        } catch (error) {
          const message =
            error instanceof Error && error.message === "spd-missing-account"
              ? t("spdPaymentMissingAccount")
              : t("scanUnsupported");
          setStatus(`${t("errorPrefix")}: ${message}`);
          closeScan();
          return;
        }
      }

      const normalized = scanText
        .replace(/^nostr:/i, "")
        .replace(/^lightning:/i, "")
        .replace(/^cashu:/i, "")
        .trim();

      const cashuPaymentRequest =
        parseCashuPaymentRequestMessage(normalized) ??
        parseCashuPaymentRequestMessage(scanText) ??
        parseCashuPaymentRequestMessage(raw);
      if (cashuPaymentRequest) {
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
          closeScan();
          return;
        }

        closeScan();
        await payCashuPaymentRequest(cashuPaymentRequest);
        return;
      }

      const cashu =
        extractCashuTokenFromText(normalized) ??
        extractCashuTokenFromText(scanText) ??
        extractCashuTokenFromText(raw);
      if (cashu) {
        closeScan();
        await saveCashuFromText(cashu, { navigateToWallet: true });
        return;
      }

      try {
        const pubkey = decodeNpub(normalized);
        if (pubkey) {
          const npub = encodeNpub(pubkey);
          const ownNpub = (currentNpub ?? "").trim();
          if (ownNpub && ownNpub === npub) {
            setStatus(t("contactIsYou"));
            closeScan();
            navigate({ route: "profile" });
            return;
          }

          const already = contacts.some(
            (contact) => (contact.npub ?? "").trim() === npub,
          );
          if (already) {
            setStatus(t("contactExists"));
            const existing = contacts.find(
              (contact) => (contact.npub ?? "").trim() === npub,
            );
            closeScan();
            if (existing?.id) {
              navigate({
                route: "contact",
                id: ContactId.orThrow(existing.id),
              });
            }
            return;
          }

          if (activeEntryPoint === "contacts" && onContactIdentifierScanned) {
            await onContactIdentifierScanned(npub);
            closeScan();
            return;
          }

          const result = await runWrite(
            contactsRepository.insert({
              id: createId<"Contact">(),
              npub,
            }),
          );

          if (result.ok) {
            setStatus(t("contactSaved"));
            openSavedContact(npub);
          } else setStatus(`${t("errorPrefix")}: ${result.error}`);

          closeScan();
          return;
        }
      } catch {
        // ignore
      }

      const maybeLnAddress = normalized.trim();
      const isLnAddress = isLightningAddress(maybeLnAddress);
      if (isLnAddress) {
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
          closeScan();
          return;
        }

        closeScan();
        navigate({ route: "lnAddressPay", lnAddress: maybeLnAddress });
        return;
      }

      // LUD-04 carries tag and challenge in the scanned URL itself, so a login
      // is recognized before the withdraw probe fetches the same target.
      const lnurlAuth = parseLnurlAuthTarget(maybeLnAddress);
      if (lnurlAuth) {
        closeScan();
        requestLnurlAuthConfirmation(lnurlAuth);
        return;
      }

      if (isLnurlWithdrawTarget(maybeLnAddress)) {
        try {
          const withdrawPreview = await loadLnurlWithdrawPreview(
            maybeLnAddress,
            lnurlProxyOrigin,
          );
          if (isClosed()) return;
          closeScan();
          requestLnurlWithdrawConfirmation(withdrawPreview);
          return;
        } catch (error) {
          if (isClosed()) return;
          if (!(error instanceof LnurlTagMismatchError)) {
            setStatus(
              `${t("errorPrefix")}: ${lnurlLookupErrorMessage(error, t)}`,
            );
            closeScan();
            return;
          }
        }
      }

      if (isLnurlPayTarget(maybeLnAddress)) {
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
          closeScan();
          return;
        }

        closeScan();
        navigate({ route: "lnAddressPay", lnAddress: maybeLnAddress });
        return;
      }

      if (/^(lnbc|lntb|lnbcrt)/i.test(normalized)) {
        if (activeEntryPoint === "receive") {
          setStatus(t("scanReceiveUnsupportedPayment"));
          closeScan();
          return;
        }

        const preview = getLightningInvoicePreview(normalized);
        closeScan();

        if (
          preview !== null &&
          preview.amountSat !== null &&
          preview.amountSat <= lightningInvoiceAutoPayLimit
        ) {
          await payLightningInvoiceWithCashu(normalized);
          return;
        }
        // An invoice without an amount is paid from its own page, where the
        // user types the amount and sends in one go.
        if (preview !== null && preview.amountSat === null) {
          navigate({ route: "lnInvoicePay", invoice: normalized });
          return;
        }

        requestLightningInvoiceConfirmation(
          preview ?? {
            invoice: normalized,
            amountSat: null,
            description: null,
            expiresAtSec: null,
          },
        );
        return;
      }

      if (openOnchainSend(normalized)) return;

      setStatus(`${t("errorPrefix")}: ${t("scanUnsupported")}`);
      closeScan();
    },
    [
      canPayCashuRequest,
      closeScan,
      contacts,
      currentNpub,
      extractCashuTokenFromText,
      contactsRepository,
      lightningInvoiceAutoPayLimit,
      lnurlProxyOrigin,
      navigate,
      onchainSendEnabled,
      onContactIdentifierScanned,
      payLightningInvoiceWithCashu,
      requestLightningInvoiceConfirmation,
      requestLnurlAuthConfirmation,
      requestLnurlWithdrawConfirmation,
      requestAppConnection,
      requestLinkauthLogin,
      requestSiteLoginConfirmation,
      saveCashuFromText,
      scanAcceptsBankPayment,
      scanEntryPoint,
      setStatus,
      t,
      openSavedContact,
      payCashuPaymentRequest,
    ],
  );
};
