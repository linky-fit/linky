import { Amount } from "@linky-fit/ui";
import type { AmountProps } from "@linky-fit/ui";
import { useDisplayAmounts, useTranslation } from "../app/hooks/shell";
import type { Lang } from "@linky-fit/linky-core/i18n/index";
import type { DisplayAmountParts } from "@linky-fit/linky-core/utils/displayAmounts";
import { UnitCyclePressable } from "./UnitCyclePressable";

interface DisplayAmountProps {
  /** Sat, shown in the display unit; text is an amount without a sat value and shows as is. */
  amount: number | string;
  /** Whether a tap switches the display unit; defaults to sat amounts only. */
  cycles?: boolean | undefined;
  /** The keypad input in the display unit, shown as typed, e.g. with a trailing decimal point. */
  typedValue?: string | null | undefined;
  /** Replaces the conversion of `amount`, e.g. a payment fixed in fiat shown exactly in its own currency. */
  parts?: DisplayAmountParts | undefined;
  caption?: string | undefined;
  size?: AmountProps["size"];
  accessibilityLabel?: string | undefined;
  testID?: string | undefined;
}

/** Value and unit of a sat amount; keypad input shows as typed, e.g. "12.". */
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

/** A hero amount in the user's display unit. */
export function DisplayAmount({
  amount,
  cycles = typeof amount === "number",
  typedValue = null,
  parts,
  caption,
  size = "md",
  accessibilityLabel,
  testID,
}: DisplayAmountProps) {
  const { lang } = useTranslation();
  const { formatDisplayedAmountParts } = useDisplayAmounts();
  return (
    <UnitCyclePressable
      cycles={cycles}
      testID={testID}
      aria-label={accessibilityLabel}
    >
      <Amount
        {...(typeof amount === "string"
          ? { value: amount }
          : satAmount(
              parts ?? formatDisplayedAmountParts(amount),
              typedValue,
              lang,
            ))}
        caption={caption}
        size={size}
      />
    </UnitCyclePressable>
  );
}
