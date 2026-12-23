import {
  planMintMove,
  type AutoswapEstimate,
  type AutoswapReceipt,
  type MintMovePlan,
  type MintUrl,
  type OperationId,
  type ProofId,
  type WalletBalances,
} from "@linky-fit/linkshu";
import { Option, Result } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { normalizeMintUrl, toMintUrl } from "../../utils/mint";
import type { LocalizedError } from "../../utils/localizedError";
import { walletError } from "../../lib/walletError";
import { visibleWalletBalances } from "../../lib/testMintGate";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import { allowTestMintsAtom } from "../session/settings";
import { trustedMintsAtom, type ReviewToken } from "./mintTrust";
import { defaultMintAtom } from "./defaultMint";
import { walletOpsAtom, type WalletOps } from "./opQueue";
import { ownerStorageAtom } from "./ownerStorage";

export interface MintMove {
  readonly sourceOperationId?: OperationId;
  readonly sourceProofIds?: ReadonlyArray<ProofId>;
  readonly sourceMint: string;
  readonly targetMint: string;
  /** What arrives at the target mint; absent sweeps the whole balance. */
  readonly amountSat?: number;
}

/** A move as the user saw and confirmed it. */
export interface ConfirmedMintMove extends MintMove {
  /** The source balance on screen. */
  readonly sourceBalance: number;
  /**
   * The most the source may give, as shown. A move allowed all of
   * `sourceBalance` runs only while the balance is still exactly that.
   */
  readonly maxFromSource: number;
  /**
   * Set when the user confirmed a sweep, shown what it leaves at the source:
   * it runs only while the source still holds `sourceBalance`.
   */
  readonly sweep?: boolean;
  /**
   * Set when a payment offered the move into the default mint: the target
   * balance on screen. That move must still be the one planned, over the
   * same two balances.
   */
  readonly targetBalance?: number;
}

export type MoveConfirmedMintFundsOutcome =
  | MoveMintFundsOutcome
  /** Balances, fees or settings changed since the user confirmed; nothing moved, ask again over `balances`. */
  | { readonly _tag: "Changed"; readonly balances: WalletBalances };

export type EstimateMintMoveOutcome =
  | { readonly _tag: "Estimated"; readonly estimate: AutoswapEstimate }
  /** The source cannot pay the move and its fees. */
  | { readonly _tag: "Insufficient"; readonly error: LocalizedError }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Failed"; readonly error: LocalizedError };

export type MoveMintFundsOutcome =
  | { readonly _tag: "Moved"; readonly receipt: AutoswapReceipt }
  /** The move is still settling. Recovery follows the persisted operation. */
  | { readonly _tag: "ClaimPending" }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Busy" }
  | { readonly _tag: "Failed"; readonly error: LocalizedError };

export type MeltToDefaultMintOutcome =
  | {
      readonly _tag: "Moved";
      readonly movedAmount: number;
      readonly targetMint: string;
    }
  | { readonly _tag: "ClaimPending"; readonly amount: number }
  | { readonly _tag: "InvalidTarget" }
  | { readonly _tag: "Unavailable" }
  | { readonly _tag: "Busy" }
  | { readonly _tag: "Failed"; readonly error: LocalizedError };

export interface EstimateOptions {
  /**
   * Price by linkshu's exact rules, as a confirmed move held to the
   * estimate's `totalFromSource` needs. Omitted: the default estimate, for a
   * move without that limit.
   */
  readonly exact?: boolean;
}

interface MoveOptions {
  /** Runs once the wallet queue admitted the move, before any mint call. */
  readonly onStarted?: () => void;
}

export type ReceiptSwapOutcome =
  | MoveMintFundsOutcome
  | { readonly _tag: "Insufficient"; readonly error: LocalizedError };

export interface MoveFundsCommands {
  readonly swapReceipt: (
    receipt: ReviewToken,
    targetMint: string,
    stillAllowed: () => Promise<boolean>,
  ) => Promise<ReceiptSwapOutcome>;
  /** Prices a move; the estimate's `sourceMint` is the spelling a following move must use. */
  readonly estimateMintMove: (
    move: MintMove,
    options?: EstimateOptions,
  ) => Promise<EstimateMintMoveOutcome>;
  /** Moves from `move.sourceMint` as given, the spelling its estimate priced. */
  readonly moveMintFunds: (
    move: MintMove,
    options?: MoveOptions,
  ) => Promise<MoveMintFundsOutcome>;
  /**
   * Moves exactly the confirmed source, target and amount, or nothing and
   * `Changed` once current balances and settings no longer allow or need it.
   */
  readonly moveConfirmedMintFunds: (
    move: ConfirmedMintMove,
    options?: MoveOptions,
  ) => Promise<MoveConfirmedMintFundsOutcome>;
  /** Sweeps the largest other mint into the default mint, on the user's confirmation. */
  readonly meltToDefaultMint: (
    options?: MoveOptions,
  ) => Promise<MeltToDefaultMintOutcome>;
}

