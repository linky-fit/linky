import * as L from "@linky-fit/linkshu";
import { Result } from "effect";
import { visibleWalletBalances } from "../../lib/testMintGate";
import { normalizeMintUrl, toMintUrl } from "../../utils/mint";
import { linkshuCommandsAtom, type LinkshuCommands } from "../linkshu/commands";
import { mapAsync2, platformAtom, tag } from "../platform";
import { allowTestMintsAtom } from "../session/settings";
import { defaultMintAtom } from "./defaultMint";
import {
  runExclusiveOrBusy as runExcl,
  walletOpsAtom,
  type WalletOps,
} from "./opQueue";
import { ownerStorageAtom } from "./ownerStorage";
import { describeCashuError as errOf } from "./paymentLog";
export interface MintMove {
  readonly sourceMint: string;
  readonly targetMint: string;
  readonly amountSat?: number;
}
export interface ConfirmedMintMove extends MintMove {
  readonly sourceBalance: number;
  readonly maxFromSource: number;
  readonly sweep?: boolean;
  readonly targetBalance?: number;
}
type MoveOutcome =
  | { readonly _tag: "Moved"; readonly receipt: L.AutoswapReceipt }
  | { readonly _tag: "ClaimPending" | "Unavailable" | "Busy" }
  | { readonly _tag: "Failed"; readonly detail: string };
export type MoveConfirmedMintFundsOutcome =
  | MoveOutcome
  | { readonly _tag: "Changed"; readonly balances: L.WalletBalances };
export type EstimateMintMoveOutcome =
  | { readonly _tag: "Estimated"; readonly estimate: L.AutoswapEstimate }
  | { readonly _tag: "Insufficient" | "Failed"; readonly detail: string }
  | { readonly _tag: "Unavailable" };
