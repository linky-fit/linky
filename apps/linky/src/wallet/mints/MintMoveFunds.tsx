import type { AutoswapEstimate } from "@linky-fit/linkshu";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import {
  useMoveMintFunds,
  type MintMove,
} from "@linky-fit/linky-core/react/wallet/useMoveMintFunds";
import {
  Button,
  EmptyState,
  ListRow,
  Notice,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState } from "react";
import { readClipboardText } from "../../contacts/clipboard";
import { AmountKeypad } from "../AmountKeypad";
import { useSingleFlight } from "../useSingleFlight";
import { MintRow } from "./MintParts";

const parseSat = (value: string): number | null => {
  const amount = Number.parseInt(value.trim(), 10);
  return Number.isSafeInteger(amount) && amount > 0 ? amount : null;
};

/** The move the user priced, with the source balance it was priced against. */
interface Estimated {
  readonly move: MintMove;
  readonly sourceBalance: number;
  readonly estimate: AutoswapEstimate;
}

/**
 * Moves funds from one mint to another: pick the target and amount, price
 * the move, then confirm exactly what was priced: the amount that arrives,
 * and at most what leaves. A move the balances or fresh fees no longer allow
 * moves nothing and is priced again.
 */
export function MintMoveFunds({
  available,
  busy,
  onMoved,
  sourceMint,
  targets,
}: {
  /** Sat available at the source mint. */
  readonly available: number;
  /** Another wallet operation runs. */
  readonly busy: boolean;
  readonly onMoved: () => void;
  readonly sourceMint: string;
  /** Candidate target mints, the preferred one first. */
  readonly targets: ReadonlyArray<string>;
}) {
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const { formatDisplayedAmountText } = displayAmounts;
  const { estimateMintMove, moveConfirmedMintFunds } = useMoveMintFunds({
    exactEstimates: true,
  });
  const [targetMint, setTargetMint] = useState(targets[0] ?? "");
  // Sat; null until edited means the whole balance.
  const [editedAmount, setEditedAmount] = useState<string | null>(null);
  const amount = editedAmount ?? String(available);
  const amountInput = useAmountInputKeypad({
    amount,
    onAmountChange: setEditedAmount,
    displayAmounts,
    readClipboardText,
  });
  const [estimated, setEstimated] = useState<Estimated | null>(null);

  const target = targets.includes(targetMint) ? targetMint : targets[0];
  const amountSat = parseSat(amount);
  const isSweep = amountSat === available;
  const move: MintMove | null =
    target === undefined || amountSat === null || amountSat > available
      ? null
      : isSweep
        ? { sourceMint, targetMint: target }
        : { sourceMint, targetMint: target, amountSat };
  const current =
    estimated !== null &&
    move !== null &&
    estimated.sourceBalance === available &&
    estimated.move.targetMint === move.targetMint &&
    estimated.move.amountSat === move.amountSat
      ? estimated
      : null;
  const priced = current?.estimate ?? null;
  const exceedsBalance = priced !== null && priced.totalFromSource > available;
  // Fees come in whole sats, so a sweep's best fit can leave some behind.
  const remainder =
    isSweep && priced !== null && !exceedsBalance
      ? available - priced.totalFromSource
      : 0;

  const estimate = useSingleFlight(async () => {
    if (move === null) return;
    const result = await estimateMintMove(move);
    setEstimated(
      result === null
        ? null
        : { move, sourceBalance: available, estimate: result },
    );
  });
  // Prices the form as last rendered, not as the confirm closure saw it.
  const estimateLatest = useLatest(estimate.run);
  const confirm = useSingleFlight(async () => {
    if (current === null) return;
    // A sweep moves the arrival its estimate priced, so what arrives is what was shown.
    const result = await moveConfirmedMintFunds({
      sourceMint: current.estimate.sourceMint,
      targetMint: current.move.targetMint,
      amountSat: current.estimate.amount,
      maxFromSource: current.estimate.totalFromSource,
      sourceBalance: current.sourceBalance,
      sweep: current.move.amountSat === undefined,
    });
    if (result._tag === "NotMoved") return;
    setEstimated(null);
    if (result._tag === "Moved") {
      setEditedAmount(null);
      onMoved();
    } else void estimateLatest.current();
  });

  if (targets.length === 0) return <EmptyState title={t("mintMoveNoTarget")} />;

  return (
    <Stack testID="mint-move-form" gap="$sm">
      <Section title={t("mintMoveTarget")}>
        <Stack role="group" aria-label={t("mintMoveTarget")} gap="$xs">
          {targets.map((mint) => (
            <MintRow
              key={mint}
              mint={mint}
              chevron={false}
              disabled={busy || confirm.busy}
              selected={mint === target}
              onPress={() => setTargetMint(mint)}
            />
          ))}
        </Stack>
      </Section>
      <Text variant="caption" color="$colorMuted" textAlign="center">
        {t("mintMoveMaximum").replace(
          "{amount}",
          formatDisplayedAmountText(available),
        )}
      </Text>
      <AmountKeypad
        amount={amount}
        input={amountInput}
        disabled={busy || confirm.busy}
      />
      {priced !== null ? (
        <>
          <Stack aria-label={t("mintMoveEstimate")} gap="$xs">
            <ListRow
              title={t("mintMoveArrives")}
              value={formatDisplayedAmountText(priced.amount)}
            />
            <ListRow
              title={t("mintMoveFeeLightning")}
              value={formatDisplayedAmountText(priced.lightningFeeReserve)}
            />
            <ListRow
              title={t("mintMoveFeeInput")}
              value={formatDisplayedAmountText(priced.inputFee)}
            />
            <ListRow
              title={t("mintMoveTotal")}
              value={formatDisplayedAmountText(priced.totalFromSource)}
            />
            {remainder > 0 ? (
              <ListRow
                title={t("mintMoveRemainder")}
                value={formatDisplayedAmountText(remainder)}
              />
            ) : null}
          </Stack>
          {exceedsBalance ? (
            <Notice tone="danger" title={t("mintMoveExceedsBalance")} />
          ) : (
            <Text color="$colorMuted">
              {isSweep && remainder === 0
                ? t("mintMoveSweepNote")
                : t("mintMoveEstimateNote")}
            </Text>
          )}
          <Button
            testID="mint-move-confirm"
            loading={confirm.busy}
            disabled={busy || confirm.busy || exceedsBalance}
            onPress={() => void confirm.run()}
          >
            {t("mintMoveConfirm")}
          </Button>
        </>
      ) : (
        <Button
          testID="mint-move-estimate"
          variant="secondary"
          loading={estimate.busy}
          disabled={busy || move === null}
          onPress={() => void estimate.run()}
        >
          {t("mintMoveEstimate")}
        </Button>
      )}
    </Stack>
  );
}
