import type { BankPaymentEdits } from "../../lib/bankPaymentForm";
import { keep } from "../platform";
export const bankPaymentPayloadAtom = keep<string | null>(null);
export const bankPaymentEditsAtom = keep<BankPaymentEdits | null>(null);
