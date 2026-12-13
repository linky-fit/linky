import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";
import { sleep } from "@linky-fit/linky-core/utils/time";

export const SIGN_OUT_WALLET_WORK_WAIT_MS = 30_000;

export const walletWorkSettlesWithin = (
  lifecycle: Pick<LifecyclePort, "walletWorkSettled">,
  ms: number,
): Promise<boolean> =>
  Promise.race([
    (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => true),
    sleep(ms).then(() => false),
  ]);

export const makeWalletWork = (
  restart: () => void,
  holdBack: (work: Promise<void>) => void = () => {},
  lockAcrossTabs?: () => Promise<() => void>,
): Required<
  Pick<
    LifecyclePort,
    | "reload"
    | "deferUpdateWhile"
    | "acquireWalletWorkGuard"
    | "walletWorkSettled"
  >
> => {
  const running = new Set<Promise<void>>();
  let restarting = false;
  const track = (work: Promise<void>) => {
    holdBack(work);
    running.add(work);
    const done = () => void running.delete(work);
    void work.then(done, done);
  };
  const settled = async () => {
    while (running.size > 0) await Promise.allSettled(running);
  };
  const trackWork = () => {
    let rel = () => {};
    track(new Promise<void>((r) => (rel = r)));
    return rel;
  };
  return {
    deferUpdateWhile: track,
    acquireWalletWorkGuard: () => {
      if (restarting) return Promise.reject(new Error("The app is restarting"));
      if (!lockAcrossTabs) return Promise.resolve(trackWork());
      return lockAcrossTabs().then((unlock) => {
        if (restarting) {
          unlock();
          throw new Error("The app is restarting");
        }
        const rel = trackWork();
        return () => {
          rel();
          unlock();
        };
      });
    },
    walletWorkSettled: settled,
    reload: () => {
      if (restarting) return;
      restarting = true;
      void settled().then(restart);
    },
  };
};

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
