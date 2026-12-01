import type { MintUrl } from "@linky-fit/linkshu";
import { Array as Arr, Order } from "effect";
import { Atom } from "effect/reactivity";
import { reportAppLog } from "../../../devtools/inspector/appLog";
import { nowSeconds } from "../../../utils/time";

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

export interface AttemptAtMintsArgs<A> {
  readonly mints: Arr.NonEmptyReadonlyArray<MintUrl>;
  readonly attempt: (mint: MintUrl) => Promise<A>;
  /** Whether `outcome` is the mint's `MintUnreachable`. */
  readonly unreachable: (outcome: A) => boolean;
  readonly reachability: MintReachability;
  readonly isOnline: () => boolean;
}

/**
 * Runs `attempt` at `mints`, the recently unreachable ones last, until a mint
 * answers. A `MintUnreachable` attempt changed no proof, so the next mint can
 * pay instead; offline, the first failure stands.
 */
export const attemptAtMints = async <A>({
  mints,
  attempt,
  unreachable,
  reachability,
  isOnline,
}: AttemptAtMintsArgs<A>): Promise<{
  readonly mint: MintUrl;
  readonly outcome: A;
}> => {
  let [mint, ...rest] = reachability.rank(mints);
  for (;;) {
    const outcome = await attempt(mint);
    if (!unreachable(outcome)) {
      reachability.markReachable(mint);
      return { mint, outcome };
    }
    if (!isOnline()) return { mint, outcome };
    reachability.markUnreachable(mint);
    const [next, ...others] = rest;
    if (next === undefined) return { mint, outcome };
    reportAppLog({
      tag: "cashu.mintUnreachableSkipped",
      summary: `${mint} did not answer; trying ${next}`,
      payload: { mint, next },
    });
    mint = next;
    rest = others;
  }
};
