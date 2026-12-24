import {
  ContactId,
  transactionIdForOperation,
  transactionIdForRestore,
} from "@linky-fit/linksync";
import {
  parseMintUrl,
  rankSendMints,
  type MintUrl,
  type ReclaimReport,
  type RestoreProgress,
  type RestoreReport,
  type SendReceipt,
  type TokenTransfer,
  type ValidationReport,
} from "@linky-fit/linkshu";
import {
  CashuTokenText,
  ClientId,
  decodeNpub,
  identityFromNsec,
  encodeNpub,
  Pubkey,
} from "@linky-fit/linkstr";
import { Array as Arr, Exit, Option, Result, Schema } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { publishCashuMessagePayment } from "../../lib/publishCashuMessagePayment";
import { normalizeMintUrl, isHiddenTestMint } from "../../utils/mint";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { LocalizedError } from "../../utils/localizedError";
import { makeLocalId } from "../../utils/validation";
import { normalizePubkeyHex } from "../../lib/contactIdentity";
import { walletError } from "../../lib/walletError";
import { isSpellingOf } from "../../lib/mintSpelling";
import { paymentBalances, visibleWalletBalances } from "../../lib/testMintGate";
import { readCashuTokenMemo } from "../../lib/tokenMessageInfo";
import type { ContactIdentityRowLike } from "../../types/appTypes";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import {
  linkstrCommands,
  type LinkstrCommands,
} from "@linky-fit/linkstr-react";
import { platformAtom } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { currentNsecAtom } from "../session/session";
import { defaultMintAtom } from "./defaultMint";
import { walletOpsAtom, type WalletOps } from "./opQueue";
import {
  attemptAtMints,
  mintRefusalOf,
  mintReachabilityAtom,
  type MintReachability,
} from "./mintReachability";
import { logPayStep, paymentLogAtom, type PaymentLog } from "./paymentLog";
import { chatWritesAtom, type ChatWrites } from "../messages/chatWrites";

interface Busy {
  readonly _tag: "Busy";
}
interface Failed {
  readonly _tag: "Failed";
  readonly error: LocalizedError;
}

export type IssueTokenOutcome =
  | { readonly _tag: "Issued"; readonly receipt: SendReceipt }
  | { readonly _tag: "Insufficient" }
  | Failed
  | Busy;

export type SendIssuedTokenOutcome =
  | { readonly _tag: "MissingInbox" | "NoSharedMint" | "NetworkError" }
  | { readonly _tag: "Queued" }
  | { readonly _tag: "InvalidToken" }
  | { readonly _tag: "ContactNotFound" }
  | { readonly _tag: "MissingIdentity" }
  | { readonly _tag: "MissingContactNpub" }
  | Failed;

export type CheckTokenOutcome =
  | { readonly _tag: "Live" }
  | { readonly _tag: "Spent" }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Unknown" }
  | Busy;

export type TransferUpdateOutcome =
  | { readonly _tag: "Done" }
  /** The transfer is no longer in a state this update applies to (a retry pass took a deferred receive over). */
  | { readonly _tag: "InvalidTransition"; readonly error: LocalizedError }
  | Failed;

export type RecoverTokensOutcome =
  | { readonly _tag: "NothingToScan" }
  | {
      readonly _tag: "Reclaimed";
      readonly report: ReclaimReport;
      readonly incomplete: boolean;
      /** Keysets no scan could use; money in them is not in the report. */
      readonly keysetsSkipped: boolean;
    }
  | {
      readonly _tag: "Restored";
      readonly restore: RestoreReport;
      readonly reclaim: ReclaimReport;
      readonly incomplete: boolean;
      /** Keysets no scan could use; money in them is not in the report. */
      readonly keysetsSkipped: boolean;
    }
  | Failed;

export type RecoverMode = "missing" | "reclaim" | "all";

interface StartedOptions {
  /** Runs once the wallet queue admitted the operation. */
  readonly onStarted?: () => void;
}

