import type {
  LightningInvoicePreview,
  LnurlAuthPreview,
  LnurlWithdrawPreview,
} from "@linky-fit/linkshu";
import type { PendingSiteLogin } from "../../lib/siteLogin";
import type { CashuPaymentRequestMessageInfo } from "../../lib/paymentRequestMessage";
import type { ContactRowLike, LocalNostrMessage } from "../../types/appTypes";
import { keep } from "../platform";
import type {
  PaymentRequestQuote,
  QuoteLightningInvoiceOutcome,
} from "../wallet/payments";
import { ownerCommandsAtom } from "./ownerCommands";
export interface LightningInvoiceQuoteState {
  readonly invoice: string;
  readonly outcome: "pending" | QuoteLightningInvoiceOutcome;
}
export interface PendingCashuPaymentRequest {
  readonly request: CashuPaymentRequestMessageInfo;
  readonly quote: PaymentRequestQuote | null;
  readonly chat: {
    readonly message: LocalNostrMessage;
    readonly contact: ContactRowLike;
  } | null;
  readonly recipientDiffers: boolean;
  readonly insufficientAmount: number | null;
  readonly recipientName?: string | undefined;
  readonly summary?: string | undefined;
  readonly onPaid?: (() => void) | undefined;
  readonly isPaymentAuthorized?: (() => boolean) | undefined;
}
export const pendingLightningInvoiceAtom = keep<LightningInvoicePreview | null>(
  null,
);
export const lightningInvoiceQuoteAtom =
  keep<LightningInvoiceQuoteState | null>(null);
export const pendingCashuPaymentRequestAtom =
  keep<PendingCashuPaymentRequest | null>(null);
export const pendingPaymentMintMoveAtom = keep<{
  readonly fromMint: string;
  readonly toMint: string;
} | null>(null);
export const postPaySaveContactAtom = keep<{
  readonly amountSat: number;
  readonly lnAddress: string;
} | null>(null);
export const pendingLnurlWithdrawAtom = keep<LnurlWithdrawPreview | null>(null);
export const lnurlWithdrawBusyAtom = keep(false);
export const pendingLnurlAuthAtom = keep<LnurlAuthPreview | null>(null);
export const lnurlAuthBusyAtom = keep(false);
export const lnurlAuthDoneAtom = keep(false);
export const pendingSiteLoginAtom = keep<PendingSiteLogin | null>(null);
export const siteLoginBusyAtom = keep(false);
export const siteLoginDoneAtom = keep(false);
export const loginCommandsAtom = ownerCommandsAtom<{
  readonly closeLnurlAuthConfirmation: () => void;
  readonly confirmLnurlAuth: () => Promise<void>;
  readonly closeSiteLoginConfirmation: () => void;
  readonly confirmSiteLogin: () => Promise<void>;
}>();