/**
 * The move that sweeps the largest other mint into the default mint, over
 * balances keyed by the app's mint spelling.
 */
export const planDefaultMintMove = (
  perMint: ReadonlyArray<{ readonly mint: string; readonly amount: number }>,
  defaultMint: string | null,
): MintMovePlan | null => {
  const toMint = toMintUrl(defaultMint);
  if (toMint === null) return null;
  const balances = new Map<MintUrl, number>();
  for (const { amount, mint } of perMint) {
    const key = toMintUrl(mint);
    if (key !== null) balances.set(key, (balances.get(key) ?? 0) + amount);
  }
  return planMintMove({
    toMint,
    balances: Array.from(balances, ([mint, amount]) => ({ mint, amount })),
  });
};

const balanceAt = (balances: WalletBalances, mint: string): number =>
  balances.perMint
    .filter((entry) => normalizeMintUrl(entry.mint) === normalizeMintUrl(mint))
    .reduce((sum, entry) => sum + entry.amount, 0);

/** Whether `current` balances and the default mint still allow and call for the confirmed move. */
export const isStillConfirmable = (
  move: ConfirmedMintMove,
  current: WalletBalances,
  defaultMint: string | null,
): boolean => {
  const balance = balanceAt(current, move.sourceMint);
  if (move.sourceProofIds)
    return (
      balance >= move.maxFromSource && move.maxFromSource <= move.sourceBalance
    );
  const fits =
    move.maxFromSource >= move.sourceBalance
      ? balance === move.sourceBalance
      : balance >=
        (move.sweep === true ? move.sourceBalance : move.maxFromSource);
  if (!fits) return false;
  if (move.targetBalance === undefined) return true;
  const plan = planDefaultMintMove(current.perMint, defaultMint);
  return (
    plan !== null &&
    plan.fromMint === toMintUrl(move.sourceMint) &&
    plan.toMint === toMintUrl(move.targetMint) &&
    plan.sourceBalance === move.sourceBalance &&
    plan.targetBalance === move.targetBalance
  );
};

