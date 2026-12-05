import type { ProofStateSnapshot, StoredProof } from "@linky-fit/linkshu";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useTokenProofStates } from "@linky-fit/linky-core/react/wallet/useTokenProofStates";
import type { InspectCashuProofStates } from "@linky-fit/linky-core/state/linkshu/commands";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  Card,
  ListRow,
  LoadingState,
  Section,
  Text,
} from "@linky-fit/ui";

/** Amounts of `proofs` per mint answer; an unanswered proof is `unknown`. */
const sumProofsByMintState = (
  proofs: ReadonlyArray<StoredProof>,
  reports: ReadonlyArray<ProofStateSnapshot>,
) => {
  const byId = new Map(reports.map((report) => [report.proofId, report]));
  const sums = { unspent: 0, pending: 0, spent: 0, unknown: 0 };
  for (const proof of proofs) {
    const state =
      proof.state === "spent"
        ? "spent"
        : (byId.get(proof.id)?.state ?? "unknown");
    sums[state] += proof.amount;
  }
  return sums;
};

/** The mint's answer about a transfer's proofs; read-only, refreshable. */
export function TokenProofStatus({
  proofs,
  inspect,
  busy,
}: {
  /** The proofs a transfer handed out, as the inventory holds them. */
  readonly proofs: ReadonlyArray<StoredProof>;
  readonly inspect: InspectCashuProofStates | null;
  readonly busy: boolean;
}) {
  const { t, lang } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { reports, loading, refresh, checkedAt } = useTokenProofStates(
    proofs,
    inspect,
  );
  const sums = sumProofsByMintState(proofs, reports);
  const amountRow = (label: string, amount: number) => (
    <ListRow title={label} value={formatDisplayedAmountText(amount)} />
  );
  return (
    <Card aria-label={t("cashuProofStatus")} testID="token-proof-status">
      <Section title={t("cashuProofStatus")}>
        {loading ? (
          <LoadingState label={t("cashuCheckingProofs")} />
        ) : (
          <>
            {amountRow(t("cashuUnspentProofs"), sums.unspent)}
            {amountRow(t("cashuPendingAtMint"), sums.pending)}
            {sums.spent > 0
              ? amountRow(t("cashuSpentProofs"), sums.spent)
              : null}
            {sums.unknown > 0
              ? amountRow(t("cashuUnknownProofs"), sums.unknown)
              : null}
            {sums.pending > 0 ? (
              <Text variant="caption" color="$colorMuted">
                {t("cashuPendingQuoteExpiryHint")}
              </Text>
            ) : null}
            {sums.unknown > 0 ? (
              <Text variant="caption" color="$colorMuted">
                {t("cashuUnknownProofsHint")}
              </Text>
            ) : null}
            {checkedAt !== null ? (
              <Text variant="caption" color="$colorMuted">
                {`${t("cashuProofLastChecked")}: ${formatTimeAgo(checkedAt, lang)}`}
              </Text>
            ) : null}
          </>
        )}
      </Section>
      <Button
        variant="secondary"
        size="sm"
        alignSelf="flex-start"
        onPress={refresh}
        disabled={loading || busy || inspect === null}
      >
        {t("cashuRefreshProofs")}
      </Button>
    </Card>
  );
}
