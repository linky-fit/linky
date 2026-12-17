import { copy } from "../copy";
import { MAX_AMOUNT, parseCzkInput, type CzkAmount } from "../domain";

export interface CashForm {
  readonly amountCzk: CzkAmount | null;
  readonly amountError: string | undefined;
}

/** Reads the cash request's CZK amount; an empty field is an error only once `submitted`. */
export const readCashForm = (
  amountText: string,
  submitted: boolean,
): CashForm => {
  const parsed = parseCzkInput(amountText);
  const amountCzk = parsed !== null && parsed <= MAX_AMOUNT ? parsed : null;
  return {
    amountCzk,
    amountError:
      amountCzk === null && (submitted || amountText.trim() !== "")
        ? copy.cash.amountInvalid
        : undefined,
  };
};
