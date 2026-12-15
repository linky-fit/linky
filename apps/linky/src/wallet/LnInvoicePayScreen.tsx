import type { MintUrl } from "@linky-fit/linkshu";
import { PaymentBalance } from "./PaymentMint";
import { getLightningInvoicePreview } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { lnInvoicePayTargetAtom } from "@linky-fit/linky-core/state/wallet/contactPay";
import { formatMiddleDots } from "@linky-fit/linky-core/utils/formatting";
import { LoadingState, Stack, Text } from "@linky-fit/ui";
import { Redirect } from "expo-router";
import { useMemo, useState } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { routePath, upOf } from "../navigation/routes";
import { LightningFeeHint } from "./LightningFeeHint";
import { PaymentAmountPanel } from "./PaymentAmountPanel";
import { useLoadedBalance } from "./useBalance";
import { useHeldWhile } from "./useHeldWhile";
import { useSingleFlight } from "./useSingleFlight";
import { useWalletCommands } from "./useWalletCommands";

const ROUTE = { kind: "lnInvoicePay" } as const;

interface InvoicePayment {
  readonly sourceMint: MintUrl | undefined;
  readonly invoice: string;
  readonly amountSat: number;
}

/** The amount for a Lightning invoice that names none; Send pays it at once. */
export function LnInvoicePayScreen() {
  const commands = useWalletCommands();
  // The payment outlives the amount a link starts over, which waits until it settled.
  const payment = useSingleFlight(
    async ({ invoice, amountSat, sourceMint }: InvoicePayment) => {
      await commands?.().payLightningInvoiceWithCashu(
        invoice,
        amountSat,
        sourceMint,
      );
    },
  );
  const invoice = useHeldWhile(
    useAtomValue(lnInvoicePayTargetAtom),
    payment.busy,
  );
  if (invoice === null)
    return <Redirect href={routePath(upOf(ROUTE) ?? { kind: "wallet" })} />;
  return (
    <AppScreen route={ROUTE}>
      <InvoiceAmount
        key={invoice}
        invoice={invoice}
        canPay={commands !== null}
        paying={payment.busy}
        pay={payment.run}
      />
    </AppScreen>
  );
}

function InvoiceAmount({
  invoice,
  canPay,
  paying,
  pay,
}: {
  readonly invoice: string;
  readonly canPay: boolean;
  readonly paying: boolean;
  readonly pay: (payment: InvoicePayment) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [sourceMint, setSourceMint] = useState<MintUrl | undefined>();
  const balance = useLoadedBalance(sourceMint);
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
        amountSat > 0 ? (
          <LightningFeeHint sourceMint={sourceMint} amountSat={amountSat} />
        ) : null
      }
      busy={balance.cashuIsBusy || paying}
      header={
        <Stack gap="$xxs">
          {description ? (
            <Text variant="title" numberOfLines={2}>
              {description}
            </Text>
          ) : null}
          <Text color="$colorMuted">{formatMiddleDots(invoice, 36)}</Text>
          <PaymentBalance
            sourceMint={sourceMint}
            onSelect={setSourceMint}
            amount={balance.cashuBalance}
            onMax={setAmount}
            disabled={balance.cashuIsBusy || paying}
          />
        </Stack>
      }
      onAmountChange={setAmount}
      onSubmit={async () => {
        if (!invalid) await pay({ invoice, amountSat, sourceMint });
      }}
      submitDisabled={invalid || !canPay}
      submitBlockedReason={
        amountSat > balance.cashuBalanceAfterMelt
          ? t("payInsufficient")
          : undefined
      }
    />
  );
}
