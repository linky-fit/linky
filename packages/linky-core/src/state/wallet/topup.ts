import type { TopupQuote } from "@linky-fit/linkshu";
import type { PaymentRequestId } from "@linky-fit/linkshu/payment-request";
import { Atom } from "effect/reactivity";
import { waitingTokensAtom } from "./mintTrust";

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
export const waitingTopupTokenAtom = Atom.readable((get) => {
  const active = get(activeTopupAtom);
  if (!active || active.quote) return null;
  return (
    get(waitingTokensAtom).find(
      (token) => token.requestId === active.requestId,
    ) ?? null
  );
});
export const topupInvoiceErrorAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
export const topupInvoiceBusyAtom = Atom.keepAlive(Atom.make(false));
/** The Cashu request alone or a Lightning invoice with an optional Cashu request. */
export const topupInvoiceQrPayloadAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
export const topupInvoiceCashuRequestAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
