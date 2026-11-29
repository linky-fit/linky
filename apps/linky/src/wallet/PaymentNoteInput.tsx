import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { TextField } from "@linky-fit/ui";

/** Fits a bolt11 description and the LUD-12 comment most providers allow. */
const PAYMENT_NOTE_MAX_LENGTH = 140;

/** The optional note a payment or a top-up carries, typed under the amount. */
export function PaymentNoteInput({
  disabled,
  maxLength,
  onChange,
  value,
}: {
  readonly disabled?: boolean | undefined;
  readonly maxLength?: number | undefined;
  readonly onChange: (value: string) => void;
  readonly value: string;
}) {
  const { t } = useTranslation();
  return (
    <TextField
      testID="payment-note"
      label={t("paymentNoteLabel")}
      hideLabel
      placeholder={t("paymentNotePlaceholder")}
      value={value}
      onChangeText={onChange}
      maxLength={Math.min(
        maxLength ?? PAYMENT_NOTE_MAX_LENGTH,
        PAYMENT_NOTE_MAX_LENGTH,
      )}
      textAlign="center"
      borderRadius="$pill"
      autoComplete="off"
      autoCapitalize="sentences"
      enterKeyHint="done"
      disabled={disabled}
    />
  );
}
