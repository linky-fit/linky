import type { TopupQuote } from "@linky-fit/linkshu";
import type { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { Atom } from "effect/reactivity";

/** The QR holds a Cashu request and, when there is a default mint, a Lightning invoice. */
export interface ActiveTopup {
  readonly amountSat: number;
  readonly mint: string | null;
  readonly note: string | null;
  readonly quote: TopupQuote | null;
  /** The cashu request id the QR carries; never the quote id, which must stay in the wallet. */
  readonly requestId: PaymentRequestId;
  readonly mintUrls: readonly string[];
}

export const isChoosingTopupMint = (routeKind: string) =>
  routeKind === "mints" || routeKind === "mint" || routeKind === "mintNew";

export const topupAmountAtom = Atom.keepAlive(Atom.make(""));
export const topupNoteAtom = Atom.keepAlive(Atom.make(""));
export const activeTopupAtom = Atom.keepAlive(
  Atom.make<ActiveTopup | null>(null),
);
export const claimingRequestAtom = Atom.keepAlive(
  Atom.make<PaymentRequestId | null>(null),
);
export const topupInvoiceErrorAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
/** Raised to ask for the invoice again after its request failed. */
export const topupInvoiceAttemptAtom = Atom.keepAlive(Atom.make(0));
export const topupInvoiceBusyAtom = Atom.keepAlive(Atom.make(false));
/** The Cashu request alone or a Lightning invoice with an optional Cashu request. */
export const topupInvoiceQrPayloadAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
export const topupInvoiceCashuRequestAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
