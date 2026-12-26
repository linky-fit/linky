import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type {
  MintUrl,
  OperationId,
  StoredProof,
  TokenTransfer,
} from "@linky-fit/linkshu";
import {
  CashuOperationId as CashuOperationIdType,
  type CashuOperationId,
} from "@linky-fit/linksync";
import { Option, Result } from "effect";
import { AsyncResult } from "effect/reactivity";
import React from "react";
import { useLatest } from "../useLatest";
import { isIssuedTransfer } from "../../lib/cashuTransfers";
import { linkshuCommandsAtom } from "../../state/linkshu/commands";
import { walletOpRunningAtom } from "../../state/wallet/opQueue";
import {
  issueTokenAmountAtom,
  tokenBulkCheckBusyAtom,
  tokenContactPickAtom,
  tokenRecoveryAtom,
  tokenRunGuardsAtom,
} from "../../state/wallet/tokenActivity";
import {
  restoreCandidates,
  tokensCommandsAtom,
  type RecoverMode,
  type TransferUpdateOutcome,
} from "../../state/wallet/tokens";
import type { ContactIdentityRowLike } from "../../types/appTypes";
import {
  useDisplayAmounts,
  usePushToast,
  useSetStatus,
  useTranslation,
} from "../shell";
import { useWalletBalance, useWalletInventory } from "./useWalletInventory";

/** Where the token screens lead. */
export interface WalletTokensNavigation {
  readonly leaveToWallet: () => void;
  /** The token's screen, or the token list when the id is unusable. */
  readonly openToken: (id: CashuOperationId | null) => void;
  readonly openContacts: () => void;
}

const ISSUED_CHECK_INTERVAL_MS = 60_000;

const useTokensCommands = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(tokensCommandsAtom)));

export const useTokenReplacement = (
  transfer: TokenTransfer,
  maxLength: number | null,
) => {
  const commands = useTokensCommands();
  const linkshu = Option.getOrNull(
    AsyncResult.value(useAtomValue(linkshuCommandsAtom)),
  );
  const [amounts, setAmounts] = React.useState<number[] | null>(null);
  const pushToast = usePushToast();
  const { t } = useTranslation();
  React.useEffect(() => {
    if (!linkshu || maxLength === null || transfer.status !== "issued") return;
    let active = true;
    void linkshu.replacementAmounts(transfer, maxLength).then((outcome) => {
      if (!active) return;
      if (Result.isFailure(outcome)) pushToast(t("cashuCheckFailed"));
      setAmounts(Result.isSuccess(outcome) ? outcome.success : []);
    });
    return () => {
      active = false;
    };
  }, [linkshu, transfer, maxLength, pushToast, t]);

  const replaceToken = async (amountSat: number) => {
    if (!commands || maxLength === null || !amounts?.includes(amountSat))
      return null;
    let returned = false;
    const outcome = await commands.issueToken(
      { replace: transfer, amountSat },
      {
        onReturned: () => {
          returned = true;
        },
      },
    );
    if (outcome._tag === "Issued") return outcome.receipt;
    const reason =
      outcome._tag === "Failed"
        ? outcome.error.key
        : outcome._tag === "Busy"
          ? "walletBusy"
          : "payInsufficient";
    pushToast(
      returned ? t("cashuReturnedToWallet") + " " + t(reason) : t(reason),
    );
    return null;
  };
  return { amounts, replaceToken };
};

/** Asks the mints for the state of proofs (NUT-07); null until the linkshu runtime is up. */
export const useInspectCashuProofStates = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(linkshuCommandsAtom)))
    ?.inspectCashuProofStates ?? null;

/** Waits for the mint to push that a send was claimed; null until the linkshu runtime is up. */
export const useAwaitCashuTokenSpent = () =>
  Option.getOrNull(AsyncResult.value(useAtomValue(linkshuCommandsAtom)))
    ?.awaitCashuTokenSpent ?? null;

