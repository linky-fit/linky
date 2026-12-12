import type { MintUrl } from "@linky-fit/linkshu";
import { Array as Arr, Order } from "effect";
import { nowSeconds } from "../../utils/time";
import { keepRead, logApp } from "../platform";
const FORGET_AFTER_SEC = 300;
export interface MintReachability {
  readonly markUnreachable: (mint: MintUrl) => void;
  readonly markReachable: (mint: MintUrl) => void;
  readonly isUnreachable: (mint: MintUrl) => boolean;
  readonly rank: (
    mints: Arr.NonEmptyReadonlyArray<MintUrl>,
  ) => Arr.NonEmptyReadonlyArray<MintUrl>;
}
export const makeMintReachability = (now = nowSeconds): MintReachability => {
  const failedAt = new Map<MintUrl, number>();
  const isUnreachable = (m: MintUrl) => {
    const at = failedAt.get(m);
    return at !== undefined && now() - at < FORGET_AFTER_SEC;
  };
  return {
    markUnreachable: (m) => void failedAt.set(m, now()),
    markReachable: (m) => void failedAt.delete(m),
    isUnreachable,
    rank: (ms) => Arr.sort(ms, Order.mapInput(Order.Boolean, isUnreachable)),
  };
};
export const mintReachabilityAtom = keepRead(() => makeMintReachability());
export const attemptAtMints = async <A>(
  mints: Arr.NonEmptyReadonlyArray<MintUrl>,
  reachability: MintReachability,
  isOnline: () => boolean,
  attempt: (mint: MintUrl) => Promise<A>,
  unreachable: (outcome: A) => boolean,
): Promise<{ readonly mint: MintUrl; readonly outcome: A }> => {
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
    logApp(
      "cashu.mintUnreachableSkipped",
      `${mint} did not answer; trying ${next}`,
      {
        mint,
        next,
      },
    );
    mint = next;
    rest = others;
  }
};
