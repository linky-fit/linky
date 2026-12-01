import type {
  ProofState,
  ProofStateSnapshot,
  StoredProof,
} from "@linky-fit/linkshu";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { getMintDisplay } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useTokenProofStates } from "@linky-fit/linky-core/react/wallet/useTokenProofStates";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { useInspectCashuProofStates } from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { seedMnemonicAtom } from "@linky-fit/linky-core/state/session/identity";
import {
  Button,
  EmptyState,
  ListRow,
  LoadingState,
  Row,
  Stack,
  Text,
  VirtualList,
} from "@linky-fit/ui";
import { useEffect, useMemo, useRef } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import { useLoadedBalance } from "../useBalance";
import { useMintMoveOffer } from "../useMintMoveOffer";
import { useWalletCommands } from "../useWalletCommands";
import { useWalletTokens } from "./useWalletTokens";

const ROUTE = { kind: "cashuProofs" } as const;

const MINT_STATE_KEY: Record<ProofStateSnapshot["state"], I18nKey> = {
  unspent: "cashuMintStateUnspent",
  pending: "cashuMintStatePending",
  spent: "cashuMintStateSpent",
  unknown: "cashuMintStateUnknown",
};

type Section = "available" | "held" | "handedOut";

type Item =
  | { readonly kind: "section"; readonly section: Section }
  | { readonly kind: "proof"; readonly proof: StoredProof }
  | { readonly kind: "empty"; readonly section: Section };

const keyOf = (item: Item) =>
  item.kind === "proof" ? item.proof.id : `${item.kind}-${item.section}`;

const sum = (proofs: ReadonlyArray<StoredProof>) =>
  proofs.reduce((total, proof) => total + proof.amount, 0);

