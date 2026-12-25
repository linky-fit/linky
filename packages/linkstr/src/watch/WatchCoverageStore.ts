import { Context, Effect, Layer, Option, Schema } from "effect";
import { stringStorageSlot } from "../internal/stringStorage";
import type { StringStorage } from "../internal/stringStorage";

const RelayCoverage = Schema.Struct({
  /** When its last complete replay began, in unix seconds. */
  at: Schema.Int,
  /** When its last complete replay of whole histories, not only of recent events, began. */
  fullAt: Schema.Int,
  /** The authors watched since a later moment, whose events it has not replayed yet. */
  missing: Schema.Array(Schema.String),
});
export type RelayCoverage = typeof RelayCoverage.Type;

/** What the relays already replayed of the watched authors' events of one kind. */
export const WatchCoverage = Schema.Struct({
  /** Every watched author with the `created_at` of their newest event then held, 0 for none. */
  authors: Schema.Record(Schema.String, Schema.Int),
  relays: Schema.Record(Schema.String, RelayCoverage),
});
export type WatchCoverage = typeof WatchCoverage.Type;

export interface WatchCoverageStoreService {
  readonly load: (kind: number) => Effect.Effect<WatchCoverage | null>;
  readonly save: (kind: number, coverage: WatchCoverage) => Effect.Effect<void>;
}

const makeInMemory = (): WatchCoverageStoreService => {
  const byKind = new Map<number, WatchCoverage>();
  return {
    load: (kind) => Effect.sync(() => byKind.get(kind) ?? null),
    save: (kind, coverage) =>
      Effect.sync(() => {
        byKind.set(kind, coverage);
      }),
  };
};

const decodeCoverage = Schema.decodeUnknownOption(
  Schema.fromJsonString(WatchCoverage),
);

const makeStringStorage = (
  storage: StringStorage,
  keyPrefix: string,
): WatchCoverageStoreService => {
  const slot = (kind: number) =>
    stringStorageSlot<WatchCoverage>(storage, `${keyPrefix}${kind}`, {
      decode: (raw) => Option.getOrNull(decodeCoverage(raw)),
      encode: JSON.stringify,
    });
  return {
    load: (kind) => Effect.sync(() => slot(kind).read()),
    save: (kind, coverage) => Effect.sync(() => slot(kind).write(coverage)),
  };
};

/**
 * Storage port of the profile and listings watches: what each relay already
 * replayed, so a reopened watch asks it only for newer events. A record holds
 * no event, and it stops counting for an author once `knownUpdatedAt` knows
 * less than it did when the record was made.
 */
export class WatchCoverageStore extends Context.Service<
  WatchCoverageStore,
  WatchCoverageStoreService
>()("linkstr/WatchCoverageStore") {
  /** The provided store, or a non-durable one: the first watch of every runtime then reads everything again. */
  static readonly orInMemory: Effect.Effect<WatchCoverageStoreService> =
    Effect.map(
      Effect.serviceOption(WatchCoverageStore),
      Option.getOrElse(makeInMemory),
    );

  /** One JSON value per event kind, under `keyPrefix` followed by the kind; anything unreadable loads as no record. */
  static fromStringStorage(
    storage: StringStorage,
    keyPrefix: string,
  ): Layer.Layer<WatchCoverageStore> {
    return Layer.sync(WatchCoverageStore, () =>
      makeStringStorage(storage, keyPrefix),
    );
  }
}
