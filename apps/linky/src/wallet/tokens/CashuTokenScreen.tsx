import { useWalletCommands } from "../useWalletCommands";
import { CashuOperationId } from "@linky-fit/linksync";
import { OperationId, type TokenTransfer } from "@linky-fit/linkshu";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { storedWalletErrorKey } from "@linky-fit/linky-core/lib/walletError";
import { canReturnTransfer } from "@linky-fit/linky-core/lib/cashuTransfers";
import { tokenChatMessages } from "@linky-fit/linky-core/lib/pendingTokenTransfers";
import { getMintDisplay } from "@linky-fit/linky-core/lib/tokenMessageInfo";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { usePaidOverlayCommands } from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import { useLatest } from "@linky-fit/linky-core/react/useLatest";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useOperationProofs } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import {
  useAwaitCashuTokenSpent,
  useInspectCashuProofStates,
} from "@linky-fit/linky-core/react/wallet/useWalletTokens";
import { localMessagesAtom } from "@linky-fit/linky-core/state/messages/readModel";
import { buildCashuShareUrl } from "@linky-fit/linky-core/utils/deepLinks";
import { formatTimeAgo } from "@linky-fit/linky-core/utils/formatting";
import {
  Button,
  ListRow,
  LoadingState,
  Notice,
  Section,
  Stack,
  Text,
} from "@linky-fit/ui";
import { Redirect, useIsFocused } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import {
  canShareText,
  useCopyText,
  useShareText,
} from "../../contacts/clipboard";
import { ShareOptionsSheet } from "../../contacts/ShareOptionsSheet";
import { AppScreen } from "../../navigation/AppScreen";
import { NfcWriteButton } from "../../nfc/NfcWriteButton";
import { useWriteTokenToNfc } from "../../nfc/useNfcWrite";
import { useNavigate, useRoute } from "../../navigation/navigate";
import { routePath, upOf } from "../../navigation/routes";
import { useNetworkReady } from "../../shell/useNetworkReady";
import { DisplayAmount } from "../DisplayAmount";
import { useSingleFlight } from "../useSingleFlight";
import { NfcTokenSizeDialog } from "./NfcTokenSizeDialog";
import { TokenHandoff } from "./TokenHandoff";
import { TokenProofStatus } from "./TokenProofStatus";
import { TokenQr } from "./TokenQr";
import { tokenSendsInFlightAtom } from "./tokenSendsInFlight";
import { useRouteTransfer } from "./useRouteTransfer";
import { useWalletTokens } from "./useWalletTokens";

const ISSUED_POLL_MS = 10_000;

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

/** One token: its amount and mint, where it went, the mint's answer about its proofs, its QR, and taking it back. */
export function CashuTokenScreen() {
  const { t } = useTranslation();
  const route = useRoute("cashuToken");
  const item = useRouteTransfer();
  if (route === null || item._tag === "NotFound")
    return (
      <Redirect
        href={routePath((route && upOf(route)) ?? { kind: "cashuTokens" })}
      />
    );
  return (
    <AppScreen route={route}>
      {item._tag === "Loading" ? (
        <LoadingState label={t("loading")} />
      ) : (
        <TokenDetail
          key={item.value.id}
          id={item.value.id}
          transfer={item.value.transfer}
        />
      )}
    </AppScreen>
  );
}

