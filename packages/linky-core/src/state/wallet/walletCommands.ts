import type { LnurlPayPreview } from "@linky-fit/linkshu";
import type { CashuPaymentRequestMessageInfo } from "../../lib/paymentRequestMessage";
import type { LocalNostrMessage } from "../../types/appTypes";
import { ownerCommandsAtom } from "../shell/ownerCommands";
export interface OnchainTransferPaymentOptions {
  readonly isPaymentAuthorized: () => boolean;
  readonly onPaid: () => void;
  readonly recipientName: string;
  readonly summary: string;
}
export type LightningInvoicePayment = "paid" | "notSent" | "unknown";
export interface WalletCommands {
  readonly payLightningInvoiceWithCashu: (
    invoice: string,
    amountSat?: number,
  ) => Promise<LightningInvoicePayment>;
  readonly payLightningAddressWithCashu: (
    lnAddress: string,
    amountSat: number,
    comment: string | null,
    preview: LnurlPayPreview | null,
  ) => Promise<void>;
  readonly paySelectedContact: (options: {
    note: string | null;
  }) => Promise<void>;
  readonly requestSelectedContact: (options: {
    note: string | null;
  }) => Promise<void>;
  readonly payChatPaymentRequest: (
    message: LocalNostrMessage,
    request: CashuPaymentRequestMessageInfo,
  ) => Promise<void>;
  readonly payOnchainTransferPaymentRequest: (
    request: CashuPaymentRequestMessageInfo,
    options: OnchainTransferPaymentOptions,
  ) => Promise<void>;
  readonly settleBankPaymentOffer: (
    message: LocalNostrMessage,
  ) => Promise<void>;
  readonly saveCashuFromText: (
    text: string,
    options: {
      navigateToTokens?: boolean;
      navigateToWallet?: boolean;
      onResolved?: (resolution: "terminal" | "transient") => void;
    },
  ) => Promise<void>;
  readonly restoreMissingTokens: () => Promise<void>;
  readonly reclaimHandedOutTokens: () => Promise<void>;
  readonly restoreAndReclaimAllTokens: () => Promise<void>;
  readonly confirmLightningInvoicePayment: () => Promise<void>;
  readonly closeLightningInvoiceConfirmation: () => void;
  readonly confirmCashuPaymentRequest: () => Promise<void>;
  readonly enterCashuPaymentRequestAmount: (amountSat: number) => Promise<void>;
  readonly closeCashuPaymentRequestConfirmation: () => void;
  readonly confirmPaymentMintMelt: () => Promise<void>;
  readonly closePaymentMintMeltConfirmation: () => void;
  readonly confirmLnurlWithdraw: () => Promise<void>;
  readonly closeLnurlWithdrawConfirmation: () => void;
}
export const walletCommandsAtom = ownerCommandsAtom<WalletCommands>();
