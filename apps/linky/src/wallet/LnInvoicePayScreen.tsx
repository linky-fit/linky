import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { lnInvoicePayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { formatMiddleDots } from "@linky-fit/linky-core/utils/formatting";
import { Button, LoadingState, Stack, Text } from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useMemo, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { routePath, upOf } from "../navigation/routes";
import { LightningFeeHint } from "./LightningFeeHint";
import { PaymentAmountPanel } from "./PaymentAmountPanel";
import { useLoadedBalance } from "./useBalance";
import { useWalletCommands } from "./useWalletCommands";

const ROUTE = { kind: "lnInvoicePay" } as const;

/** The amount for a Lightning invoice that names none; Send pays it at once. */
export function LnInvoicePayScreen() {
  const invoice = useAtomValue(lnInvoicePayTargetAtom);
  if (invoice === null)
    return <Redirect href={routePath(upOf(ROUTE) ?? { kind: "wallet" })} />;
  return (
    <AppScreen route={ROUTE}>
      <InvoiceAmount key={invoice} invoice={invoice} />
    </AppScreen>
  );
}

function InvoiceAmount({ invoice }: { readonly invoice: string }) {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const commands = useWalletCommands();
  const balance = useLoadedBalance();
  const [amount, setAmount] = useState("");
  const description = useMemo(
    () => getLightningInvoicePreview(invoice)?.description ?? null,
    [invoice],
  );
  if (balance === null) return <LoadingState label={t("loading")} />;
  const amountSat = Number.parseInt(amount.trim(), 10);
  const invalid =
    !balance.canPayWithCashu ||
    !Number.isFinite(amountSat) ||
    amountSat <= 0 ||
    amountSat > balance.cashuBalanceAfterMelt;
  return (
    <PaymentAmountPanel
      amount={amount}
      amountHint={
        amountSat > 0 ? <LightningFeeHint amountSat={amountSat} /> : null
      }
      busy={balance.cashuIsBusy}
      header={
        <Stack gap="$xxs">
          {description ? (
            <Text variant="title" numberOfLines={2}>
              {description}
            </Text>
          ) : null}
          <Text color="$colorMuted">{formatMiddleDots(invoice, 36)}</Text>
          <Button
            variant="ghost"
            size="sm"
            alignSelf="flex-start"
            disabled={balance.cashuBalance <= 0}
            onPress={() => setAmount(String(balance.cashuBalance))}
          >
            {`${t("availablePrefix")} ${formatDisplayedAmountText(balance.cashuBalance)}`}
          </Button>
        </Stack>
      }
      onAmountChange={setAmount}
      onSubmit={async () => {
        if (invalid || commands === null) return;
        await commands().payLightningInvoiceWithCashu(invoice, amountSat);
      }}
      submitDisabled={invalid || commands === null}
      submitBlockedReason={
        amountSat > balance.cashuBalanceAfterMelt
          ? t("payInsufficient")
          : undefined
      }
    />
  );
}
