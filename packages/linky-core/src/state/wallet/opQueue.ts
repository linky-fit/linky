import { Context, Effect, Option, Semaphore } from "effect";
import { keep, keepRead, platformAtom } from "../platform";
type QueuedOpts = { readonly background?: boolean };
export type RunQueuedTask = <A>(
  task: () => Promise<A>,
  options?: QueuedOpts,
) => Promise<A>;
export interface WalletOps {
  readonly runExclusive: <A, E, R>(
    op: Effect.Effect<A, E, R>,
  ) => Effect.Effect<Option.Option<A>, E, R>;
  readonly runQueued: <A, E, R>(
    op: Effect.Effect<A, E, R>,
    options?: QueuedOpts,
  ) => Effect.Effect<A, E, R>;
  readonly runExclusiveTask: <A>(
    task: () => Promise<A>,
  ) => Promise<Option.Option<A>>;
  readonly runQueuedTask: RunQueuedTask;
}
const BUSY = { _tag: "Busy" } as const;
export const runExclusiveOrBusy = async <A>(
  ops: Pick<WalletOps, "runExclusiveTask">,
  task: () => Promise<A>,
): Promise<A | typeof BUSY> =>
  Option.getOrElse(await ops.runExclusiveTask(task), () => BUSY);
export const makeWalletOps = (
  onRunningChange: (running: boolean) => void,
  deferUpdateWhile: (work: Promise<void>) => void = () => {},
  acquireWalletWorkGuard?: () => Promise<() => void>,
): WalletOps => {
  let running = 0;
  const queue = Semaphore.makeUnsafe(1);
  const enter = Effect.sync(() => {
    if (++running === 1) onRunningChange(true);
  });
  const leave = Effect.sync(() => {
    if (--running === 0) onRunningChange(false);
  });
  const tryEnter = Effect.suspend(() =>
    running > 0 ? Effect.succeed(false) : Effect.as(enter, true),
  );
  const acquireGuard: Effect.Effect<() => void> = acquireWalletWorkGuard
    ? Effect.promise(acquireWalletWorkGuard)
    : Effect.sync(() => {
        let settle = () => {};
        deferUpdateWhile(new Promise<void>((r) => (settle = r)));
        return settle;
      });
  const withGuard = <A, E, R>(eff: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      acquireGuard,
      () => eff,
      (release) => Effect.sync(release),
    );
  const runExclusive: WalletOps["runExclusive"] = (op) =>
    Effect.acquireUseRelease(
      tryEnter,
      (entered) =>
        entered ? withGuard(Effect.asSome(op)) : Effect.succeedNone,
      (entered) => (entered ? leave : Effect.void),
    );
  const runQueued: WalletOps["runQueued"] = (op, options) => {
    const guarded = withGuard(queue.withPermits(1)(op));
    return options?.background === true
      ? guarded
      : Effect.acquireUseRelease(
          enter,
          () => guarded,
          () => leave,
        );
  };
  return {
    runExclusive,
    runQueued,
    runExclusiveTask: (t) => Effect.runPromise(runExclusive(Effect.promise(t))),
    runQueuedTask: (t, o) => Effect.runPromise(runQueued(Effect.promise(t), o)),
  };
};
export const walletOpRunningAtom = keep(false);
export const walletOpsAtom = keepRead((get) => {
  const { deferUpdateWhile, acquireWalletWorkGuard } =
    get(platformAtom).lifecycle;
  return makeWalletOps(
    (r) => get.registry.set(walletOpRunningAtom, r),
    deferUpdateWhile,
    acquireWalletWorkGuard,
  );
});
export class WalletOpQueue extends Context.Service<WalletOpQueue, WalletOps>()(
  "linky/WalletOpQueue",
) {}