function TokenDetail({
  id,
  transfer,
}: {
  readonly id: CashuOperationId;
  readonly transfer: TokenTransfer;
}) {
  const { lang, t } = useTranslation();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const { showPaidOverlay } = usePaidOverlayCommands();
  const copyText = useCopyText();
  const shareText = useShareText();
  const { replace } = useNavigate();
  const contacts = useContacts();
  const messages = useAtomValue(localMessagesAtom);
  const transferProofs = useOperationProofs(OperationId.make(id));
  const inspect = useInspectCashuProofStates();
  const tokens = useWalletTokens();
  const nfc = useWriteTokenToNfc(tokens.markCashuTokenExternalized);
  const [capacity, setCapacity] = useState<number | null>(null);
  const deleteAction = useArmedAction(t("deleteArmedHint"));
  const busy = tokens.tokenWorkIsBusy;

  const tokenText = transfer.tokenText;
  const isSend = transfer.kind === "send";
  const chats = useMemo(
    () =>
      tokenChatMessages(messages)(tokenText).filter(
        (message) => message.direction === (isSend ? "out" : "in"),
      ),
    [isSend, messages, tokenText],
  );
  const tokenAmount = transfer.amount;
  const mintDisplay = getMintDisplay(transfer.mint);
  const isIssued = isSend && transfer.status === "issued";
  const sendingToContact = useAtomValue(tokenSendsInFlightAtom).includes(id);
  const isOpenSend = isSend && canReturnTransfer(transfer);
  const isFailedReceive =
    transfer.kind === "receive" && transfer.status === "failed";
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
    !allProofsSpent && (canReturnTransfer(transfer) || reclaimFromInventory);
  const statusKey =
    isSend && transfer.status === "done" && hasOutstandingProofs
      ? "cashuAwaitingClaim"
      : statusKeyOf(transfer);
  const shareUrl = buildCashuShareUrl(tokenText);
  const shareMessage =
    shareUrl === null
      ? ""
      : tokenAmount > 0
        ? t("cashuShareMessageWithAmount")
            .replace("{amount}", formatDisplayedAmountText(tokenAmount))
            .replace("{url}", shareUrl)
        : t("cashuShareMessage").replace("{url}", shareUrl);

  // While the QR of an issued token is in front, a NUT-07 check every 10 s, and at once when the mint pushes the claim, leaves for the list.
  const checkClaimedRef = useLatest(
    tokens.checkSingleIssuedCashuTokenIsClaimed,
  );
  const awaitSpent = useAwaitCashuTokenSpent();
  const busyRef = useLatest(busy);
  const focused = useIsFocused();
  const focusedRef = useLatest(focused);
  const [replacement, setReplacement] = useState<CashuOperationId | null>(null);
  useEffect(() => {
    if (focused && replacement)
      replace({ kind: "cashuToken", id: replacement });
  }, [focused, replace, replacement]);
  const network = useNetworkReady();
  const polling = isIssued && focused && network.ready;
  useEffect(() => {
    if (!polling) return;
    const left = new AbortController();
    let checking: Promise<void> | null = null;
    const check = async () => {
      if ((await checkClaimedRef.current(id)) && !left.signal.aborted) {
        showPaidOverlay(t("cashuTokenClaimed"));
        replace({ kind: "cashuTokens" });
      }
    };
    const tick = () => {
      if (left.signal.aborted) return;
      checking ??= check().finally(() => {
        checking = null;
      });
      return checking;
    };
    void tick();
    const timer = setInterval(() => void tick(), ISSUED_POLL_MS);
    void awaitSpent?.(id, left.signal)
      // The check already running may have asked the mint before the claim.
      .then(() => checking)
      // While the wallet works, its own reclaim may be what spent the proofs.
      .then(() => (busyRef.current ? undefined : tick()))
      .catch(() => {});
    return () => {
      left.abort();
      clearInterval(timer);
    };
  }, [
    awaitSpent,
    busyRef,
    checkClaimedRef,
    id,
    polling,
    replace,
    showPaidOverlay,
    t,
  ]);

  const [shareOptionsText, setShareOptionsText] = useState<string | null>(null);
  const share = useSingleFlight(async () => {
    if (canShareText()) await shareText(shareMessage);
    else setShareOptionsText(shareMessage);
    // A messenger send shared by hand is now out there like a QR token.
    if (transfer.status === "pending") await tokens.markCashuTokenIssued(id);
  });
  const check = useSingleFlight(async () => {
    await tokens.checkAndRefreshCashuToken(id);
  });
  const wallet = useWalletCommands();
  const takeBack = useSingleFlight(() =>
    !isSend
      ? (wallet?.().saveCashuFromText(transfer.tokenText, {}) ??
        Promise.resolve())
      : reclaimFromInventory
        ? tokens.reclaimCashuTransfer(id)
        : tokens.returnCashuTokenToWallet(id),
  );

  const isClosed = transfer.status === "done" || transfer.status === "returned";
  const errorKey = isFailedReceive
    ? (storedWalletErrorKey(transfer.error, "cashuAcceptFailed") ??
      "cashuAcceptFailed")
    : storedWalletErrorKey(transfer.error, "cashuTokenUpdateFailed");

  return (
    <Stack gap="$lg">
      <DisplayAmount
        amount={tokenAmount}
        accessibilityLabel={t("cashuToken")}
        testID="token-amount"
        caption={
          mintDisplay
            ? `${t("transactionDetailMint")}: ${mintDisplay}`
            : undefined
        }
      />
      <Stack gap="$sm">
        <TokenHandoff transfer={transfer} chats={chats} contacts={contacts} />
        <Text color="$colorMuted">
          {`${t("cashuCreated")} ${formatTimeAgo(transfer.createdAt, lang)}`}
        </Text>
        {!isFailedReceive && statusKey !== null ? (
          <Text
            variant="caption"
            color="$colorMuted"
            textAlign="center"
            testID="token-status"
          >
            {t(statusKey)}
          </Text>
        ) : null}
        {errorKey ? <Notice tone="danger" title={t(errorKey)} /> : null}
      </Stack>
      {isSend && transferProofs.length > 0 ? (
        <TokenProofStatus
          proofs={transferProofs}
          inspect={inspect}
          busy={busy}
        />
      ) : null}
      <TokenQr tokenText={tokenText} copyText={copyText} />
      <Stack gap="$sm">
        {isIssued && contacts.length > 0 ? (
          <Button
            testID="token-send-to-contact"
            onPress={() => void tokens.startSendCashuTokenToContact(id)}
            loading={sendingToContact}
            disabled={sendingToContact || !tokenText.trim()}
          >
            {t("cashuSendToContact")}
          </Button>
        ) : null}
        {isOpenSend && shareMessage ? (
          <Button
            variant={isIssued && contacts.length > 0 ? "secondary" : "primary"}
            icon="Share2"
            testID="token-share"
            loading={share.busy}
            onPress={() => void share.run()}
          >
            {t("share")}
          </Button>
        ) : (
          <Button
            variant="secondary"
            icon="Copy"
            testID="token-copy"
            onPress={() => void copyText(tokenText)}
            disabled={!tokenText.trim()}
          >
            {t("copy")}
          </Button>
        )}
        {isOpenSend ? (
          <NfcWriteButton
            testID="token-nfc"
            onPress={() =>
              void nfc.writeToken(
                id,
                tokenText,
                setCapacity,
                transfer.status === "externalized",
              )
            }
            disabled={busy || sendingToContact || !tokenText.trim()}
          >
            {t("uploadToNfc")}
          </NfcWriteButton>
        ) : null}
      </Stack>
      {nfc.dialog}
      {capacity !== null && (
        <NfcTokenSizeDialog
          open={focused}
          capacity={capacity}
          transfer={transfer}
          canReplace={
            isIssued &&
            !sendingToContact &&
            chats.length === 0 &&
            !allProofsSpent
          }
          busy={busy}
          onClose={() => setCapacity(null)}
          onIssued={async (receipt) => {
            setCapacity(null);
            const next = CashuOperationId.fromUnknown(receipt.operationId);
            if (!next.ok) return replace({ kind: "cashuTokens" });
            if (focusedRef.current)
              await nfc.writeToken(next.value, receipt.tokenText);
            setReplacement(next.value);
          }}
        />
      )}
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
              testID="token-check"
              onPress={() => void check.run()}
              disabled={busy || check.busy}
            />
          ) : null}
          {canReturnToWallet ? (
            <ListRow
              icon="Wallet"
              title={t("cashuReturnToWallet")}
              chevron={false}
              testID="token-return"
              onPress={() => void takeBack.run()}
              disabled={busy || takeBack.busy}
            />
          ) : null}
          {!isClosed && allProofsSpent ? (
            <ListRow
              icon="Trash2"
              title={t("delete")}
              chevron={false}
              destructive={deleteAction.armed}
              testID="token-delete"
              onPress={() =>
                deleteAction.confirm(() => void tokens.deleteCashuToken(id))
              }
            />
          ) : null}
        </Section>
      ) : null}
      {shareOptionsText !== null ? (
        <ShareOptionsSheet
          text={shareOptionsText}
          onClose={() => setShareOptionsText(null)}
        />
      ) : null}
    </Stack>
  );
}
