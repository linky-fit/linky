// Legacy migration; removal gate in linky-core/src/react/migrations/AGENTS.md
import { useAtomValue } from "@linky-fit/linkstr-react";
import { drainLegacyAcceptedCashuToken } from "@linky-fit/linky-core/lib/legacyAcceptedTokenDrain";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useEffect } from "react";
import { useLinkshuCommands } from "./useLinkshuCommands";

/** Receives the token a pre-cutover Vite release left in `linky.lastAcceptedCashuToken.v1`, once the wallet can. */
export const useLegacyAcceptedTokenDrain = (): void => {
  const { kv } = useAtomValue(platformAtom);
  const receiveCashuToken = useLinkshuCommands()?.receiveCashuToken ?? null;
  useEffect(() => {
    if (receiveCashuToken === null) return;
    void drainLegacyAcceptedCashuToken(kv, receiveCashuToken);
  }, [kv, receiveCashuToken]);
};
