import {
  CashuTokenHandoff,
  type CashuTokenHandoffProps,
} from "../components/CashuTokenHandoff";
import { tokenChatMessages } from "@linky-fit/linky-core/lib/pendingTokenTransfers";
import type { LocalNostrMessage } from "@linky-fit/linky-core/types/appTypes";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import {
  OperationId,
  type StoredProof,
  type TokenTransfer,
} from "@linky-fit/linkshu";
import {
  Button,
  ListRow,
  LoadingState,
  Notice,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import type { FC } from "react";
import { useArmedAction } from "../hooks/useArmedAction";
import React from "react";
import {
  useCopyText,
  useDisplayAmounts,
  usePaidOverlayCommands,
  useSetStatus,
  useTranslation,
} from "../app/hooks/shell";
import {
  useOperationProofs,
  useWalletInventory,
} from "../app/hooks/wallet/useWalletInventory";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import {
  useInspectCashuProofStates,
  useWalletTokens,
} from "../app/hooks/wallet/useWalletTokens";
import { CashuTokenQr } from "../components/CashuTokenQr";
import { formatStoredCashuError } from "@linky-fit/linky-core/lib/cashuStoredError";
import { canReturnTransfer } from "@linky-fit/linky-core/lib/cashuTransfers";

import { getMintDisplay } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { DisplayAmount } from "../components/DisplayAmount";
import { CashuTokenProofStatus } from "../components/CashuTokenProofStatus";
import type { InspectCashuProofStates } from "../app/hooks/composition/useLinkshuComposition";
import type { CashuOperationId } from "../evolu";
import { navigateTo } from "../hooks/useRouting";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { buildCashuShareUrl } from "@linky-fit/linky-core/utils/deepLinks";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import { canWriteNfc, useWriteCashuTokenToNfc } from "../app/hooks/shell/nfc";
import { useShareCashuToken } from "../app/hooks/shell/share";

interface CashuTokenPageProps {
  contacts: CashuTokenHandoffProps["contacts"];
  messages: readonly LocalNostrMessage[];
  reclaimCashuTransfer: (id: CashuOperationId) => Promise<void>;
  inspectCashuProofStates: InspectCashuProofStates | null;
  canSendToContact: boolean;
  canWriteToNfc: boolean;
  cashuIsBusy: boolean;
  /** The proofs linked to the transfer, spent ones included. */
  transferProofs: readonly StoredProof[];
  cashuTransfers: readonly TokenTransfer[];
  checkAndRefreshCashuToken: (
    id: CashuOperationId,
  ) => Promise<"ok" | "invalid" | "transient" | "skipped">;
  checkSingleIssuedCashuTokenIsClaimed: (
    id: CashuOperationId,
  ) => Promise<boolean>;
  copyText: (text: string) => Promise<void>;
  deleteCashuToken: (id: CashuOperationId) => Promise<void>;
  returnCashuTokenToWallet: (id: CashuOperationId) => Promise<void>;
  routeId: CashuOperationId;
  setStatus: (message: string) => void;
  shareTokenText: (id: CashuOperationId, text: string) => Promise<void>;
  showPaidOverlay: (title?: string) => void;
  startSendCashuTokenToContact: (id: CashuOperationId) => Promise<void>;
  writeToNfc: (id: CashuOperationId, tokenText: string) => Promise<void>;
}

/** What the status line says for a transfer that is not in an error. */
const statusKeyOf = (transfer: TokenTransfer): I18nKey | null => {
  if (transfer.kind === "send") {
    switch (transfer.status) {
      case "issued":
        return "cashuTransferIssued";
      case "pending":
        return "cashuPendingHint";
      case "externalized":
        return "cashuOnNfc";
      case "returned":
        return "cashuTransferReturned";
      case "done":
        return "cashuTransferClaimed";
      default:
        return null;
    }
  }
  switch (transfer.status) {
    case "pending":
      return "cashuReceivePending";
    case "done":
      return "cashuTransferReceived";
    default:
      return null;
  }
};

export const CashuTokenPage: FC<CashuTokenPageProps> = ({
  contacts,
  messages,
  reclaimCashuTransfer,
  inspectCashuProofStates,
  canSendToContact,
  canWriteToNfc,
  cashuIsBusy,
  transferProofs,
  cashuTransfers,
  checkAndRefreshCashuToken,
  checkSingleIssuedCashuTokenIsClaimed,
  copyText,
  deleteCashuToken,
  returnCashuTokenToWallet,
  routeId,
  setStatus,
  shareTokenText,
  showPaidOverlay,
  startSendCashuTokenToContact,
  writeToNfc,
}) => {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const deleteAction = useArmedAction(() => setStatus(t("deleteArmedHint")));

  const transfer = cashuTransfers.find(
    (candidate) => String(candidate.id) === routeId,
  );
  const tokenText = transfer?.tokenText ?? "";
  const chatsForToken = React.useMemo(
    () => tokenChatMessages(messages),
    [messages],
  );
  const chats = chatsForToken(tokenText).filter(
    (message) =>
      message.direction === (transfer?.kind === "send" ? "out" : "in"),
  );
  const tokenAmount = transfer?.amount ?? 0;
  const mintDisplay = getMintDisplay(transfer?.mint);
  const isSend = transfer?.kind === "send";
  const isIssued = isSend && transfer.status === "issued";
  const isOpenSend =
    transfer !== undefined && isSend && canReturnTransfer(transfer);
  const isFailedReceive =
    transfer?.kind === "receive" && transfer.status === "failed";
  const allProofsSpent =
    transferProofs.length > 0 &&
    transferProofs.reduce((amount, proof) => amount + proof.amount, 0) ===
      tokenAmount &&
    transferProofs.every((proof) => proof.state === "spent");
  const hasOutstandingProofs = transferProofs.some(
    (proof) => proof.state === "handedOut" || proof.state === "externalized",
  );
  const reclaimFromInventory =
    isSend &&
    transfer.status !== "returned" &&
    hasOutstandingProofs &&
    (chats.length > 0 || transfer.status === "done");
  const canReturnToWallet =
    transfer !== undefined &&
    !allProofsSpent &&
    (canReturnTransfer(transfer) || reclaimFromInventory);
  const statusKey =
    isSend && transfer?.status === "done" && hasOutstandingProofs
      ? "cashuAwaitingClaim"
      : transfer === undefined
        ? null
        : statusKeyOf(transfer);
  const shareUrl = buildCashuShareUrl(tokenText);
  const shareMessage = (() => {
    if (!shareUrl) return "";
    if (tokenAmount > 0) {
      return t("cashuShareMessageWithAmount")
        .replace("{amount}", formatDisplayedAmountText(tokenAmount))
        .replace("{url}", shareUrl);
    }
    return t("cashuShareMessage").replace("{url}", shareUrl);
  })();

  // Poll the source mint while the user is staring at the QR of an issued
  // token (issue #86): checkProofsStates is the passive NUT-07 query, so it
  // doesn't consume the proofs. Once all proofs flip to SPENT the transfer
  // closes as claimed and we navigate back to the tokens list.
  //
  // The helper's identity changes whenever the read model updates, so the
  // latest reference is stashed in a ref to keep the 10s interval from being
  // torn down + restarted on every churn.
  const checkSingleIssuedRef = useLatest(checkSingleIssuedCashuTokenIsClaimed);

  React.useEffect(() => {
    if (!isIssued) return;

    let cancelled = false;
    let inFlight = false;
    const tick = async () => {
      if (cancelled || inFlight) return;
      inFlight = true;
      try {
        const claimed = await checkSingleIssuedRef.current(routeId);
        if (claimed && !cancelled) {
          showPaidOverlay(t("cashuTokenClaimed"));
          navigateTo({ route: "cashuTokens" });
        }
      } finally {
        inFlight = false;
      }
    };
    void tick();
    const intervalId = window.setInterval(() => {
      void tick();
    }, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
    };
  }, [isIssued, routeId, showPaidOverlay, t, checkSingleIssuedRef]);

  // The transfer list hydrates asynchronously from Evolu and is briefly empty
  // on first mount, so a missing transfer only shows the recovery panel after
  // a delay, and a transfer that vanished after loading once bounces back.
  const transferMissing = transfer === undefined;
  const loadedRouteIdRef = React.useRef<CashuOperationId | null>(null);
  const [showMissingRecovery, setShowMissingRecovery] = React.useState(false);
  if (!transferMissing) loadedRouteIdRef.current = routeId;
  React.useEffect(() => {
    setShowMissingRecovery(false);
    if (!transferMissing || loadedRouteIdRef.current === routeId) return;

    const timeoutId = window.setTimeout(() => {
      setShowMissingRecovery(true);
    }, 750);
    return () => window.clearTimeout(timeoutId);
  }, [routeId, transferMissing]);

  React.useEffect(() => {
    if (!transferMissing) return;
    if (loadedRouteIdRef.current !== routeId) return;
    navigateTo({ route: "cashuTokens" });
  }, [routeId, transferMissing]);

  if (transfer === undefined) {
    if (!showMissingRecovery) return <LoadingState label={t("loading")} />;

    return <Notice tone="danger" title={t("cashuInvalid")} />;
  }

  const isClosed = transfer.status === "done" || transfer.status === "returned";
  const statusLine = (text: string) => (
    <Text variant="caption" color="$colorMuted" textAlign="center">
      {text}
    </Text>
  );
  const errorText = isFailedReceive
    ? (formatStoredCashuError(transfer.error) ?? t("cashuReceiveFailed"))
    : formatStoredCashuError(transfer.error);

  return (
    <Stack gap="$lg">
      <DisplayAmount
        amount={tokenAmount}
        accessibilityLabel={t("cashuToken")}
        caption={
          mintDisplay
            ? `${t("transactionDetailMint")}: ${mintDisplay}`
            : undefined
        }
      />

      <Stack gap="$sm">
        <CashuTokenHandoff
          transfer={transfer}
          chats={chats}
          contacts={contacts}
        />

        <Text color="$colorMuted">
          {`${t("cashuCreated")} ${formatTimeAgo(transfer.createdAt, lang)}`}
        </Text>

        {!isFailedReceive && statusKey !== null
          ? statusLine(t(statusKey))
          : null}
        {errorText ? <Notice tone="danger" title={errorText} /> : null}
      </Stack>

      {isSend && transferProofs.length > 0 ? (
        <CashuTokenProofStatus
          proofs={transferProofs}
          inspect={inspectCashuProofStates}
          busy={cashuIsBusy}
        />
      ) : null}

      <CashuTokenQr key={routeId} tokenText={tokenText} copyText={copyText} />

      <Stack gap="$sm">
        {isIssued && canSendToContact ? (
          <Button
            onPress={() => void startSendCashuTokenToContact(routeId)}
            disabled={!tokenText.trim()}
          >
            {t("cashuSendToContact")}
          </Button>
        ) : null}

        {isOpenSend && shareMessage ? (
          <Button
            variant={isIssued && canSendToContact ? "secondary" : "primary"}
            icon="Share2"
            onPress={() => void shareTokenText(routeId, shareMessage)}
          >
            {t("share")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            icon="Copy"
            onPress={() => void copyText(tokenText)}
            disabled={!tokenText.trim()}
          >
            {t("copy")}
          </Button>
        )}

        {isOpenSend && canWriteToNfc ? (
          <Button
            variant="secondary"
            icon="Radio"
            onPress={() => void writeToNfc(routeId, tokenText)}
            disabled={!tokenText.trim()}
          >
            {t("uploadToNfc")}
          </Button>
        ) : null}
      </Stack>

      {isOpenSend ||
      isFailedReceive ||
      canReturnToWallet ||
      (!isClosed && allProofsSpent) ? (
        <Section grouped>
          {isOpenSend || isFailedReceive ? (
            <ListRow
              icon="RefreshCcw"
              title={t("cashuCheckToken")}
              chevron={false}
              onPress={() => void checkAndRefreshCashuToken(routeId)}
              disabled={cashuIsBusy}
            />
          ) : null}

          {canReturnToWallet ? (
            <ListRow
              icon="Wallet"
              title={t("cashuReturnToWallet")}
              chevron={false}
              onPress={() =>
                void (reclaimFromInventory
                  ? reclaimCashuTransfer(routeId)
                  : returnCashuTokenToWallet(routeId))
              }
              disabled={cashuIsBusy}
            />
          ) : null}

          {!isClosed && allProofsSpent ? (
            <ListRow
              icon="Trash2"
              title={t("delete")}
              chevron={false}
              destructive={deleteAction.armed}
              onPress={() =>
                deleteAction.confirm(() => void deleteCashuToken(routeId))
              }
            />
          ) : null}
        </Section>
      ) : null}
    </Stack>
  );
};

export const CashuTokenRoute: FC<Pick<CashuTokenPageProps, "routeId">> = ({
  routeId,
}) => {
  const shareTokenText = useShareCashuToken();
  const writeToNfc = useWriteCashuTokenToNfc();
  const contacts = useContacts();
  const messages = useAtomValue(localMessagesAtom);
  const { transfers } = useWalletInventory();
  const transferProofs = useOperationProofs(OperationId.make(routeId));
  const tokens = useWalletTokens();
  const inspectCashuProofStates = useInspectCashuProofStates();
  const copyText = useCopyText();
  const setStatus = useSetStatus();
  const { showPaidOverlay } = usePaidOverlayCommands();
  return (
    <CashuTokenPage
      canSendToContact={contacts.length > 0}
      canWriteToNfc={canWriteNfc()}
      cashuIsBusy={tokens.tokenWorkIsBusy}
      transferProofs={transferProofs}
      cashuTransfers={transfers}
      checkAndRefreshCashuToken={tokens.checkAndRefreshCashuToken}
      checkSingleIssuedCashuTokenIsClaimed={
        tokens.checkSingleIssuedCashuTokenIsClaimed
      }
      contacts={contacts}
      copyText={copyText}
      deleteCashuToken={tokens.deleteCashuToken}
      inspectCashuProofStates={inspectCashuProofStates}
      messages={messages}
      reclaimCashuTransfer={tokens.reclaimCashuTransfer}
      returnCashuTokenToWallet={tokens.returnCashuTokenToWallet}
      routeId={routeId}
      setStatus={setStatus}
      shareTokenText={shareTokenText}
      showPaidOverlay={showPaidOverlay}
      startSendCashuTokenToContact={tokens.startSendCashuTokenToContact}
      writeToNfc={writeToNfc}
    />
  );
};
