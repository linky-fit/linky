import { Atom } from "effect/reactivity";
import type { BankPaymentEdits } from "../../lib/bankPaymentForm";

/** The bank QR the Expo bank payment screen shows, set by its opener before it navigates; null opens nothing. */
export const bankPaymentPayloadAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

/** The field edits the user confirmed for a bank QR, kept while its review and edit screens swap. */
export const bankPaymentEditsAtom = Atom.keepAlive(
  Atom.make<BankPaymentEdits | null>(null),
);
