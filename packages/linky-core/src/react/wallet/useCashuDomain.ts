import type { TokenTransfer } from "@linky-fit/linkshu";
import { useMemo, useRef } from "react";
import { isInterruptedReceive } from "../../lib/cashuTransfers";
import { useLatest } from "../useLatest";

export const useCashuDomain = (p: {
  cashuTransfers: readonly TokenTransfer[];
  walletLoaded: boolean;
}) => {
  const xfersRef = useLatest(p.cashuTransfers);
  const cashuTokensHydratedRef = useLatest(p.walletLoaded);
  const known = useRef(new Set<string>());
  return useMemo(() => {
    const has = (raw: string, ok: (t: TokenTransfer) => boolean) => {
      const s = raw.trim();
      if (!s) return false;
      return (
        known.current.has(s) ||
        xfersRef.current.some((t) => t.tokenText === s && ok(t))
      );
    };
    return {
      cashuTokensHydratedRef,
      rememberCashuTokenKnown: (...tokens: readonly string[]) =>
        tokens.forEach((t) => t.trim() && known.current.add(t.trim())),
      isCashuTokenStored: (raw: string) =>
        has(raw, (t) => t.kind === "send" || t.status === "done"),
      isCashuTokenKnownAny: (r: string) =>
        has(r, (t) => !isInterruptedReceive(t)),
    };
  }, [cashuTokensHydratedRef, xfersRef]);
};