/** True while any token screen should refuse new work. */
const useTokenWorkBusy = () => {
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const bulkCheckBusy = useAtomValue(tokenBulkCheckBusyAtom);
  const recovery = useAtomValue(tokenRecoveryAtom);
  return walletOpRunning || bulkCheckBusy || recovery.busy;
};

const useTransferFailureStatus = () => {
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const reportUpdateFailure = React.useCallback(
    (outcome: Exclude<TransferUpdateOutcome, { _tag: "Done" }>) =>
      setStatus(t(outcome.error.key)),
    [setStatus, t],
  );
  const notReady = React.useCallback(
    () => setStatus(t("walletNotReady")),
    [setStatus, t],
  );
  return { notReady, reportUpdateFailure };
};

const useCheckIssuedTokenClaims = () => {
  const commands = useTokensCommands();
  return React.useCallback(
    () =>
      commands === null
        ? Promise.resolve({ claimed: [] })
        : commands.checkIssuedClaims(),
    [commands],
  );
};

const useReturnTokenToWallet = () => {
  const commands = useTokensCommands();
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const { notReady, reportUpdateFailure } = useTransferFailureStatus();
  return React.useCallback(
    async (id: CashuOperationId) => {
      if (commands === null) {
        notReady();
        return;
      }
      const outcome = await commands.returnToWallet(id);
      if (outcome._tag === "Done") setStatus(t("cashuReturnedToWallet"));
      else reportUpdateFailure(outcome);
    },
    [commands, notReady, reportUpdateFailure, setStatus, t],
  );
};

/**
 * Issued tokens and transfers on the token screens: issuing, NUT-07
 * checks, claims of issued tokens, reclaims and transfer updates, mapped to
 * statuses, toasts and navigation.
 */
