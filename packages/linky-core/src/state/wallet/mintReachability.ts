import type { MintUrl } from "@linky-fit/linkshu";
import { Array as Arr, Order, Predicate } from "effect";
import { Atom } from "effect/reactivity";
import { reportAppLog } from "../../inspector/appLog";
import { nowSeconds } from "../../utils/time";

const FORGET_AFTER_SECONDS = 5 * 60;

/** The mints that recently failed with `MintUnreachable`, so payments try the others first. */
export interface MintReachability {
  readonly markUnreachable: (mint: MintUrl) => void;
  readonly markReachable: (mint: MintUrl) => void;
  readonly isUnreachable: (mint: MintUrl) => boolean;
  /** `mints` in their order, the recently unreachable ones moved last. */
  readonly rank: (
    mints: Arr.NonEmptyReadonlyArray<MintUrl>,
  ) => Arr.NonEmptyReadonlyArray<MintUrl>;
}

export const makeMintReachability = (now = nowSeconds): MintReachability => {
  const failedAt = new Map<MintUrl, number>();
  const isUnreachable = (mint: MintUrl) => {
    const at = failedAt.get(mint);
    return at !== undefined && now() - at < FORGET_AFTER_SECONDS;
  };
  return {
    markUnreachable: (mint) => {
      failedAt.set(mint, now());
    },
    markReachable: (mint) => {
      failedAt.delete(mint);
    },
    isUnreachable,
    rank: (mints) =>
      Arr.sort(mints, Order.mapInput(Order.Boolean, isUnreachable)),
  };
};

/** The page's one record of unreachable mints, shared by every payment command. */
export const mintReachabilityAtom = Atom.keepAlive(
  Atom.readable(() => makeMintReachability()),
);

/**
 * Why a mint paid nothing, so the next one can pay instead: it did not answer
 * (`MintUnreachable`), its balance covers the amount but not the fee on top
 * (`InsufficientFunds`), or its fee would consume the whole token
 * (`AmountConsumedByFee`). None of them sent anything.
 */
export type MintRefusal = "unreachable" | "short";

export const mintRefusalOf = (error: unknown): MintRefusal | null =>
  Predicate.isTagged(error, "MintUnreachable")
    ? "unreachable"
    : Predicate.isTagged(error, "InsufficientFunds") ||
        Predicate.isTagged(error, "AmountConsumedByFee")
      ? "short"
      : null;

const SKIPPED = {
  unreachable: {
    tag: "cashu.mintUnreachableSkipped",
    reason: "did not answer",
  },
  short: {
    tag: "cashu.mintShortSkipped",
    reason: "cannot cover the payment and its fee",
  },
} as const satisfies Record<MintRefusal, object>;

export interface AttemptAtMintsArgs<A> {
  readonly mints: Arr.NonEmptyReadonlyArray<MintUrl>;
  readonly attempt: (mint: MintUrl) => Promise<A>;
  /** Null when `outcome` settles the payment, paid or not. */
  readonly refusal: (outcome: A) => MintRefusal | null;
  readonly reachability: MintReachability;
  readonly isOnline: () => boolean;
}

/**
 * Runs `attempt` at `mints`, the recently unreachable ones last, until one
 * does not refuse; offline, the first refusal stands. When all refuse, an
 * unreachable mint's outcome wins over a short one's, since that mint may
 * still cover the payment, and the first short one's over a later one's.
 */
export const attemptAtMints = async <A>({
  mints,
  attempt,
  refusal,
  reachability,
  isOnline,
}: AttemptAtMintsArgs<A>): Promise<{
  readonly mint: MintUrl;
  readonly outcome: A;
}> => {
  let [mint, ...rest] = reachability.rank(mints);
  let refused: {
    readonly mint: MintUrl;
    readonly outcome: A;
    readonly why: MintRefusal;
  } | null = null;
  for (;;) {
    const outcome = await attempt(mint);
    const why = refusal(outcome);
    if (why !== "unreachable") reachability.markReachable(mint);
    if (why === null || !isOnline()) return { mint, outcome };
    if (why === "unreachable") reachability.markUnreachable(mint);
    if (refused === null || (refused.why === "short" && why === "unreachable"))
      refused = { mint, outcome, why };
    const [next, ...others] = rest;
    if (next === undefined)
      return { mint: refused.mint, outcome: refused.outcome };
    const { tag, reason } = SKIPPED[why];
    reportAppLog({
      tag,
      summary: `${mint} ${reason}; trying ${next}`,
      payload: { mint, next },
    });
    mint = next;
    rest = others;
  }
};
