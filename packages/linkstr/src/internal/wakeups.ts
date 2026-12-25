import { Duration, Effect, Latch, Queue } from "effect";
import type { Scope } from "effect";

/** Calls `wake` whenever the network may have changed; returns the unsubscribe. */
export type SubscribeWakeups = (wake: () => void) => () => void;

// Longer than a dead socket takes to be given up, so its subscriptions retry at once.
const WOKEN_FOR = Duration.seconds(12);
const REST = Duration.seconds(18);

/**
 * An effect that completes while the last wakeup is recent. Wakeups during a
 * recent one or the rest after it count as one, taken when the rest ends, so
 * a flapping network cannot turn each of its changes into a reconnect.
 */
export const acquireWoken = (
  subscribe: SubscribeWakeups,
  onWake: () => void,
): Effect.Effect<Effect.Effect<void>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const wakeups = yield* Queue.sliding<void>(1);
    const woken = yield* Latch.make(false);
    yield* Effect.acquireRelease(
      Effect.sync(() =>
        subscribe(() => {
          Queue.offerUnsafe(wakeups, undefined);
        }),
      ),
      (unsubscribe) => Effect.sync(unsubscribe),
    );
    yield* Queue.take(wakeups).pipe(
      Effect.andThen(Effect.sync(onWake)),
      Effect.andThen(woken.open),
      Effect.andThen(Effect.sleep(WOKEN_FOR)),
      Effect.andThen(woken.close),
      Effect.andThen(Effect.sleep(REST)),
      Effect.forever,
      Effect.forkScoped,
    );
    return woken.await;
  });

/** Sleeps `delay`, or only `atLeast` when the app was just woken. */
export const sleepUnlessWoken = (
  woken: Effect.Effect<void> | undefined,
  delay: Duration.Duration,
  atLeast: Duration.Duration,
): Effect.Effect<void> =>
  Effect.race(
    Effect.sleep(delay),
    Effect.andThen(Effect.sleep(atLeast), woken ?? Effect.never),
  );