export const useWalletTokens = (navigation: WalletTokensNavigation) => {
  const commands = useTokensCommands();
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const pushToast = usePushToast();
  const { notReady, reportUpdateFailure } = useTransferFailureStatus();
  const checkIssuedCashuTokensAndDeleteClaimed = useCheckIssuedTokenClaims();
  const returnCashuTokenToWallet = useReturnTokenToWallet();
  const { cashuBalance } = useWalletBalance();
  const walletTransfers = useWalletInventory().transfers;
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const [cashuEmitAmount, setCashuEmitAmount] = useAtom(issueTokenAmountAtom);
  const [cashuBulkCheckIsBusy, setCashuBulkCheckIsBusy] = useAtom(
    tokenBulkCheckBusyAtom,
  );
  const recovery = useAtomValue(tokenRecoveryAtom);
  const [, setPendingCashuTokenContactPickId] = useAtom(tokenContactPickAtom);
  const guards = useAtomValue(tokenRunGuardsAtom);
  const busy = useTokenWorkBusy();

  /** True once the transfer moved; a failure shows as the status. */
  const updateTransfer = React.useCallback(
    async (
      update: "forget" | "markExternalized" | "markIssued",
      id: CashuOperationId,
    ): Promise<boolean> => {
      if (commands === null) {
        notReady();
        return false;
      }
      const outcome = await commands[update](id);
      if (outcome._tag === "Done") return true;
      reportUpdateFailure(outcome);
      return false;
    },
    [commands, notReady, reportUpdateFailure],
  );

  const markCashuTokenIssued = React.useCallback(
    (id: CashuOperationId) => updateTransfer("markIssued", id),
    [updateTransfer],
  );
  const markCashuTokenExternalized = React.useCallback(
    (id: CashuOperationId) => updateTransfer("markExternalized", id),
    [updateTransfer],
  );

  /** Gives up on a token waiting for its mint; lost unless its text was kept. */
  const discardCashuDeferredReceive = React.useCallback(
    async (id: OperationId): Promise<void> => {
      if (commands === null) {
        notReady();
        return;
      }
      const outcome = await commands.forget(id);
      switch (outcome._tag) {
        case "Done":
          setStatus(t("cashuDeferredReceiveDiscarded"));
          return;
        case "InvalidTransition":
          setStatus(t("cashuDeferredAlreadyReceiving"));
          return;
        case "Failed":
          reportUpdateFailure(outcome);
          return;
      }
    },
    [commands, notReady, reportUpdateFailure, setStatus, t],
  );

  const deleteCashuToken = React.useCallback(
    async (id: CashuOperationId) => {
      if (commands === null) {
        pushToast(t("walletNotReady"));
        return;
      }
      const outcome = await commands.forget(id);
      if (outcome._tag !== "Done") {
        reportUpdateFailure(outcome);
        return;
      }
      setStatus(t("cashuDeleted"));
      navigation.leaveToWallet();
    },
    [commands, navigation, pushToast, reportUpdateFailure, setStatus, t],
  );

  const checkAndRefreshCashuToken = React.useCallback(
    async (
      id: CashuOperationId,
    ): Promise<"ok" | "invalid" | "transient" | "skipped"> => {
      if (commands === null) {
        pushToast(t("walletNotReady"));
        return "skipped";
      }
      const outcome = await commands.checkToken(id, {
        onStarted: () => setStatus(t("cashuChecking")),
      });
      switch (outcome._tag) {
        case "Live":
          setStatus(null);
          pushToast(t("cashuCheckOk"));
          return "ok";
        case "Spent": {
          const isSend = walletTransfers.some(
            (transfer) =>
              String(transfer.id) === id && transfer.kind === "send",
          );
          const message = t(isSend ? "cashuTokenClaimed" : "cashuInvalid");
          setStatus(message);
          pushToast(message);
          return "invalid";
        }
        case "Unavailable":
          setStatus(t("cashuCheckFailed"));
          pushToast(t("cashuCheckFailed"));
          return "transient";
        case "Unknown":
          pushToast(t("cashuTokenChanged"));
          return "skipped";
        case "Busy":
          return "skipped";
      }
    },
    [commands, pushToast, setStatus, t, walletTransfers],
  );

  const checkAllCashuTokensAndDeleteInvalid = React.useCallback(async () => {
    if (commands === null || cashuBulkCheckIsBusy) return;
    setCashuBulkCheckIsBusy(true);
    try {
      const outcome = await commands.checkAllTokens({
        onStarted: () => setStatus(t("cashuChecking")),
      });
      if (outcome._tag === "Busy") return;
      setStatus(null);
      const { report } = outcome;
      pushToast(
        report.markedSpent.length > 0
          ? t("cashuInvalid")
          : report.unavailableMints.length > 0
            ? t("cashuCheckFailed")
            : t("cashuCheckOk"),
      );
    } finally {
      setCashuBulkCheckIsBusy(false);
    }
  }, [
    cashuBulkCheckIsBusy,
    commands,
    pushToast,
    setCashuBulkCheckIsBusy,
    setStatus,
    t,
  ]);

  const checkSingleIssuedCashuTokenIsClaimed = React.useCallback(
    async (id: CashuOperationId): Promise<boolean> => {
      const outcome = await checkIssuedCashuTokensAndDeleteClaimed();
      return outcome.claimed.some((entry) => entry.id === id);
    },
    [checkIssuedCashuTokensAndDeleteClaimed],
  );

  const reclaimCashuTransfer = React.useCallback(
    async (id: CashuOperationId) => {
      if (busy || guards.reclaim.isRunning()) return;
      if (commands === null) {
        pushToast(t("walletNotReady"));
        return;
      }
      guards.reclaim.enter();
      try {
        const outcome = await commands.reclaimTransfer(id);
        if (outcome._tag === "Failed") {
          pushToast(t(outcome.error.key));
          return;
        }
        const { report } = outcome;
        const message =
          report.unresolvedProofs.length > 0
            ? "cashuReclaimIncomplete"
            : report.reclaimedProofs.length > 0
              ? "cashuReclaimDone"
              : report.spentProofs.length > 0
                ? "cashuTokenClaimed"
                : "cashuNoProofs";
        pushToast(
          t(message)
            .replace("{amount}", String(report.reclaimedAmount))
            .replace("{proofs}", String(report.reclaimedProofs.length)),
        );
      } finally {
        guards.reclaim.leave();
      }
    },
    [busy, commands, guards, pushToast, t],
  );

  const emitCashuToken = React.useCallback(
    async (options?: {
      note?: string | null;
      readonly sourceMint?: MintUrl | undefined;
    }) => {
      const memo = (options?.note ?? "").trim() || null;
      const amountSat = Number.parseInt(cashuEmitAmount.trim(), 10);
      if (!Number.isFinite(amountSat) || amountSat <= 0) {
        setStatus(t("payInvalidAmount"));
        return;
      }
      if (walletOpRunning) return;
      if (cashuBalance < amountSat) {
        setStatus(t("payInsufficient"));
        return;
      }
      if (commands === null) {
        notReady();
        return;
      }
      const outcome = await commands.issueToken(
        { amountSat, memo, sourceMint: options?.sourceMint },
        { onStarted: () => setStatus(t("cashuEmitting")) },
      );
      switch (outcome._tag) {
        case "Issued": {
          setCashuEmitAmount("");
          setStatus(null);
          const routeId = CashuOperationIdType.fromUnknown(
            outcome.receipt.operationId,
          );
          navigation.openToken(routeId.ok ? routeId.value : null);
          return;
        }
        case "Insufficient":
          setStatus(t("payInsufficient"));
          return;
        case "Failed":
          setStatus(t(outcome.error.key));
          return;
        case "Busy":
          return;
      }
    },
    [
      cashuBalance,
      cashuEmitAmount,
      commands,
      navigation,
      notReady,
      setCashuEmitAmount,
      setStatus,
      t,
      walletOpRunning,
    ],
  );

  const startSendCashuTokenToContact = React.useCallback(
    async (id: CashuOperationId) => {
      setPendingCashuTokenContactPickId(id);
      setStatus(t("cashuSelectContactToSend"));
      navigation.openContacts();
    },
    [navigation, setPendingCashuTokenContactPickId, setStatus, t],
  );

  return {
    cashuBulkCheckIsBusy,
    cashuEmitAmount,
    checkAllCashuTokensAndDeleteInvalid,
    checkAndRefreshCashuToken,
    checkIssuedCashuTokensAndDeleteClaimed,
    checkSingleIssuedCashuTokenIsClaimed,
    deleteCashuToken,
    discardCashuDeferredReceive,
    emitCashuToken,
    markCashuTokenExternalized,
    markCashuTokenIssued,
    reclaimCashuTransfer,
    returnCashuTokenToWallet,
    setCashuEmitAmount,
    startSendCashuTokenToContact,
    /** Any token work or wallet operation is running. */
    tokenWorkIsBusy: busy,
    tokensRestoreIsBusy: recovery.busy,
    tokensRestoreProgress: recovery.progress,
  };
};

