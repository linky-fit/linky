import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ComponentProps } from "react";
import { PayButton } from "../wallet/PayButton";

export function RepayButton({
  amountSat,
  ...props
}: Pick<ComponentProps<typeof PayButton>, "disabled" | "testID" | "onPay"> & {
  readonly amountSat: number | null;
}) {
  const { t, lang } = useTranslation();
  const { displayCurrency } = useDisplayAmounts();
  const amount =
    displayCurrency === "hidden" ? "*****" : amountSat?.toLocaleString(lang);
  return (
    <PayButton {...props} icon="Send" disabled={props.disabled || !amountSat}>
      {t("bankPaymentOfferSettle").replace("{amount}", amount ?? "—")}
    </PayButton>
  );
}
