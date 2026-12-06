import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";

/**
 * Wallet work in this JS context: a restart waits until every running wallet
 * operation settles, and no new one starts once a restart is pending. A phone
 * has one JS context; the web also takes the lock its tabs share.
 */
export const makeWalletWork = (
  restart: () => void,
  /** Hands each piece of work to whatever else it must hold back, the web's service worker update. */
  holdBack: (work: Promise<void>) => void = () => {},
  /** Takes the wallet-work lock every tab of the origin shares; resolves to its release. */
  lockAcrossTabs?: () => Promise<() => void>,
): Required<
  Pick<
    LifecyclePort,
    | "reload"
    | "deferUpdateWhile"
    | "acquireWalletWorkGuard"
    | "refuseWalletWork"
  >
> => {
  const running = new Set<Promise<void>>();
  let restarting = false;
  let refusing = false;
  const refuses = () => restarting || refusing;

  const track = (work: Promise<void>): void => {
    holdBack(work);
    running.add(work);
    const settle = () => running.delete(work);
    void work.then(settle, settle);
  };

  return {
    deferUpdateWhile: track,
    acquireWalletWorkGuard: () => {
      if (refuses()) return Promise.reject(new Error("The app is restarting"));
      const trackWork = () => {
        let release = () => {};
        track(new Promise<void>((resolve) => (release = resolve)));
        return release;
      };
      if (lockAcrossTabs === undefined) return Promise.resolve(trackWork());
      // Counted once held: work queued behind an update's exclusive lock must not hold back the reload that frees it.
      return lockAcrossTabs().then((unlock) => {
        if (refuses()) {
          unlock();
          throw new Error("The app is restarting");
        }
        const release = trackWork();
        return () => {
          release();
          unlock();
        };
      });
    },
    refuseWalletWork: () => {
      refusing = true;
      return () => {
        refusing = false;
      };
    },
    reload: () => {
      if (restarting) return;
      restarting = true;
      void (async () => {
        while (running.size > 0) await Promise.allSettled(running);
        restart();
      })();
    },
  };
};

/** Runs `fn` unless a run under `key` is already going on in this JS context. */
export const makeTabLock = (): LifecyclePort["withTabLockIfFree"] => {
  const held = new Set<string>();
  return async ({ key, fn }) => {
    if (held.has(key)) return undefined;
    held.add(key);
    try {
      return await fn();
    } finally {
      held.delete(key);
    }
  };
};
