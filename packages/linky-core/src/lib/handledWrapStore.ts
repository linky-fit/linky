import { HandledWrapStore, WrapId } from "@linky-fit/linkstr";
import type {
  HandledWrapStoreService,
  Pubkey,
  UnixSeconds,
} from "@linky-fit/linkstr";
import { Effect, Layer, Schema } from "effect";
import { reportAppLog } from "../inspector/appLog";
import type { KeyValuePort } from "../platform/ports";
import { sleep } from "../utils/time";

const DAY_SECONDS = 24 * 60 * 60;

/** Records of one burst land in one write per touched day; a crash loses at most this much. */
export const HANDLED_WRAPS_FLUSH_DELAY_MS = 1_000;

const isWrapId = Schema.is(WrapId);

export const HANDLED_WRAPS_KEY_PREFIX = "linky.inbox_handled_wraps.";

/** The per-identity prefix; a day's bucket is `<prefix><day since the epoch>`. */
export const handledWrapsKeyPrefix = (pubkey: Pubkey): string =>
  `${HANDLED_WRAPS_KEY_PREFIX}${pubkey}.`;

const dayOf = (at: UnixSeconds): number => Math.floor(at / DAY_SECONDS);

const makeKvHandledWrapStore = (
  kv: KeyValuePort,
  pubkey: Pubkey,
): HandledWrapStoreService => {
  const prefix = handledWrapsKeyPrefix(pubkey);
  const keyOf = (day: number) => `${prefix}${day}`;
  const readBucket = (day: number): ReadonlyArray<WrapId> =>
    (kv.getItem(keyOf(day)) ?? "").split(" ").filter(isWrapId);

  const buckets = new Map<number, Set<WrapId>>();
  const dayById = new Map<WrapId, number>();
  const remember = (wrapId: WrapId, day: number) => {
    const bucket = buckets.get(day) ?? new Set<WrapId>();
    buckets.set(day, bucket.add(wrapId));
    dayById.set(wrapId, day);
  };
  for (const key of kv.keys()) {
    if (!key.startsWith(prefix)) continue;
    const day = Number(key.slice(prefix.length));
    if (!Number.isInteger(day)) continue;
    for (const wrapId of readBucket(day)) remember(wrapId, day);
  }

  const dirtyDays = new Set<number>();
  let flushScheduled = false;
  const flush = () => {
    flushScheduled = false;
    for (const day of dirtyDays) {
      const bucket = buckets.get(day);
      if (bucket === undefined) continue;
      // Another runtime or tab of this identity may have written the bucket meanwhile.
      const merged = new Set([...readBucket(day), ...bucket]);
      if (!kv.trySetItem(keyOf(day), [...merged].join(" ")))
        reportAppLog({
          tag: "inbox.handledWrapsWriteFailed",
          summary:
            "Storing handled gift wraps failed; they will be unwrapped again",
          links: { pubkey },
          payload: { day, wraps: merged.size },
        });
    }
    dirtyDays.clear();
  };

  return {
    has: (wrapId) => Effect.sync(() => dayById.has(wrapId)),
    record: (wrapId, createdAt) =>
      Effect.sync(() => {
        const day = dayOf(createdAt);
        remember(wrapId, day);
        dirtyDays.add(day);
        if (flushScheduled) return;
        flushScheduled = true;
        void sleep(HANDLED_WRAPS_FLUSH_DELAY_MS).then(flush);
      }),
    forgetBefore: (since) =>
      Effect.sync(() => {
        for (const [day, bucket] of buckets) {
          if ((day + 1) * DAY_SECONDS > since) continue;
          for (const wrapId of bucket) dayById.delete(wrapId);
          buckets.delete(day);
          dirtyDays.delete(day);
          kv.removeItem(keyOf(day));
        }
      }),
  };
};

/**
 * The wraps this identity handled for good on this device, in `kv`: one key
 * per day of the wraps' `created_at`, holding their ids separated by spaces.
 * Records are written in bursts, `HANDLED_WRAPS_FLUSH_DELAY_MS` after the
 * first unwritten one.
 */
export const kvHandledWrapStore = (
  kv: KeyValuePort,
  pubkey: Pubkey,
): Layer.Layer<HandledWrapStore> =>
  Layer.sync(HandledWrapStore, () => makeKvHandledWrapStore(kv, pubkey));
