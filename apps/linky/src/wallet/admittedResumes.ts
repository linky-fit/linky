import { useAtomValue } from "@linky-fit/linkstr-react";
import { holdingWalletWork } from "@linky-fit/linky-core/platform/holdingWalletWork";
import type { LinkshuCommands } from "@linky-fit/linky-core/state/linkshu/commands";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { useMemo } from "react";

/**
 * The passes that finish wallet work an earlier session left, each admitted
 * as new wallet work: none starts once new work is refused, and one that
 * started takes every lease it needs until it settles.
 */
export const useAdmittedResumes = (commands: LinkshuCommands | null) => {
  const { lifecycle } = useAtomValue(platformAtom);
  return useMemo(
    () =>
      commands === null
        ? null
        : {
            melts: () =>
              holdingWalletWork(lifecycle, commands.resumePendingCashuMelts),
            topups: () =>
              holdingWalletWork(lifecycle, commands.resumePendingCashuTopups),
            autoswapClaims: () =>
              holdingWalletWork(
                lifecycle,
                commands.resumePendingCashuAutoswapClaims,
              ),
          },
    [commands, lifecycle],
  );
};