/** Every proof the wallet holds, by state, with the mint's answer about each and the checks and recoveries over them. */
export function CashuProofsScreen() {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { loaded, proofs } = useWalletInventory();
  const balance = useLoadedBalance();
  const cashuIsBusy = balance?.cashuIsBusy ?? true;
  const inspect = useInspectCashuProofStates();
  const tokens = useWalletTokens();
  const commands = useWalletCommands();
  const offerMove = useMintMoveOffer();
  const canRestore = useAtomValue(seedMnemonicAtom) !== null;
  const restoring = tokens.tokensRestoreIsBusy;
  const {
    reports,
    loading: checking,
    refresh,
  } = useTokenProofStates(proofs, inspect);
  const mintStateById = useMemo(
    () => new Map(reports.map((report) => [report.proofId, report.state])),
    [reports],
  );

  const bySection = useMemo(() => {
    const byState = (state: ProofState) =>
      proofs
        .filter((proof) => proof.state === state)
        .sort((a, b) => b.amount - a.amount);
    return {
      available: byState("available"),
      held: byState("held"),
      handedOut: [...byState("handedOut"), ...byState("externalized")],
    } satisfies Record<Section, ReadonlyArray<StoredProof>>;
  }, [proofs]);
  const items = useMemo(() => {
    const list: Item[] = [];
    for (const section of ["available", "held", "handedOut"] as const) {
      const sectionProofs = bySection[section];
      if (section !== "available" && sectionProofs.length === 0) continue;
      list.push({ kind: "section", section });
      if (sectionProofs.length === 0) list.push({ kind: "empty", section });
      for (const proof of sectionProofs) list.push({ kind: "proof", proof });
    }
    return list;
  }, [bySection]);

  // Handed-out proofs stay on record after their transfer closes until the mint reports them spent.
  const hasHandedOut = bySection.handedOut.length > 0;
  const { checkIssuedCashuTokensAndDeleteClaimed } = tokens;
  const autoChecked = useRef(false);
  useEffect(() => {
    if (!hasHandedOut || autoChecked.current) return;
    autoChecked.current = true;
    void checkIssuedCashuTokensAndDeleteClaimed().then(refresh);
  }, [checkIssuedCashuTokensAndDeleteClaimed, hasHandedOut, refresh]);

  const sectionLabel: Record<Section, string> = {
    available: t("cashuProofStateAvailable"),
    held: t("cashuProofStateHeld"),
    handedOut: t("cashuProofStateHandedOut"),
  };
  const note = (text: string) => <Text color="$colorMuted">{text}</Text>;

  const sectionHeader = (section: Section) => (
    <Stack gap="$md" paddingTop={section === "available" ? "$none" : "$xxl"}>
      <Row justifyContent="space-between" flexWrap="wrap">
        <Text testID="proof-section-title">
          {sectionLabel[section]} ·{" "}
          {formatDisplayedAmountText(sum(bySection[section]))}
        </Text>
        {section === "available" ? (
          <Row gap="$sm">
            <Button
              variant="secondary"
              size="sm"
              onPress={refresh}
              disabled={checking || cashuIsBusy || inspect === null}
            >
              {t("cashuRefreshProofs")}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              testID="proofs-check-all"
              onPress={() =>
                void tokens.checkAllCashuTokensAndDeleteInvalid().then(refresh)
              }
              disabled={
                cashuIsBusy ||
                tokens.cashuBulkCheckIsBusy ||
                checking ||
                proofs.length === 0
              }
            >
              {t("cashuCheckAllTokens")}
            </Button>
          </Row>
        ) : null}
      </Row>
      {section === "held"
        ? note(
            bySection.held.some((proof) => proof.operationId === null)
              ? t("cashuHeldUnknownHint")
              : t("cashuHeldProofsHint"),
          )
        : null}
    </Stack>
  );

  const renderItem = (item: Item) => {
    switch (item.kind) {
      case "section":
        return sectionHeader(item.section);
      case "empty":
        return <EmptyState title={t("cashuNoProofs")} />;
      case "proof": {
        const mintState = checking
          ? null
          : (mintStateById.get(item.proof.id) ?? "unknown");
        return (
          <ListRow
            testID="proof-row"
            title={formatDisplayedAmountText(item.proof.amount)}
            description={getMintDisplay(item.proof.mint)}
            value={mintState === null ? "…" : t(MINT_STATE_KEY[mintState])}
          />
        );
      }
    }
  };

  const header = checking ? (
    <LoadingState label={t("cashuCheckingProofs")} />
  ) : (
    <Stack paddingBottom="$lg">{note(t("cashuInventoryHint"))}</Stack>
  );

  const footer = (
    <Stack gap="$md" paddingTop="$xxl">
      {balance?.cashuMeltToMainMintButtonLabel ? (
        <Button
          variant="secondary"
          testID="proofs-move-to-default"
          onPress={() => offerMove()}
          disabled={cashuIsBusy || tokens.cashuBulkCheckIsBusy}
        >
          {balance.cashuMeltToMainMintButtonLabel}
        </Button>
      ) : null}
      <Button
        variant="secondary"
        testID="proofs-restore"
        loading={restoring}
        onPress={() => void commands?.().restoreMissingTokens()}
        disabled={commands === null || !canRestore || cashuIsBusy}
      >
        {t("restoreTokens")}
      </Button>
      {hasHandedOut ? (
        <>
          {note(t("cashuReclaimHint"))}
          <Button
            variant="secondary"
            testID="proofs-reclaim"
            onPress={() =>
              void commands?.().reclaimHandedOutTokens().then(refresh)
            }
            disabled={
              commands === null ||
              cashuIsBusy ||
              tokens.cashuBulkCheckIsBusy ||
              restoring
            }
          >
            {t("cashuReclaimHandedOut")}
          </Button>
        </>
      ) : null}
      {note(t("cashuRestoreAndReclaimHint"))}
      <Button
        variant="secondary"
        testID="proofs-restore-all"
        onPress={() =>
          void commands?.().restoreAndReclaimAllTokens().then(refresh)
        }
        disabled={
          commands === null ||
          !canRestore ||
          cashuIsBusy ||
          tokens.cashuBulkCheckIsBusy ||
          restoring
        }
      >
        {t("cashuRestoreAndReclaimAll")}
      </Button>
    </Stack>
  );

  return (
    <AppScreen route={ROUTE} fill>
      {loaded ? (
        <VirtualList
          testID="cashu-proofs"
          data={items}
          keyOf={keyOf}
          renderItem={renderItem}
          header={header}
          footer={footer}
        />
      ) : (
        <LoadingState label={t("loading")} />
      )}
    </AppScreen>
  );
}