export interface TokensCommands {
  /** A bearer token for QR or share, claim-watched as `issued`. */
  readonly issueToken: (
    args: { readonly amountSat: number } & (
      | {
          readonly memo: string | null;
          readonly sourceMint?: MintUrl | undefined;
        }
      | { readonly replace: TokenTransfer }
    ),
    options?: StartedOptions & { readonly onReturned?: () => void },
  ) => Promise<IssueTokenOutcome>;
  /** Reserves an issued token until its message reaches the recipient's inbox. */
  readonly sendIssuedToken: (args: {
    readonly transfer: TokenTransfer | null;
    readonly contact: ContactIdentityRowLike;
  }) => Promise<SendIssuedTokenOutcome>;
  /** NUT-07 check of one transfer; dropped while another wallet operation runs. */
  readonly checkToken: (
    operationId: string,
    options?: StartedOptions,
  ) => Promise<CheckTokenOutcome>;
  readonly checkAllTokens: (
    options?: StartedOptions,
  ) => Promise<
    { readonly _tag: "Checked"; readonly report: ValidationReport } | Busy
  >;
  /** Issued transfers the recipient claimed, closed; concurrent callers share one check. */
  readonly checkIssuedClaims: () => Promise<{
    readonly claimed: ReadonlyArray<{ amount: number; id: string }>;
  }>;
  readonly reclaimTransfer: (
    operationId: string,
  ) => Promise<
    { readonly _tag: "Reclaimed"; readonly report: ReclaimReport } | Failed
  >;
  /**
   * Restores from the seed (`missing`), reclaims handed-out tokens
   * (`reclaim`) or both over `mints` (`all`), then lets
   * `recoverEnvelopes` check the recurring payment envelopes.
   */
  readonly recoverTokens: (
    args: {
      readonly mode: RecoverMode;
      readonly mints: ReadonlyArray<MintUrl>;
      readonly onProgress: (progress: RestoreProgress) => void;
      readonly recoverEnvelopes: () => Promise<void>;
    },
    options?: StartedOptions,
  ) => Promise<RecoverTokensOutcome>;
  readonly returnToWallet: (
    operationId: string,
  ) => Promise<TransferUpdateOutcome>;
  readonly markIssued: (operationId: string) => Promise<TransferUpdateOutcome>;
  readonly markExternalized: (
    operationId: string,
  ) => Promise<TransferUpdateOutcome>;
  /** Closes a transfer the user is done with; never a refund. */
  readonly forget: (operationId: string) => Promise<TransferUpdateOutcome>;
}

export interface TokensDeps {
  readonly allowTestMints: boolean;
  readonly chat: Pick<
    ChatWrites,
    "appendLocalNostrMessage" | "updateLocalNostrMessage"
  >;
  readonly defaultMint: string | null;
  readonly currentNsec: string | null;
  readonly isOnline: () => boolean;
  readonly linkshu: Pick<
    LinkshuCommands,
    | "cashuTransferLifecycle"
    | "checkAllCashuTokens"
    | "checkCashuTransfer"
    | "readWalletBalances"
    | "reclaimCashuTokens"
    | "restoreCashuTokens"
    | "sendCashuToken"
  >;
  readonly linkstr: Pick<
    LinkstrCommands,
    "enqueueOutbox" | "sendPaymentNotice" | "fetchPeerPreferences"
  >;
  readonly logPaymentEvent: PaymentLog["logPaymentEvent"];
  readonly mintReachability: MintReachability;
  readonly ops: Pick<WalletOps, "runExclusiveTask" | "runQueuedTask">;
}

const BUSY: Busy = { _tag: "Busy" };
const DONE = { _tag: "Done" } as const;
const isPubkey = Schema.is(Pubkey);
const decodeCashuTokenText = Schema.decodeUnknownResult(CashuTokenText);

/**
 * The mints a recovery scans: every mint the wallet, the mint list or this
 * device ever knew, minus deleted and hidden test mints; the production and
 * default mints are always scanned.
 */
