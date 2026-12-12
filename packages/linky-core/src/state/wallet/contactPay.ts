import type { ContactId } from "@linky-fit/linksync";
import { keep } from "../platform";
export const payAmountAtom = keep("");
export const contactPaymentIntentAtom = keep<"pay" | "request">("pay");
export const contactPayMethodAtom = keep<"cashu" | "lightning" | null>(null);
export interface LnAddressPayDraft {
  readonly amount: string;
  readonly note: string;
  readonly contactId: ContactId | null;
}
export const lnAddressPayAtom = keep<LnAddressPayDraft>({
  amount: "",
  note: "",
  contactId: null,
});
export const lnAddressPayTargetAtom = keep<string | null>(null);
export const lnInvoicePayTargetAtom = keep<string | null>(null);
