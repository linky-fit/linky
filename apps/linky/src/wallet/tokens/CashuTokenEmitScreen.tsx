import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { Button, LoadingState, Notice, Stack } from "@linky-fit/ui";
import { useState } from "react";
import { readClipboardText } from "../../contacts/clipboard";
import { AppScreen } from "../../navigation/AppScreen";
import { AmountKeypad } from "../AmountKeypad";
import { PaymentNoteInput } from "../PaymentNoteInput";
import { useLoadedBalance } from "../useBalance";
import { useSingleFlight } from "../useSingleFlight";
import { useMintMoveOffer } from "../useMintMoveOffer";
import { useWalletTokens } from "./useWalletTokens";

const ROUTE = { kind: "cashuTokenEmit" } as const;

/** Issues a token of the typed amount from one mint, with an optional note, and opens it. */
export function CashuTokenEmitScreen() {
  const { t } = useTranslation();
  const balance = useLoadedBalance();
  return (
    <AppScreen route={ROUTE}>
      {balance === null ? (
        <LoadingState label={t("loading")} />
      ) : (
        <EmitForm
          cashuBalance={balance.cashuBalance}
          cashuBalanceAfterMelt={balance.cashuBalanceAfterMelt}
          cashuHasMultipleAcceptedMints={balance.cashuHasMultipleAcceptedMints}
          cashuIsBusy={balance.cashuIsBusy}
          moveLabel={balance.cashuMeltToMainMintButtonLabel}
        />
      )}
    </AppScreen>
  );
}

function EmitForm({
  cashuBalance,
  cashuBalanceAfterMelt,
  cashuHasMultipleAcceptedMints,
  cashuIsBusy,
  moveLabel,
}: {
  readonly cashuBalance: number;
  readonly cashuBalanceAfterMelt: number;
  readonly cashuHasMultipleAcceptedMints: boolean;
  readonly cashuIsBusy: boolean;
  readonly moveLabel: string | null;
}) {
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { cashuEmitAmount, emitCashuToken, setCashuEmitAmount } =
    useWalletTokens();
  const offerMove = useMintMoveOffer();
  const [warningDismissed, setWarningDismissed] = useState(false);
  const [note, setNote] = useState("");
  const amountInput = useAmountInputKeypad({
    amount: cashuEmitAmount,
    onAmountChange: setCashuEmitAmount,
    displayAmounts,
    readClipboardText,
  });
  const emit = useSingleFlight(() =>
    emitCashuToken({ note: note.trim() || null }),
  );
  const amountSat = Number.parseInt(cashuEmitAmount.trim(), 10);
  const insufficient = amountSat > cashuBalance;
  const invalid =
    !Number.isFinite(amountSat) ||
    amountSat <= 0 ||
    insufficient ||
    cashuIsBusy;
  const moveOfferLabel =
    cashuHasMultipleAcceptedMints &&
    insufficient &&
    amountSat <= cashuBalanceAfterMelt &&
    !warningDismissed
      ? moveLabel
      : null;

  return (
    <Stack gap="$lg" flexGrow={1}>
      {moveOfferLabel ? (
        <Notice
          tone="accent"
          icon="CircleAlert"
          title={t("cashuMultipleMintsWarningTitle")}
          description={t("cashuMultipleMintsWarningBody")}
          action={{ label: moveOfferLabel, onPress: () => offerMove() }}
          dismiss={{
            label: t("close"),
            onPress: () => setWarningDismissed(true),
          }}
        />
      ) : null}
      <Button
        variant="ghost"
        size="sm"
        alignSelf="flex-start"
        disabled={cashuBalance <= 0 || cashuIsBusy}
        onPress={() => setCashuEmitAmount(String(cashuBalance))}
      >
        {`${t("availablePrefix")} ${displayAmounts.formatDisplayedAmountText(cashuBalance)}`}
      </Button>
      <AmountKeypad
        amount={cashuEmitAmount}
        input={amountInput}
        disabled={cashuIsBusy || emit.busy}
        below={
          <PaymentNoteInput
            disabled={cashuIsBusy || emit.busy}
            onChange={setNote}
            value={note}
          />
        }
      />
      {insufficient && !moveOfferLabel ? (
        <Notice tone="accent" icon="CircleAlert" title={t("payInsufficient")} />
      ) : null}
      <Button
        testID="token-emit-submit"
        loading={emit.busy}
        onPress={() => void emit.run()}
        disabled={invalid || emit.busy}
        tooltip={insufficient ? t("payInsufficient") : undefined}
      >
        {t("cashuEmit")}
      </Button>
    </Stack>
  );
}
