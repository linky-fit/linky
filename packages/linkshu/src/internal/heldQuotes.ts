import { Effect } from "effect";
import type { QuoteRecord, QuoteRecordStore } from "./quoteRecords";

type QuoteKey = Pick<QuoteRecord, "mint" | "quoteId">;

/**
 * The quotes one service instance is working on, by mint and quote id. A
 * flow holds a quote for as long as one of its fibers works on it, so a
 * resume leaves it alone instead of racing that fiber to the mint.
 */
export interface HeldQuotes {
  /** Holds the quote; false when it is held already. */
  readonly hold: (quote: QuoteKey) => boolean;
  readonly release: (quote: QuoteKey) => Effect.Effect<void>;
  /** Runs `work` holding the quote, or `whenHeld` when it is held already. */
  readonly holding: <A, E, R>(
    quote: QuoteKey,
    work: Effect.Effect<A, E, R>,
    whenHeld: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  /**
   * Holds every pending record nobody holds and returns those still pending
   * once held: a holder that settled one during the first read released it
   * only after that write. Run it uninterruptibly and hand every returned
   * record to something that releases it.
   */
  readonly holdPending: <R extends QuoteRecord>(
    records: QuoteRecordStore<R>,
  ) => Effect.Effect<ReadonlyArray<R>>;
}

const keyOf = (quote: QuoteKey) => JSON.stringify([quote.mint, quote.quoteId]);

export const makeHeldQuotes = (): HeldQuotes => {
  const held = new Set<string>();
  const hold = (quote: QuoteKey) => {
    const key = keyOf(quote);
    if (held.has(key)) return false;
    held.add(key);
    return true;
  };
  const release = (quote: QuoteKey) =>
    Effect.sync(() => {
      held.delete(keyOf(quote));
    });
  const holding = <A, E, R>(
    quote: QuoteKey,
    work: Effect.Effect<A, E, R>,
    whenHeld: Effect.Effect<A, E, R>,
  ) =>
    Effect.uninterruptibleMask((restore) =>
      hold(quote)
        ? Effect.ensuring(restore(work), release(quote))
        : restore(whenHeld),
    );
  const holdPending = <R extends QuoteRecord>(records: QuoteRecordStore<R>) =>
    Effect.gen(function* () {
      const taken = (yield* records.readAll).filter(hold);
      if (taken.length === 0) return [];
      const reread = yield* records.readAll.pipe(
        Effect.onError(() => Effect.forEach(taken, release, { discard: true })),
      );
      const pending = new Map(reread.map((record) => [keyOf(record), record]));
      const stillPending: R[] = [];
      for (const record of taken) {
        const current = pending.get(keyOf(record));
        if (current === undefined) yield* release(record);
        else stillPending.push(current);
      }
      return stillPending;
    });
  return { hold, release, holding, holdPending };
};
