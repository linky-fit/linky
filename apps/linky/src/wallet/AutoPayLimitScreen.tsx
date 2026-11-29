import { useAtom } from "@linky-fit/linkstr-react";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { lightningInvoiceAutoPayLimitAtom } from "@linky-fit/linky-core/state/wallet/prefs";
import { Button, Stack } from "@linky-fit/ui";
import { useState } from "react";
import { readClipboardText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { openTab, useTabsAtBottom } from "../navigation/navigate";
import { AmountKeypad } from "./AmountKeypad";

const ROUTE = { kind: "advancedAutoPayLimit" } as const;

/** The invoice amount up to which a scanned Lightning invoice pays without asking. */
export function AutoPayLimitScreen() {
  const { t } = useTranslation();
  const tabsAtBottom = useTabsAtBottom();
  const [limit, setLimit] = useAtom(lightningInvoiceAutoPayLimitAtom);
  const [amount, setAmount] = useState(() => (limit > 0 ? String(limit) : ""));
  const amountInput = useAmountInputKeypad({
    amount,
    onAmountChange: setAmount,
    displayAmounts: useDisplayAmounts(),
    readClipboardText,
  });
  const amountSat = Number.parseInt(amount.trim(), 10);
  const invalid = !Number.isFinite(amountSat) || amountSat <= 0;
  return (
    <AppScreen route={ROUTE}>
      <Stack flexGrow={1} gap="$md">
        <AmountKeypad amount={amount} input={amountInput} />
        <Button
          testID="auto-pay-limit-save"
          disabled={invalid}
          onPress={() => {
            if (invalid) return;
            setLimit(amountSat);
            openTab("settings", tabsAtBottom);
          }}
        >
          {t("saveChanges")}
        </Button>
      </Stack>
    </AppScreen>
  );
}
