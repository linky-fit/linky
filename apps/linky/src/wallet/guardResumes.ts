import type {
  CashuTopupHandle,
  LinkshuCommands,
} from "@linky-fit/linky-core/state/linkshu/commands";
import { Result } from "effect";

export type GuardedCommands = Pick<
  LinkshuCommands,
  | "resumePendingCashuAutoswapClaims"
  | "resumePendingCashuTopups"
  | "startCashuTopup"
>;

/**
 * The resumes the app runs each time it comes back to the foreground, made
 * safe to run while earlier work still goes on. linkshu starts a watcher for
 * every pending topup on each resume, and two watchers of one quote race to
 * mint it, so topups resume only while no watcher, from a start or an earlier
 * resume, is still running. One autoswap resume runs at a time.
 */
export const guardResumes = ({
  resumePendingCashuAutoswapClaims,
  resumePendingCashuTopups,
  startCashuTopup,
}: GuardedCommands): GuardedCommands => {
  const watchedQuoteIds = new Set<string>();
  const watch = (handle: CashuTopupHandle) => {
    const { quoteId } = handle.quote;
    watchedQuoteIds.add(quoteId);
    const unwatch = () => watchedQuoteIds.delete(quoteId);
    handle.completion.then(unwatch, unwatch);
    return handle;
  };
  let topupResume: Promise<ReadonlyArray<CashuTopupHandle>> | null = null;
  let autoswapResume: ReturnType<
    GuardedCommands["resumePendingCashuAutoswapClaims"]
  > | null = null;

  return {
    startCashuTopup: async (args) => {
      const outcome = await startCashuTopup(args);
      if (Result.isSuccess(outcome)) watch(outcome.success);
      return outcome;
    },
    resumePendingCashuTopups: () => {
      if (watchedQuoteIds.size > 0) return Promise.resolve([]);
      topupResume ??= resumePendingCashuTopups()
        .then((handles) => handles.map(watch))
        .finally(() => {
          topupResume = null;
        });
      return topupResume;
    },
    resumePendingCashuAutoswapClaims: () => {
      autoswapResume ??= resumePendingCashuAutoswapClaims().finally(() => {
        autoswapResume = null;
      });
      return autoswapResume;
    },
  };
};