export const restoreCandidates = ({
  allowTestMints,
  defaultMint,
  isMintDeleted,
  knownMints,
  mainMintUrl,
}: {
  readonly allowTestMints: boolean;
  readonly defaultMint: string | null;
  readonly isMintDeleted: (mint: string) => boolean;
  readonly knownMints: ReadonlyArray<string>;
  readonly mainMintUrl: string;
}): ReadonlyArray<MintUrl> => {
  const parse = (urls: ReadonlyArray<string>) =>
    urls.flatMap((url) => {
      const mint = parseMintUrl(url);
      return mint === null ? [] : [mint];
    });
  const alwaysInclude = new Set(parse([mainMintUrl, defaultMint ?? ""]));
  return [...new Set([...parse(knownMints), ...alwaysInclude])].filter(
    (mint) =>
      (alwaysInclude.has(mint) || !isMintDeleted(mint)) &&
      !isHiddenTestMint(mint, allowTestMints),
  );
};

export const makeTokensCommands = (deps: TokensDeps): TokensCommands => {
  const { linkshu, logPaymentEvent, ops } = deps;
  const lifecycle = linkshu.cashuTransferLifecycle;

  const update =
    (
      run: (
        operationId: string,
      ) => Promise<Result.Result<unknown, { readonly _tag: string }>>,
    ) =>
    async (operationId: string): Promise<TransferUpdateOutcome> => {
      try {
        const outcome = await run(operationId);
        if (Result.isSuccess(outcome)) return DONE;
        const error = walletError(outcome.failure, "cashuTokenUpdateFailed");
        return outcome.failure._tag === "InvalidTransferTransition"
          ? { _tag: "InvalidTransition", error }
          : { _tag: "Failed", error };
      } catch (error) {
        return {
          _tag: "Failed",
          error: walletError(error, "cashuTokenUpdateFailed"),
        };
      }
    };
  const forget = update(lifecycle.forget);

  const issueToken: TokensCommands["issueToken"] = async (args, options) => {
    const issued = await ops.runExclusiveTask(
      async (): Promise<IssueTokenOutcome> => {
        options?.onStarted?.();
        try {
          const { amountSat } = args;
          const { sourceMint, memo } =
            "replace" in args
              ? {
                  sourceMint: args.replace.mint,
                  memo: readCashuTokenMemo(args.replace.tokenText),
                }
              : args;
          if ("replace" in args) {
            if (
              args.replace.kind !== "send" ||
              args.replace.status !== "issued"
            )
              return BUSY;
            const returned = await update(lifecycle.returnToWallet)(
              args.replace.id,
            );
            if (returned._tag !== "Done")
              return { _tag: "Failed", error: returned.error };
            options?.onReturned?.();
          }
          const balances = visibleWalletBalances(
            await linkshu.readWalletBalances(),
            deps.allowTestMints,
          );
          const mints = rankSendMints({
            balances: paymentBalances(balances, sourceMint).perMint,
            isPreferredMint: isSpellingOf(deps.defaultMint),
            amount: amountSat,
          });
          if (!Arr.isReadonlyArrayNonEmpty(mints))
            return { _tag: "Insufficient" };
          const { outcome } = await attemptAtMints({
            mints,
            attempt: (mint) =>
              linkshu.sendCashuToken({
                amountSat,
                memo,
                mint,
                produceAs: "issued",
              }),
            refusal: (outcome) =>
              Result.isFailure(outcome) ? mintRefusalOf(outcome.failure) : null,
            reachability: deps.mintReachability,
            isOnline: deps.isOnline,
          });
          if (Result.isFailure(outcome)) {
            return {
              _tag: "Failed",
              error: walletError(outcome.failure, "cashuEmitFailed"),
            };
          }
          const receipt = outcome.success;
          logPaymentEvent({
            direction: "out",
            status: "ok",
            transactionId: transactionIdForOperation(receipt.operationId),
            amount: receipt.amount,
            details: { issuedToken: receipt.tokenText },
            fee: receipt.feePaid,
            mint: receipt.mint,
            note: memo,
            unit: receipt.unit,
            error: null,
            contactId: null,
            method: "unknown",
            phase: "swap",
          });
          return { _tag: "Issued", receipt };
        } catch (error) {
          return {
            _tag: "Failed",
            error: walletError(error, "cashuEmitFailed"),
          };
        }
      },
    );
    return Option.getOrElse(issued, () => BUSY);
  };

  const sendIssuedToken: TokensCommands["sendIssuedToken"] = async ({
    transfer,
    contact,
  }) => {
    const { chat } = deps;
    const tokenText = transfer?.tokenText ?? "";
    if (!transfer || !tokenText) return { _tag: "InvalidToken" };
    const id = ContactId.fromUnknown(contact.id);
    if (!id.ok) return { _tag: "ContactNotFound" };
    if (!deps.currentNsec) return { _tag: "MissingIdentity" };
    const contactNpub = normalizeNpubIdentifier(contact.npub ?? "");
    const contactPubHex =
      normalizePubkeyHex(contact.unknownPubkeyHex) ??
      (contactNpub ? decodeNpub(contactNpub) : null);
    if (!contactPubHex || !isPubkey(contactPubHex))
      return { _tag: "MissingContactNpub" };

    const contactId = id.value;
    const logSent = (deliveryClientId: ClientId) =>
      logPaymentEvent({
        amount: transfer.amount,
        contactId,
        details: { issuedToken: tokenText, deliveryClientId },
        direction: "out",
        error: null,
        fee: null,
        method: "cashu_chat",
        mint: transfer.mint,
        note: readCashuTokenMemo(tokenText),
        phase: "publish",
        status: "ok",
        transactionId: transactionIdForOperation(transfer.id),
        unit: transfer.unit,
      });

    try {
      const identity = identityFromNsec(deps.currentNsec);
      if (!identity) throw new Error("invalid nsec");
      const token = decodeCashuTokenText(tokenText);
      if (Result.isFailure(token)) throw new Error("invalid cashu token");
      const prefs = await deps.linkstr.fetchPeerPreferences(contactPubHex);
      if (Exit.isFailure(prefs)) return { _tag: "NetworkError" };
      const { dmRelays, satMints } = prefs.value;
      if (!dmRelays.length) return { _tag: "MissingInbox" };
      if (
        satMints !== null &&
        !satMints.some(
          (url) => normalizeMintUrl(url) === normalizeMintUrl(transfer.mint),
        )
      )
        return { _tag: "NoSharedMint" };
      const reserved = await update(lifecycle.markPending)(transfer.id);
      if (reserved._tag !== "Done")
        return { _tag: "Failed", error: reserved.error };
      const clientId = ClientId.make(makeLocalId());
      const queued = await publishCashuMessagePayment({
        appendLocalNostrMessage: chat.appendLocalNostrMessage,
        updateLocalNostrMessage: chat.updateLocalNostrMessage,
        currentNpub: encodeNpub(identity.pubkey),
        contactNpub: encodeNpub(contactPubHex),
        contactId,
        enqueueOutbox: deps.linkstr.enqueueOutbox,
        sendPaymentNotice: deps.linkstr.sendPaymentNotice,
        logPayStep,
        batches: [
          {
            token: tokenText,
            clientId,
            amount: transfer.amount,
            unit: transfer.unit,
            mint: transfer.mint,
          },
        ],
        nostrMessagesLocal: [],
        pendingMessageId: null,
      }).catch(async (error: unknown) => {
        await lifecycle.markIssued(transfer.id);
        throw error;
      });
      if (queued.hasPendingMessages) {
        await lifecycle.markIssued(transfer.id);
        return {
          _tag: "Failed",
          error: new LocalizedError(
            "payNotDelivered",
            queued.publishErrors[0]?.error ?? "outbox unavailable",
          ),
        };
      }
      logSent(clientId);
      return { _tag: "Queued" };
    } catch (error) {
      return { _tag: "Failed", error: walletError(error, "payNotDelivered") };
    }
  };

  const checkToken: TokensCommands["checkToken"] = async (
    operationId,
    options,
  ) => {
    const checked = await ops.runExclusiveTask(() => {
      options?.onStarted?.();
      return linkshu.checkCashuTransfer(operationId);
    });
    if (Option.isNone(checked)) return BUSY;
    const outcome = checked.value;
    if (Result.isFailure(outcome)) return { _tag: "Unknown" };
    switch (outcome.success.status) {
      case "live":
        return { _tag: "Live" };
      case "spent":
        return { _tag: "Spent" };
      case "unavailable":
        return { _tag: "Unavailable" };
    }
  };

  let issuedCheck: ReturnType<TokensCommands["checkIssuedClaims"]> | null =
    null;
  const checkIssuedClaims: TokensCommands["checkIssuedClaims"] = () => {
    issuedCheck ??= lifecycle
      .checkIssuedClaims()
      .then((report) => ({
        claimed: report.claimed.map((entry) => ({
          amount: entry.amount,
          id: entry.operationId,
        })),
      }))
      .finally(() => {
        issuedCheck = null;
      });
    return issuedCheck;
  };

  const recoverTokens: TokensCommands["recoverTokens"] = (
    { mode, mints, onProgress, recoverEnvelopes },
    options,
  ) =>
    ops.runQueuedTask(async (): Promise<RecoverTokensOutcome> => {
      options?.onStarted?.();
      if (mints.length === 0) return { _tag: "NothingToScan" };
      try {
        if (mode !== "missing") {
          const result = await linkshu.reclaimCashuTokens(
            mode === "all" ? mints : undefined,
          );
          if (mode === "all") await recoverEnvelopes();
          return {
            _tag: "Reclaimed",
            report: result.reclaim,
            incomplete:
              result.reclaim.unresolvedProofs.length > 0 ||
              (result.restore?.unavailableMints.length ?? 0) > 0,
            keysetsSkipped: (result.restore?.skippedKeysets.length ?? 0) > 0,
          };
        }
        const { restore, reclaim } = await linkshu.restoreCashuTokens(
          mints,
          onProgress,
        );
        await recoverEnvelopes();
        if (reclaim.reclaimedAmount > 0) {
          logPaymentEvent({
            direction: "in",
            status: "ok",
            transactionId: transactionIdForRestore(reclaim.reclaimedProofs),
            amount: reclaim.reclaimedAmount,
            fee: null,
            mint: null,
            unit: "sat",
            error: null,
            contactId: null,
            method: "cashu_restore",
            phase: "restore",
          });
        }
        return {
          _tag: "Restored",
          restore,
          reclaim,
          incomplete:
            restore.unavailableMints.length > 0 ||
            reclaim.unresolvedProofs.length > 0,
          keysetsSkipped: restore.skippedKeysets.length > 0,
        };
      } catch (error) {
        return {
          _tag: "Failed",
          error: walletError(error, "cashuRecoveryFailed"),
        };
      }
    });

  return {
    checkAllTokens: async (options) => {
      const report = await ops.runExclusiveTask(() => {
        options?.onStarted?.();
        return linkshu.checkAllCashuTokens();
      });
      return Option.match(report, {
        onNone: () => BUSY,
        onSome: (checked) => ({ _tag: "Checked", report: checked }) as const,
      });
    },
    checkIssuedClaims,
    checkToken,
    forget,
    issueToken,
    markExternalized: update(lifecycle.markExternalized),
    markIssued: update(lifecycle.markIssued),
    reclaimTransfer: (operationId) =>
      ops.runQueuedTask(async () => {
        try {
          return {
            _tag: "Reclaimed",
            report: await lifecycle.reclaim(operationId),
          } as const;
        } catch (error) {
          return {
            _tag: "Failed",
            error: walletError(error, "cashuTokenUpdateFailed"),
          } as const;
        }
      }),
    recoverTokens,
    returnToWallet: update(lifecycle.returnToWallet),
    sendIssuedToken,
  };
};

/** Token issuing, checks, recovery and transfer updates over the current linkshu runtime. */
export const tokensCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(
    AsyncResult.all({
      chat: get(chatWritesAtom),
      linkshu: get(linkshuCommandsAtom),
      paymentLog: get(paymentLogAtom),
    }),
    ({ chat, linkshu, paymentLog }) =>
      makeTokensCommands({
        allowTestMints: get(allowTestMintsAtom),
        chat,
        currentNsec: get(currentNsecAtom),
        defaultMint: get(defaultMintAtom),
        isOnline: get(platformAtom).lifecycle.isOnline,
        linkshu,
        linkstr: linkstrCommands(get.registry),
        logPaymentEvent: paymentLog.logPaymentEvent,
        mintReachability: get(mintReachabilityAtom),
        ops: get(walletOpsAtom),
      }),
  ),
);