interface UseIssuedTokenClaimWatchParams {
  walletProofs: ReadonlyArray<StoredProof>;
  walletTransfers: ReadonlyArray<TokenTransfer>;
}

/**
 * Issued-token claims (issue #86): checked on mount and every 60 s while
 * any token is out, so the list cleans up off the token screens too.
 */
export const useIssuedTokenClaimWatch = ({
  walletProofs,
  walletTransfers,
}: UseIssuedTokenClaimWatchParams): void => {
  const checkIssuedCashuTokensAndDeleteClaimed = useCheckIssuedTokenClaims();
  const { formatDisplayedAmountText } = useDisplayAmounts();
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const hasIssuedTokens =
    walletTransfers.some(isIssuedTransfer) ||
    walletProofs.some(
      (proof) => proof.state === "handedOut" || proof.state === "externalized",
    );
  // Refs keep the interval alive across callback identity changes.
  const checkIssuedRef = useLatest(checkIssuedCashuTokensAndDeleteClaimed);
  const claimToastRef = useLatest({ formatDisplayedAmountText, pushToast, t });
  React.useEffect(() => {
    if (!hasIssuedTokens) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const outcome = await checkIssuedRef.current();
        if (cancelled) return;
        const toast = claimToastRef.current;
        for (const entry of outcome.claimed) {
          toast.pushToast(
            entry.amount > 0
              ? toast
                  .t("cashuTokenClaimedWithAmount")
                  .replace(
                    "{amount}",
                    toast.formatDisplayedAmountText(entry.amount),
                  )
              : toast.t("cashuTokenClaimed"),
          );
        }
      } catch {
        // A mint that did not answer is checked again on the next tick.
      }
    };
    void tick();
    const intervalId = setInterval(() => void tick(), ISSUED_CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [checkIssuedRef, claimToastRef, hasIssuedTokens]);
};