type MoveOpts = { readonly onStarted?: () => void };
export const planDefaultMintMove = (
  perMint: readonly { readonly mint: string; readonly amount: number }[],
  defaultMint: string | null,
  mainMintUrl: string,
): L.MintMovePlan | null => {
  const toMint = toMintUrl(defaultMint ?? mainMintUrl);
  if (toMint === null) return null;
  const bal = new Map<L.MintUrl, number>();
  for (const { amount, mint } of perMint) {
    const k = toMintUrl(mint);
    if (k !== null) bal.set(k, (bal.get(k) ?? 0) + amount);
  }
  return L.planMintMove({
    toMint,
    balances: Array.from(bal, ([mint, amount]) => ({ mint, amount })),
  });
};
const isStillConfirmable = (
  m: ConfirmedMintMove,
  cur: L.WalletBalances,
  defaultMint: string | null,
  mainMintUrl: string,
) => {
  const bal = cur.perMint
    .filter((e) => normalizeMintUrl(e.mint) === normalizeMintUrl(m.sourceMint))
    .reduce((s, e) => s + e.amount, 0);
  const fits =
    m.maxFromSource >= m.sourceBalance
      ? bal === m.sourceBalance
      : bal >= (m.sweep === true ? m.sourceBalance : m.maxFromSource);
  if (!fits) return false;
  if (m.targetBalance === undefined) return true;
  const p = planDefaultMintMove(cur.perMint, defaultMint, mainMintUrl);
  return (
    p !== null &&
    p.fromMint === toMintUrl(m.sourceMint) &&
    p.toMint === toMintUrl(m.targetMint) &&
    p.sourceBalance === m.sourceBalance &&
    p.targetBalance === m.targetBalance
  );
};
export const makeMoveFundsCommands = (
  d: Readonly<{
    allowTestMints: boolean;
    defaultMint: string | null;
    mainMintUrl: string;
    linkshu: Pick<
      LinkshuCommands,
      | "autoswapCashu"
      | "estimateAutoswapCashu"
      | "readWalletBalances"
      | "resolveAutoswapSource"
    >;
    ops: Pick<WalletOps, "runExclusiveTask">;
    rememberSeenMint: (mint: string) => void;
  }>,
) => {
  const { linkshu: ls, ops } = d;
  const visBal = async () =>
    visibleWalletBalances(await ls.readWalletBalances(), d.allowTestMints);
  const claimAttempt = async (
    move: MintMove & { readonly maxFromSourceSat?: number },
  ) => {
    try {
      d.rememberSeenMint(move.targetMint);
      const o = await ls.autoswapCashu(move);
      if (Result.isSuccess(o))
        return { _tag: "Moved", receipt: o.success } as const;
      const e = o.failure;
      if (
        e._tag === "PaymentFailed" &&
        normalizeMintUrl(e.mint) === normalizeMintUrl(move.targetMint)
      )
        return tag("ClaimPending");
      const detail = errOf(e);
      return e._tag === "InsufficientFunds" || e._tag === "MaxTotalExceeded"
        ? ({ _tag: "Insufficient", detail } as const)
        : ({ _tag: "Failed", detail } as const);
    } catch (e) {
      return { _tag: "Failed", detail: errOf(e) } as const;
    }
  };
  const claim = async (m: MintMove) => {
    const o = await claimAttempt(m);
    return o._tag === "Insufficient"
      ? ({ _tag: "Failed", detail: o.detail } as const)
      : o;
  };
  const resolveSrc = async (mint: string) => {
    try {
      return Result.succeed(await ls.resolveAutoswapSource(mint));
    } catch (e) {
      return Result.fail({ _tag: "Failed", detail: errOf(e) } as const);
    }
  };
  return {
    estimateMintMove: async (
      move: MintMove,
      opts?: { readonly exact?: boolean },
    ): Promise<EstimateMintMoveOutcome> => {
      try {
        const o = await ls.estimateAutoswapCashu({
          ...move,
          ...opts,
          sourceMint: await ls.resolveAutoswapSource(move.sourceMint),
        });
        if (Result.isSuccess(o))
          return { _tag: "Estimated", estimate: o.success };
        return {
          _tag:
            o.failure._tag === "InsufficientFunds" ? "Insufficient" : "Failed",
          detail: errOf(o.failure),
        };
      } catch (e) {
        return { _tag: "Failed", detail: errOf(e) };
      }
    },
    moveMintFunds: (move: MintMove, opts?: MoveOpts): Promise<MoveOutcome> =>
      runExcl(ops, () => (opts?.onStarted?.(), claim(move))),
    moveConfirmedMintFunds: (
      move: ConfirmedMintMove,
      opts?: MoveOpts,
    ): Promise<MoveConfirmedMintFundsOutcome> =>
      runExcl(ops, async () => {
        const cur = await visBal();
        if (!isStillConfirmable(move, cur, d.defaultMint, d.mainMintUrl))
          return { _tag: "Changed", balances: cur } as const;
        opts?.onStarted?.();
        const src = await resolveSrc(move.sourceMint);
        if (Result.isFailure(src)) return src.failure;
        const o = await claimAttempt({
          sourceMint: src.success,
          targetMint: move.targetMint,
          maxFromSourceSat: move.maxFromSource,
          ...(move.amountSat === undefined
            ? {}
            : { amountSat: move.amountSat }),
        });
        return o._tag === "Insufficient"
          ? ({ _tag: "Changed", balances: await visBal() } as const)
          : o;
      }),
    meltToDefaultMint: async (opts?: MoveOpts) => {
      const targetMint = normalizeMintUrl(d.defaultMint ?? d.mainMintUrl);
      if (!targetMint) return tag("InvalidTarget");
      const plan = planDefaultMintMove(
        (await visBal()).perMint,
        d.defaultMint,
        d.mainMintUrl,
      );
      if (plan === null) return tag("Unavailable");
      return runExcl(ops, async () => {
        opts?.onStarted?.();
        const src = await resolveSrc(plan.fromMint);
        if (Result.isFailure(src)) return src.failure;
        const o = await claim({ sourceMint: src.success, targetMint });
        return o._tag === "Moved"
          ? ({
              _tag: "Moved",
              movedAmount: o.receipt.movedAmount,
              targetMint,
            } as const)
          : o._tag === "ClaimPending"
            ? ({ _tag: "ClaimPending", amount: plan.sourceBalance } as const)
            : o;
      });
    },
  };
};
export const moveFundsCommandsAtom = mapAsync2(
  linkshuCommandsAtom,
  ownerStorageAtom,
  (linkshu, storage, get) =>
    makeMoveFundsCommands({
      allowTestMints: get(allowTestMintsAtom),
      defaultMint: get(defaultMintAtom),
      linkshu,
      mainMintUrl: get(platformAtom).config.mainMintUrl,
      ops: get(walletOpsAtom),
      rememberSeenMint: storage.rememberSeenMint,
    }),
);
