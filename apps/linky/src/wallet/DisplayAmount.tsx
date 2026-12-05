import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  useDisplayAmounts,
  useDisplayCurrencyCycle,
} from "@linky-fit/linky-core/react/displayAmounts";
import type { Lang } from "@linky-fit/linky-core/i18n/index";
import type { DisplayAmountParts } from "@linky-fit/linky-core/utils/displayAmounts";
import { Amount, Pressable, Stack, type AmountProps } from "@linky-fit/ui";
import type { ReactNode } from "react";

/** An amount a tap switches to the next enabled display unit; a plain frame with one unit only. */
export function UnitCyclePressable({
  children,
  cycles = true,
  accessibilityLabel,
  testID,
}: {
  readonly children: ReactNode;
  readonly cycles?: boolean | undefined;
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
}) {
  const { t } = useTranslation();
  const { allowedDisplayCurrencies, cycleDisplayCurrency } =
    useDisplayCurrencyCycle();
  const frame = {
    alignSelf: "center",
    maxWidth: "100%",
    "aria-label": accessibilityLabel,
    testID,
  } as const;
  if (!cycles || allowedDisplayCurrencies.length <= 1)
    return <Stack {...frame}>{children}</Stack>;
  return (
    <Pressable
      {...frame}
      tooltip={t("unitCycleAction")}
      onPress={cycleDisplayCurrency}
    >
      {children}
    </Pressable>
  );
}

/** Keypad input shows as typed, e.g. "12.", with the locale's decimal mark. */
const satAmount = (
  parts: DisplayAmountParts,
  typedValue: string | null,
  lang: Lang,
) => ({
  value:
    typedValue === null
      ? `${parts.approxPrefix}${parts.amountText}`
      : `${Number(typedValue) > 0 ? parts.approxPrefix : ""}${
          lang === "en" ? typedValue : typedValue.replace(".", ",")
        }`,
  unit: parts.unitLabel,
});

/** A sat amount in the user's display unit, which a tap switches; text is an amount without a sat value and shows as is. */
export function DisplayAmount({
  amount,
  cycles = typeof amount === "number",
  typedValue = null,
  caption,
  size = "md",
  accessibilityLabel,
  testID,
}: {
  readonly amount: number | string;
  /** Whether a tap switches the display unit; defaults to sat amounts only. */
  readonly cycles?: boolean | undefined;
  readonly typedValue?: string | null | undefined;
  readonly caption?: string | undefined;
  readonly size?: AmountProps["size"];
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
}) {
  const { lang } = useTranslation();
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  return (
    <UnitCyclePressable
      cycles={cycles}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
    >
      <Amount
        {...(typeof amount === "string"
          ? { value: amount }
          : satAmount(formatDisplayedAmountParts(amount), typedValue, lang))}
        caption={caption}
        size={size}
      />
    </UnitCyclePressable>
  );
}
