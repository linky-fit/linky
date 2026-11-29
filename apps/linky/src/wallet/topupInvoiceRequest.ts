import { Atom } from "effect/reactivity";

/**
 * The sats the open top-up invoice was asked for, set by the amount screen
 * before it opens the invoice; null after a restart, so the invoice screen
 * then returns to the amount entry. A paid top-up clears the flow's own
 * amount at once, which can be before the invoice screen first renders.
 */
export const topupInvoiceRequestAtom = Atom.keepAlive(
  Atom.make<number | null>(null),
);
