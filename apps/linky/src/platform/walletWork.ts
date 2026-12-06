import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";

/**
 * Wallet work in this JS context: a restart waits until every running wallet
 * operation settles, and no new one starts once a restart is pending or new
 * work is refused. Work enters through `acquireWalletWorkGuard`, its
 * admission; a step inside it takes `continueWalletWork`, which is granted
 * while admitted work runs. A phone has one JS context; the web also takes
 * the lock its tabs share.
 */
export const makeWalletWork = (
  restart: () => void,
  /** Hands each piece of work to whatever else it must hold back, the web's service worker update. */
  holdBack: (work: Promise<void>) => void = () => {},
  /** Takes the wallet-work lock every tab of the origin shares for new work; resolves to its release. */
  lockAcrossTabs?: () => Promise<() => void>,
  /** Takes that lock again for a step of work that already holds it. */
  relockAcrossTabs: (() => Promise<() => void>) | undefined = lockAcrossTabs,
): Required<
  Pick<
    LifecyclePort,
    | "reload"
    | "deferUpdateWhile"
    | "acquireWalletWorkGuard"
    | "continueWalletWork"
    | "refuseWalletWork"
  >
> => {
  const running = new Set<Promise<void>>();
  const admitted = new Set<Promise<void>>();
  let restarting = false;
  let refusing = false;
  const refuses = () => restarting || refusing;

  const track = (work: Promise<void>): void => {
    holdBack(work);
    running.add(work);
    const settle = () => running.delete(work);
    void work.then(settle, settle);
  };

  const guard = (
    lock: (() => Promise<() => void>) | undefined,
    refused: () => boolean,
    admission: boolean,
  ): Promise<() => void> => {
    if (refused()) return Promise.reject(new Error("The app is restarting"));
    const trackWork = () => {
      let release = () => {};
      const work = new Promise<void>((resolve) => (release = resolve));
      track(work);
      if (admission) {
        admitted.add(work);
        const settle = () => admitted.delete(work);
        void work.then(settle, settle);
      }
      return release;
    };
    if (lock === undefined) return Promise.resolve(trackWork());
    // Counted once held: work queued behind an update's exclusive lock must not hold back the reload that frees it.
    return lock().then((unlock) => {
      if (refused()) {
        unlock();
        throw new Error("The app is restarting");
      }
      const release = trackWork();
      return () => {
        release();
        unlock();
      };
    });
  };
  const admit = () => guard(lockAcrossTabs, refuses, true);

  return {
    deferUpdateWhile: track,
    acquireWalletWorkGuard: admit,
    continueWalletWork: () =>
      admitted.size > 0 ? guard(relockAcrossTabs, () => false, false) : admit(),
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
