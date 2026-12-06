import type { LifecyclePort } from "./ports";

/** Runs `task` as admitted wallet work, so no app update or restart cuts it short; rejects without running it while new work is refused. */
export const holdingWalletWork = async <A>(
  lifecycle: LifecyclePort,
  task: () => Promise<A>,
): Promise<A> => {
  if (lifecycle.acquireWalletWorkGuard === undefined) {
    const work = task();
    lifecycle.deferUpdateWhile(
      work.then(
        () => {},
        () => {},
      ),
    );
    return work;
  }
  const release = await lifecycle.acquireWalletWorkGuard();
  try {
    return await task();
  } finally {
    release();
  }
};
