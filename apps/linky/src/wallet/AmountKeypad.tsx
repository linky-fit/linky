import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { AmountInput } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { Keypad, Stack } from "@linky-fit/ui";
import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";
import { DisplayAmount } from "./DisplayAmount";

/** The typed amount above the keypad that edits it; `amount` is sat, as the keypad input keeps it. */
export function AmountKeypad({
  amount,
  input,
  disabled,
  caption,
  below,
}: {
  readonly amount: string;
  readonly input: AmountInput;
  readonly disabled?: boolean | undefined;
  readonly caption?: string | undefined;
  /** Sits between the amount and the keys, e.g. the payment note. */
  readonly below?: ReactNode;
}) {
  const { t } = useTranslation();
  const { displayUnit } = useDisplayAmounts();
  const amountSat = Number.parseInt(amount.trim(), 10);
  // Screens below the top one stay mounted on the web; only the one on screen takes typing.
  const focused = useIsFocused();
  return (
    <>
      {/* On phones the keys sit at the bottom, in thumb reach, with the amount centred above them. */}
      <Stack
        flexGrow={1}
        justifyContent="center"
        gap="$md"
        $short={{ gap: "$sm" }}
        $wide={{ flexGrow: 0 }}
      >
        <Stack
          testID="amount-display"
          paddingVertical="$xl"
          $short={{ paddingVertical: "$none" }}
        >
          <DisplayAmount
            amount={Number.isFinite(amountSat) && amountSat > 0 ? amountSat : 0}
            typedValue={input.inputDisplayValue}
            caption={caption}
            size="lg"
          />
        </Stack>
        {below}
      </Stack>
      <Keypad
        accessibilityLabel={`${t("payAmount")} (${displayUnit})`}
        decimal={input.decimalKeyEnabled}
        disabled={disabled}
        keyboard={focused}
        onKeyPress={input.onKeyPress}
        labels={{
          clear: t("clearForm"),
          decimal: t("decimalPoint"),
          delete: t("delete"),
        }}
      />
    </>
  );
}
