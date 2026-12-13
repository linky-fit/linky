import { useState } from "react";
import { getDisplayFractionDigits } from "../../utils/displayAmounts";
import type { useDisplayAmounts as useDA } from "../displayAmounts";

export interface AmountInput {
  decimalKeyEnabled: boolean;
  inputDisplayValue: string | null;
  onKeyPress: (key: string) => void;
  pasteFromClipboard: () => Promise<boolean>;
}
export const useAmountInputKeypad = (p: {
  amount: string;
  displayAmounts: Pick<
    ReturnType<typeof useDA>,
    | "applyAmountInputKeyWithDraft"
    | "decimalAmountInputKeyVisible"
    | "displayCurrency"
  >;
  initialDisplayValue?: string | null;
  onAmountChange: (amount: string) => void;
  readClipboardText: () => Promise<string | null>;
}) => {
  const { displayAmounts: da, amount, initialDisplayValue: init } = p;
  const apply = da.applyAmountInputKeyWithDraft;
  const { decimalAmountInputKeyVisible: dec, displayCurrency: cur } = da;
  const [draft, setDraft] = useState(() =>
    init == null ? null : { amount, cur, v: init },
  );
  const val = draft?.amount === amount && draft.cur === cur ? draft.v : null;
  const commit = (r: { amountSat: string; displayValue: string }) => {
    setDraft({ amount: r.amountSat, cur, v: r.displayValue });
    p.onAmountChange(r.amountSat);
  };
  return {
    decimalKeyEnabled: dec,
    inputDisplayValue: dec ? val : null,
    onKeyPress: (key: string) => commit(apply(amount, val, key)),
    pasteFromClipboard: async () => {
      const s = (await p.readClipboardText())?.trim().replace(",", ".");
      const d = dec ? getDisplayFractionDigits(cur) : 0;
      const re = d > 0 ? new RegExp(`^\\d+(?:\\.\\d{0,${d}})?$`) : /^\d+$/;
      if (s === undefined || !re.test(s)) return false;
      let r = { amountSat: "", displayValue: "" };
      for (const k of s) r = apply(r.amountSat, r.displayValue, k);
      commit(r);
      return true;
    },
  };
};
