import { CashuOperationId } from "@linky-fit/linksync";
import type { StoredProof, TokenTransfer } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  pendingTokenTransfers,
  tokenChatMessages,
} from "@linky-fit/linky-core/lib/pendingTokenTransfers";
import { getMintDisplay } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  usePendingSendsSpentProofs,
  useWalletInventory,
} from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { seedMnemonicAtom } from "@linky-fit/linky-core/state/session/identity";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import {
  Button,
  DataTable,
  EmptyState,
  FloatingActionButton,
  floatingActionButtonClearance,
  ListRow,
  LoadingState,
  Pill,
  Progress,
  Row,
  Stack,
  Text,
  VirtualList,
} from "@linky-fit/ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { AppScreen } from "../../navigation/AppScreen";
import { useNavigate } from "../../navigation/navigate";
import { DisplayAmount } from "../DisplayAmount";
import { useWalletCommands } from "../useWalletCommands";
import { TokenHandoff } from "./TokenHandoff";
import { useWalletTokens } from "./useWalletTokens";

const ROUTE = { kind: "cashuTokens" } as const;

const keyOf = (transfer: TokenTransfer) => transfer.id;

/** The tokens out there: balances per mint, the transfers waiting for delivery or claim, and checking them. */
export function CashuTokensScreen() {
  const { t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { push } = useNavigate();
  const contacts = useContacts();
  const messages = useAtomValue(localMessagesAtom);
  const { loaded, proofs, transfers: allTransfers } = useWalletInventory();
  const spentOfListedSends = usePendingSendsSpentProofs();
  const cashuIsBusy = useAtomValue(walletOpRunningAtom);
  const commands = useWalletCommands();
  const tokens = useWalletTokens();
  const canRestore = useAtomValue(seedMnemonicAtom) !== null;
  const restoring = tokens.tokensRestoreIsBusy;
  const progress = tokens.tokensRestoreProgress;
  const cashuProofs = useMemo(
    () => [...proofs, ...spentOfListedSends],
    [proofs, spentOfListedSends],
  );

  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const transfers = useMemo(
    () => pendingTokenTransfers(allTransfers, cashuProofs),
    [allTransfers, cashuProofs],
  );
  const chatsForToken = useMemo(() => tokenChatMessages(messages), [messages]);
  const hasHandedOut = cashuProofs.some(
    (proof) => proof.state === "handedOut" || proof.state === "externalized",
  );
  const balancesByMint = useMemo(() => {
    const balances = new Map<
      StoredProof["mint"],
      { available: number; pending: number }
    >();
    for (const proof of cashuProofs) {
      if (
        proof.state !== "available" &&
        proof.state !== "handedOut" &&
        proof.state !== "externalized"
      )
        continue;
      const balance = balances.get(proof.mint) ?? { available: 0, pending: 0 };
      if (proof.state === "available") balance.available += proof.amount;
      else balance.pending += proof.amount;
      balances.set(proof.mint, balance);
    }
    return [...balances].sort(([a], [b]) => a.localeCompare(b));
  }, [cashuProofs]);
  const availableBalance = balancesByMint.reduce(
    (total, [, balance]) => total + balance.available,
    0,
  );
  const pendingBalance = balancesByMint.reduce(
    (total, [, balance]) => total + balance.pending,
    0,
  );
  const { checkIssuedCashuTokensAndDeleteClaimed } = tokens;
  const autoChecked = useRef(false);
  useEffect(() => {
    if (!hasHandedOut || autoChecked.current) return;
    autoChecked.current = true;
    void checkIssuedCashuTokensAndDeleteClaimed();
  }, [checkIssuedCashuTokensAndDeleteClaimed, hasHandedOut]);

  const ageText = (createdAt: number) => {
    const minutes = Math.max(0, Math.floor((now - createdAt) / 60));
    const hours = Math.floor(minutes / 60);
    const days = Math.max(0, Math.floor((now - createdAt) / 86_400));
    if (minutes < 1) return t("cashuJustCreated");
    if (hours < 1)
      return t("cashuPendingMinutes").replace("{minutes}", String(minutes));
    if (days < 1)
      return t("cashuPendingHours").replace("{hours}", String(hours));
    if (days === 1) return t("cashuPendingOneDay");
    return t("cashuPendingDays").replace("{days}", String(days));
  };

  const restoreStatusText =
    progress?.phase === "refreshing"
      ? t("cashuRestoreRefreshing")
      : progress?.phase === "scanning"
        ? t("cashuRestoreScanProgress")
            .replace("{completed}", String(progress.completedKeysets))
            .replace("{total}", String(progress.totalKeysets))
            .replace("{mints}", String(progress.totalMints))
        : t("cashuRestorePreparing");
  const scanProgress =
    progress?.phase === "scanning" && progress.totalKeysets > 0
      ? progress
      : null;

  const balanceColumn = (label: string, amount: number) => (
    <Stack flex={1} gap="$xs" alignItems="center">
      <Text variant="label" color="$colorMuted" textAlign="center">
        {label}
      </Text>
      <DisplayAmount amount={amount} testID="cashu-token-balance" />
    </Stack>
  );
  const strong = (text: string) => (
    <Text variant="caption" bold>
      {text}
    </Text>
  );

  const header = (
    <Stack gap="$lg" paddingBottom="$md">
      {balancesByMint.length <= 1 ? (
        <Row gap="$lg" alignItems="flex-start">
          {balanceColumn(t("cashuBalance"), availableBalance)}
          {balanceColumn(t("cashuPendingBalance"), pendingBalance)}
        </Row>
      ) : (
        <DataTable
          fill
          accessibilityLabel={t("mintBalance")}
          columns={[
            { key: "mint", label: t("cashuProofsColumnMint") },
            { key: "available", label: t("cashuBalance") },
            { key: "pending", label: t("cashuPendingBalance") },
          ]}
          rows={[
            ...balancesByMint.map(([mint, balance]) => ({
              key: mint,
              cells: [
                getMintDisplay(mint),
                formatDisplayedAmountText(balance.available),
                formatDisplayedAmountText(balance.pending),
              ],
            })),
            {
              key: "total",
              cells: [
                strong(t("cashuTotalBalance")),
                strong(formatDisplayedAmountText(availableBalance)),
                strong(formatDisplayedAmountText(pendingBalance)),
              ],
            },
          ]}
        />
      )}
      <Row gap="$sm">
        <Button
          flex={1}
          variant="secondary"
          testID="tokens-proofs"
          onPress={() => push({ kind: "cashuProofs" })}
        >
          {t("cashuInspectProofs")}
        </Button>
        <Button
          flex={1}
          testID="tokens-emit"
          disabled={cashuIsBusy}
          onPress={() => push({ kind: "cashuTokenEmit" })}
        >
          {t("cashuEmit")}
        </Button>
      </Row>
      <Row justifyContent="space-between">
        <Text flexShrink={1}>
          {t("cashuPendingTransfers")} · {transfers.length}
        </Text>
        <Button
          variant="secondary"
          size="sm"
          testID="tokens-check-issued"
          onPress={() => void checkIssuedCashuTokensAndDeleteClaimed()}
          disabled={!hasHandedOut || cashuIsBusy || tokens.cashuBulkCheckIsBusy}
        >
          {t("cashuCheckIssuedTokens")}
        </Button>
      </Row>
    </Stack>
  );

  const footer = (
    <Stack gap="$lg" paddingTop="$lg">
      <Button
        variant="secondary"
        testID="tokens-restore"
        loading={restoring}
        onPress={() => void commands?.().restoreMissingTokens()}
        disabled={
          commands === null ||
          !canRestore ||
          cashuIsBusy ||
          tokens.cashuBulkCheckIsBusy
        }
      >
        {t("restoreTokens")}
      </Button>
      {!restoring ? null : scanProgress ? (
        <Stack gap="$sm">
          <Progress
            value={scanProgress.completedKeysets}
            max={scanProgress.totalKeysets}
            accessibilityLabel={t("restoring")}
          />
          <Text color="$colorMuted" role="status">
            {restoreStatusText}
          </Text>
        </Stack>
      ) : (
        <LoadingState label={restoreStatusText} />
      )}
      <Text color="$colorMuted">{t("cashuMissingRestoreHint")}</Text>
    </Stack>
  );

  const renderTransfer = (transfer: TokenTransfer) => {
    const chats = chatsForToken(transfer.tokenText).filter(
      (message) => message.direction === "out",
    );
    const partiallyClaimed = cashuProofs.some(
      (proof) => proof.operationId === transfer.id && proof.state === "spent",
    );
    const state = t(
      partiallyClaimed
        ? "cashuPartiallyClaimed"
        : transfer.status === "pending"
          ? "cashuAwaitingDelivery"
          : "cashuAwaitingClaim",
    );
    return (
      <Stack testID="cashu-transfer-row" gap="$xs" paddingBottom="$md">
        <ListRow
          title={
            <Text variant="label" bold>
              {formatDisplayedAmountText(transfer.amount)}
            </Text>
          }
          description={[
            getMintDisplay(transfer.mint),
            ageText(transfer.createdAt),
          ]
            .filter(Boolean)
            .join(" · ")}
          trailing={<Pill size="sm" label={state} tone="warning" />}
          accessibilityLabel={`${t("cashuToken")}: ${formatDisplayedAmountText(transfer.amount)}`}
          onPress={() => {
            const id = CashuOperationId.fromUnknown(transfer.id);
            if (id.ok) push({ kind: "cashuToken", id: id.value });
          }}
        />
        <TokenHandoff transfer={transfer} chats={chats} contacts={contacts} />
      </Stack>
    );
  };

  return (
    <AppScreen route={ROUTE} fill>
      <Stack flex={1}>
        {loaded ? (
          <VirtualList
            testID="cashu-transfers"
            data={transfers}
            keyOf={keyOf}
            renderItem={renderTransfer}
            header={header}
            empty={<EmptyState title={t("cashuTransfersEmpty")} />}
            footer={footer}
            bottomInset={floatingActionButtonClearance}
          />
        ) : (
          <LoadingState label={t("loading")} />
        )}
        <FloatingActionButton
          icon="Plus"
          label={t("cashuAddToken")}
          testID="tokens-add"
          onPress={() => push({ kind: "cashuTokenNew" })}
        />
      </Stack>
    </AppScreen>
  );
}
