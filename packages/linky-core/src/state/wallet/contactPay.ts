import type { ContactId } from "@linky-fit/linksync";
import { Atom } from "effect/reactivity";

// The contact pay screen's draft; leaving the screen resets it.
export const payAmountAtom = Atom.keepAlive(Atom.make(""));
export const contactPaymentIntentAtom = Atom.keepAlive(
  Atom.make<"pay" | "request">("pay"),
);
/** Null until the screen picks the method the contact can be paid with. */
export const contactPayMethodAtom = Atom.keepAlive(
  Atom.make<"cashu" | "lightning" | null>(null),
);

/** The lightning address pay screen's draft, and the contact it was opened for. */
export interface LnAddressPayDraft {
  readonly amount: string;
  /** The user tapped the balance instead of naming an amount, so the fee may come out of it. */
  readonly sendsAll: boolean;
  readonly note: string;
  readonly contactId: ContactId | null;
}

export const lnAddressPayAtom = Atom.keepAlive(
  Atom.make<LnAddressPayDraft>({
    amount: "",
    sendsAll: false,
    note: "",
    contactId: null,
  }),
);

/** The lightning address the Expo pay screen pays, set by its opener before it navigates; null opens no payment. */
export const lnAddressPayTargetAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);

/** The invoice the Expo amount screen pays, set by its opener before it navigates; null opens no payment. */
export const lnInvoicePayTargetAtom = Atom.keepAlive(
  Atom.make<string | null>(null),
);
