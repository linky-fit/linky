import { useAtomMount, useAtomSet } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { Outbox } from "@linky-fit/linkstr";
import type { OutboxJobSucceeded, OutboxResult } from "@linky-fit/linkstr";
import { Effect, Stream } from "effect";
import { useEffect, useRef } from "react";
import { linkstrRuntimeAtom } from "./runtime";

/** An object (not a bare function) so setting it never hits the atom
 * setter's updater-form interpretation of function values. */
export interface OutboxResultsHandler {
  /** Persist the terminal; the job is acked only after this resolves. */
  readonly onResult: (result: OutboxResult) => Promise<void>;
  /** A succeeded job again, with its complete receipt, once every relay answered. */
  readonly onFinished?: ((job: OutboxJobSucceeded) => void) | undefined;
}

/** Null leaves the results stream unconsumed; register exactly one handler. */
export const outboxResultsHandlerAtom = Atom.make<OutboxResultsHandler | null>(
  null,
);

/**
 * While mounted (and a handler is registered), consumes the single-consumer
 * outbox results stream: each terminal runs through `onResult` and is acked
 * only after it resolves. A rejection skips the ack, so the terminal
 * re-delivers when the outbox is next rebuilt.
 */
export const outboxResultsAtom = linkstrRuntimeAtom.atom((get) => {
  const handler = get(outboxResultsHandlerAtom);
  if (handler === null) return Stream.empty;
  return Stream.unwrap(
    Effect.map(Outbox, (outbox) =>
      Stream.merge(
        Stream.mapEffect(outbox.results, (result) =>
          Effect.tryPromise(() => handler.onResult(result)).pipe(
            Effect.andThen(outbox.ack(result.jobId)),
            Effect.catch(() => Effect.void),
            Effect.as(result),
          ),
        ),
        Stream.tap(outbox.finished, (job) =>
          Effect.sync(() => handler.onFinished?.(job)),
        ),
      ),
    ),
  );
});

/** Subscribes the outbox results stream for the component's lifetime. */
export const useOutboxResults = (
  onResult: OutboxResultsHandler["onResult"],
  onFinished?: OutboxResultsHandler["onFinished"],
): void => {
  const latest = useRef({ onResult, onFinished });
  useEffect(() => {
    latest.current = { onResult, onFinished };
  });
  const setHandler = useAtomSet(outboxResultsHandlerAtom);
  useAtomMount(outboxResultsAtom);
  useEffect(() => {
    setHandler({
      onResult: (result) => latest.current.onResult(result),
      onFinished: (job) => latest.current.onFinished?.(job),
    });
    return () => {
      setHandler(null);
    };
  }, [setHandler]);
};