export const makeMoveFundsCommands = ({
  allowTestMints,
  defaultMint,
  linkshu,
  ops,
  rememberSeenMint,
  trustsMint,
}: {
  readonly trustsMint: (mint: string) => boolean;
  readonly allowTestMints: boolean;
  readonly defaultMint: string | null;
  readonly linkshu: Pick<
    LinkshuCommands,
    | "autoswapCashu"
    | "estimateAutoswapCashu"
    | "readWalletBalances"
    | "resolveAutoswapSource"
  >;
  readonly ops: Pick<WalletOps, "runExclusiveTask" | "runQueuedTask">;
  readonly rememberSeenMint: (mint: string) => void;
}): MoveFundsCommands => {
  /**
   * `PaymentFailed` at the target means the melt paid and only the claim is
   * left; `InsufficientFunds` and `MaxTotalExceeded` moved nothing.
   */
  const claimAttempt = async (
    move: MintMove & { readonly maxFromSourceSat?: number },
  ): Promise<
    | { readonly _tag: "Moved"; readonly receipt: AutoswapReceipt }
    | { readonly _tag: "ClaimPending" }
    | { readonly _tag: "Insufficient"; readonly error: LocalizedError }
    | { readonly _tag: "Failed"; readonly error: LocalizedError }
  > => {
    try {
      rememberSeenMint(move.targetMint);
      const outcome = await linkshu.autoswapCashu(move);
      if (Result.isSuccess(outcome))
        return { _tag: "Moved", receipt: outcome.success };
      const error = outcome.failure;
      if (
        (move.sourceProofIds && error._tag === "PaymentPending") ||
        (error._tag === "PaymentFailed" &&
          normalizeMintUrl(error.mint) === normalizeMintUrl(move.targetMint))
      )
        return { _tag: "ClaimPending" };
      if (
        error._tag === "InsufficientFunds" ||
        error._tag === "MaxTotalExceeded"
      )
        return {
          _tag: "Insufficient",
          error: walletError(error, "mintMoveFailed"),
        };
      return { _tag: "Failed", error: walletError(error, "mintMoveFailed") };
    } catch (error) {
      return { _tag: "Failed", error: walletError(error, "mintMoveFailed") };
    }
  };

  const claim = async (move: MintMove) => {
    const outcome = await claimAttempt(move);
    return outcome._tag === "Insufficient"
      ? ({ _tag: "Failed", error: outcome.error } as const)
      : outcome;
  };

  return {
    swapReceipt: (receipt, targetMint, stillAllowed) =>
      ops.runQueuedTask(async (): Promise<ReceiptSwapOutcome> => {
        if (
          receipt.unit !== "sat" ||
          receipt.amount <= 0 ||
          !receipt.proofIds.length ||
          receipt.mint === targetMint ||
          !(await stillAllowed()) ||
          trustsMint(receipt.mint) ||
          !trustsMint(targetMint)
        )
          return { _tag: "Unavailable" };
        return claimAttempt({
          sourceMint: receipt.mint,
          ...(receipt.id ? { sourceOperationId: receipt.id } : {}),
          sourceProofIds: receipt.proofIds,
          maxFromSourceSat: receipt.amount,
          targetMint,
        });
      }),
    estimateMintMove: async (move, options) => {
      try {
        const outcome = await linkshu.estimateAutoswapCashu({
          ...move,
          ...options,
          sourceMint: move.sourceProofIds
            ? move.sourceMint
            : await linkshu.resolveAutoswapSource(move.sourceMint),
        });
        if (Result.isSuccess(outcome))
          return { _tag: "Estimated", estimate: outcome.success };
        return {
          _tag:
            outcome.failure._tag === "InsufficientFunds"
              ? "Insufficient"
              : "Failed",
          error: walletError(outcome.failure, "mintMoveEstimateFailed"),
        };
      } catch (error) {
        return {
          _tag: "Failed",
          error: walletError(error, "mintMoveEstimateFailed"),
        };
      }
    },
    moveMintFunds: async (move, options) => {
      const moved = await ops.runExclusiveTask(() => {
        options?.onStarted?.();
        return claim(move);
      });
      return Option.getOrElse(moved, () => ({ _tag: "Busy" }) as const);
    },
    moveConfirmedMintFunds: async (move, options) => {
      const visibleBalances = async () =>
        visibleWalletBalances(
          await linkshu.readWalletBalances({
            includeUntrusted: move.targetBalance === undefined,
          }),
          allowTestMints,
        );
      const moved = await ops.runExclusiveTask(
        async (): Promise<MoveConfirmedMintFundsOutcome> => {
          const current = await visibleBalances();
          if (move.sourceProofIds && !trustsMint(move.targetMint))
            return { _tag: "Unavailable" };
          if (!isStillConfirmable(move, current, defaultMint))
            return { _tag: "Changed", balances: current };
          options?.onStarted?.();
          let sourceMint: string;
          try {
            sourceMint = move.sourceProofIds
              ? move.sourceMint
              : await linkshu.resolveAutoswapSource(move.sourceMint);
          } catch (error) {
            return {
              _tag: "Failed",
              error: walletError(error, "mintMoveFailed"),
            };
          }
          const outcome = await claimAttempt({
            sourceMint,
            targetMint: move.targetMint,
            ...(move.sourceProofIds
              ? { sourceProofIds: move.sourceProofIds }
              : {}),
            maxFromSourceSat: move.maxFromSource,
            ...(move.amountSat === undefined
              ? {}
              : { amountSat: move.amountSat }),
          });
          return outcome._tag === "Insufficient"
            ? { _tag: "Changed", balances: await visibleBalances() }
            : outcome;
        },
      );
      return Option.getOrElse(moved, () => ({ _tag: "Busy" }) as const);
    },
    meltToDefaultMint: async (options) => {
      const targetMint = normalizeMintUrl(defaultMint);
      if (!targetMint) return { _tag: "InvalidTarget" };
      const balances = visibleWalletBalances(
        await linkshu.readWalletBalances(),
        allowTestMints,
      );
      const plan = planDefaultMintMove(balances.perMint, defaultMint);
      if (plan === null) return { _tag: "Unavailable" };
      const melted = await ops.runExclusiveTask(
        async (): Promise<MeltToDefaultMintOutcome> => {
          options?.onStarted?.();
          let sourceMint: string;
          try {
            sourceMint = await linkshu.resolveAutoswapSource(plan.fromMint);
          } catch (error) {
            return {
              _tag: "Failed",
              error: walletError(error, "mintMoveFailed"),
            };
          }
          const outcome = await claim({ sourceMint, targetMint });
          switch (outcome._tag) {
            case "Moved":
              return {
                _tag: "Moved",
                movedAmount: outcome.receipt.movedAmount,
                targetMint,
              };
            case "ClaimPending":
              return { _tag: "ClaimPending", amount: plan.sourceBalance };
            case "Failed":
              return outcome;
          }
        },
      );
      return Option.getOrElse(melted, () => ({ _tag: "Busy" }) as const);
    },
  };
};

/** Moving funds between mints over the current linkshu runtime. */
export const moveFundsCommandsAtom = Atom.readable((get) =>
  AsyncResult.map(
    AsyncResult.all({
      linkshu: get(linkshuCommandsAtom),
      storage: get(ownerStorageAtom),
    }),
    ({ linkshu, storage }) =>
      makeMoveFundsCommands({
        allowTestMints: get(allowTestMintsAtom),
        defaultMint: get(defaultMintAtom),
        linkshu,
        ops: get(walletOpsAtom),
        rememberSeenMint: storage.rememberSeenMint,
        trustsMint: (mint) => get.registry.get(trustedMintsAtom).includes(mint),
      }),
  ),
);
