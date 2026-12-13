import type { ProofStateSnapshot as P } from "@linky-fit/linkshu";
import { useEffect, useState } from "react";
import type { InspectCashuProofStates as Inspect } from "../../state/linkshu/commands";
import { nowSeconds } from "../../utils/time";

type Snap<T> = readonly [Inspect, readonly T[], number, readonly P[], number];
export const useTokenProofStates = <T>(
  tokens: readonly T[],
  inspect: Inspect | null,
) => {
  const [rev, setRev] = useState(0);
  const [snap, setSnap] = useState<Snap<T> | null>(null);
  const cur = snap?.[0] === inspect && snap[1] === tokens && snap[2] === rev;
  useEffect(() => {
    if (!inspect) return;
    const ac = new AbortController();
    const done = (r: readonly P[]) =>
      !ac.signal.aborted && setSnap([inspect, tokens, rev, r, nowSeconds()]);
    void inspect().then(done, () => done([]));
    return () => ac.abort();
  }, [inspect, rev, tokens]);
  return {
    reports: cur ? snap[3] : [],
    checkedAt: cur ? snap[4] : null,
    loading: inspect !== null && !cur,
    refresh: () => setRev((v) => v + 1),
  };
};
