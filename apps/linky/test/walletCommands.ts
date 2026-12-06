import type { LightningInvoicePayment } from "@linky-fit/linky-core/state/wallet/walletCommands";
import type { WalletCommands } from "@linky-fit/linky-core/state/wallet/walletCommands";
import { vi } from "vitest";

/** Wallet commands whose every call a test can inspect; a payment resolves when the test says. */
export const fakeWalletCommands = () => {
  const pending: Array<() => void> = [];
  const settle = () => pending.splice(0).forEach((resolve) => resolve());
  const later = () => new Promise<void>((resolve) => pending.push(resolve));
  const commands = {
    closeCashuPaymentRequestConfirmation: vi.fn(),
    closeLightningInvoiceConfirmation: vi.fn(),
    closeLnurlWithdrawConfirmation: vi.fn(),
    closePaymentMintMeltConfirmation: vi.fn(),
    confirmCashuPaymentRequest: vi.fn(later),
    confirmLightningInvoicePayment: vi.fn(later),
    confirmLnurlWithdraw: vi.fn(later),
    confirmPaymentMintMelt: vi.fn(later),
    enterCashuPaymentRequestAmount: vi.fn(later),
    payChatPaymentRequest: vi.fn(later),
    payLightningAddressWithCashu: vi.fn(later),
    payLightningInvoiceWithCashu: vi.fn(() =>
      later().then((): LightningInvoicePayment => "paid"),
    ),
    payOnchainTransferPaymentRequest: vi.fn(later),
    paySelectedContact: vi.fn(later),
    reclaimHandedOutTokens: vi.fn(later),
    requestSelectedContact: vi.fn(later),
    restoreAndReclaimAllTokens: vi.fn(later),
    restoreMissingTokens: vi.fn(later),
    saveCashuFromText: vi.fn<WalletCommands["saveCashuFromText"]>(later),
    settleBankPaymentOffer: vi.fn(later),
  } satisfies WalletCommands;
  return { commands, owner: { read: () => commands }, settle };
};