export interface UseTokenRecoveryParams {
  allowTestMints: boolean;
  defaultMintUrl: string | null;
  isMintDeleted: (mintUrl: string) => boolean;
  /** The build's mint, scanned while no default mint is chosen. */
  mainMintUrl: string;
  mintInfoDeduped: ReadonlyArray<{ canonicalUrl?: string | null }>;
  readSeenMints: () => string[];
  recoverEnvelopes: () => Promise<void>;
  rememberSeenMint: (mintUrl: string | null | undefined) => void;
  walletMints: ReadonlyArray<string>;
}

/** Recovering tokens from the seed: missing ones, handed-out ones, or both. */
export const useTokenRecovery = ({
  allowTestMints,
  defaultMintUrl,
  isMintDeleted,
  mainMintUrl,
  mintInfoDeduped,
  readSeenMints,
  recoverEnvelopes,
  rememberSeenMint,
  walletMints,
}: UseTokenRecoveryParams) => {
  const commands = useTokensCommands();
  const pushToast = usePushToast();
  const { t } = useTranslation();
  const walletOpRunning = useAtomValue(walletOpRunningAtom);
  const [recovery, setRecovery] = useAtom(tokenRecoveryAtom);
  const guards = useAtomValue(tokenRunGuardsAtom);

  const recoverTokens = React.useCallback(
    async (mode: RecoverMode) => {
      if (guards.recover.isRunning() || recovery.busy || walletOpRunning)
        return;
      if (commands === null) {
        pushToast(t("walletNotReady"));
        return;
      }
      guards.recover.enter();
      try {
        rememberSeenMint(mainMintUrl);
        const mints = restoreCandidates({
          allowTestMints,
          defaultMint: defaultMintUrl,
          isMintDeleted,
          mainMintUrl,
          knownMints: [
            ...walletMints,
            ...mintInfoDeduped.map((info) => info.canonicalUrl ?? ""),
            ...readSeenMints(),
          ],
        });
        const outcome = await commands.recoverTokens(
          {
            mode,
            mints,
            onProgress: (progress) =>
              setRecovery((current) => ({ ...current, progress })),
            recoverEnvelopes,
          },
          {
            onStarted: () =>
              setRecovery((current) => ({
                ...current,
                busy: mode === "missing",
              })),
          },
        );
        const skippedNote =
          "keysetsSkipped" in outcome && outcome.keysetsSkipped
            ? ` ${t("cashuKeysetsSkipped")}`
            : "";
        switch (outcome._tag) {
          case "NothingToScan":
            pushToast(t("restoreNothing"));
            return;
          case "Reclaimed":
            pushToast(
              t(
                outcome.incomplete
                  ? "cashuReclaimIncomplete"
                  : "cashuReclaimDone",
              )
                .replace("{amount}", String(outcome.report.reclaimedAmount))
                .replace(
                  "{proofs}",
                  String(outcome.report.reclaimedProofs.length),
                ) + skippedNote,
            );
            return;
          case "Restored":
            pushToast(
              t(
                outcome.incomplete
                  ? "cashuMissingRestoreIncomplete"
                  : outcome.restore.restoredProofs === 0
                    ? "restoreNothing"
                    : "cashuMissingRestoreDone",
              ).replace("{amount}", String(outcome.reclaim.reclaimedAmount)) +
                skippedNote,
            );
            return;
          case "Failed":
            pushToast(t(outcome.error.key));
            return;
        }
      } finally {
        setRecovery({ busy: false, progress: null });
        guards.recover.leave();
      }
    },
    [
      allowTestMints,
      commands,
      defaultMintUrl,
      guards,
      isMintDeleted,
      mainMintUrl,
      mintInfoDeduped,
      pushToast,
      readSeenMints,
      recoverEnvelopes,
      recovery.busy,
      rememberSeenMint,
      setRecovery,
      t,
      walletMints,
      walletOpRunning,
    ],
  );

  return {
    reclaimHandedOutTokens: React.useCallback(
      () => recoverTokens("reclaim"),
      [recoverTokens],
    ),
    restoreAndReclaimAllTokens: React.useCallback(
      () => recoverTokens("all"),
      [recoverTokens],
    ),
    restoreMissingTokens: React.useCallback(
      () => recoverTokens("missing"),
      [recoverTokens],
    ),
  };
};

