import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";

/**
 * Wallet work in this JS context: a restart waits until every running wallet
 * operation settles, and no new one starts once a restart is pending. One JS
 * context has no other tabs to coordinate with.
 */
export const makeWalletWork = (
  restart: () => void,
  /** Hands each piece of work to whatever else it must hold back, the web's service worker update. */
  holdBack: (work: Promise<void>) => void = () => {},
): Required<
  Pick<LifecyclePort, "reload" | "deferUpdateWhile" | "acquireWalletWorkGuard">
> => {
  const running = new Set<Promise<void>>();
  let restarting = false;

  const track = (work: Promise<void>): void => {
    holdBack(work);
    running.add(work);
    const settle = () => running.delete(work);
    void work.then(settle, settle);
  };

  return {
    deferUpdateWhile: track,
    acquireWalletWorkGuard: () => {
      if (restarting) return Promise.reject(new Error("The app is restarting"));
      let release = () => {};
      track(new Promise<void>((resolve) => (release = resolve)));
      return Promise.resolve(release);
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