/** Sending an issued token to the contact the user picks after "Send to contact". */
export const useTokenContactSend = (openChat: (contactId: string) => void) => {
  const walletTransfers = useWalletInventory().transfers;
  const commands = useTokensCommands();
  const setStatus = useSetStatus();
  const { t } = useTranslation();
  const returnCashuTokenToWallet = useReturnTokenToWallet();
  const [pendingCashuTokenContactPickId, setPendingCashuTokenContactPickId] =
    useAtom(tokenContactPickAtom);

  const pendingCashuContactSend = React.useMemo(() => {
    if (!pendingCashuTokenContactPickId) return null;
    const transfer = walletTransfers.find(
      (candidate) =>
        String(candidate.id) === pendingCashuTokenContactPickId &&
        isIssuedTransfer(candidate),
    );
    return transfer
      ? { amountSat: transfer.amount, tokenId: pendingCashuTokenContactPickId }
      : null;
  }, [pendingCashuTokenContactPickId, walletTransfers]);

  const cancelPendingCashuContactSend = React.useCallback(async () => {
    const tokenId = pendingCashuContactSend?.tokenId ?? null;
    setPendingCashuTokenContactPickId(null);
    if (tokenId) await returnCashuTokenToWallet(tokenId);
  }, [
    pendingCashuContactSend,
    returnCashuTokenToWallet,
    setPendingCashuTokenContactPickId,
  ]);

  const sendCashuTokenToContact = React.useCallback(
    async (contact: ContactIdentityRowLike, tokenId: CashuOperationId) => {
      setPendingCashuTokenContactPickId(null);
      if (commands === null) {
        setStatus(t("walletNotReady"));
        return;
      }
      const transfer =
        walletTransfers.find(
          (candidate) =>
            String(candidate.id) === tokenId && isIssuedTransfer(candidate),
        ) ?? null;
      const contactId = (contact.id ?? "").trim();
      const outcome = await commands.sendIssuedToken({
        transfer,
        contact,
      });
      switch (outcome._tag) {
        case "MissingInbox":
          setStatus(t("noDmInbox"));
          return;
        case "NoSharedMint":
          setStatus(t("noSharedMint"));
          return;
        case "NetworkError":
          setStatus(t("payNetworkError"));
          return;
        case "Queued":
          openChat(contactId);
          setStatus(t("chatQueued"));
          return;
        case "InvalidToken":
          setStatus(t("cashuInvalid"));
          return;
        case "ContactNotFound":
          setStatus(t("contactNotFound"));
          return;
        case "MissingIdentity":
          setStatus(t("profileMissingNpub"));
          return;
        case "MissingContactNpub":
          setStatus(t("chatMissingContactNpub"));
          return;
        case "Failed":
          setStatus(t(outcome.error.key));
          return;
      }
    },
    [
      commands,
      openChat,
      setPendingCashuTokenContactPickId,
      setStatus,
      t,
      walletTransfers,
    ],
  );

  return {
    cancelPendingCashuContactSend,
    pendingCashuContactSend,
    pendingCashuTokenContactPickId,
    sendCashuTokenToContact,
  };
};
