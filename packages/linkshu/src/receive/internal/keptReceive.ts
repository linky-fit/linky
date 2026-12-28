import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Effect, Schema } from "effect";
import { KeysetId, TokenText } from "../../domain/primitives";
import type { KeyValueStoreService } from "../../ports/KeyValueStore";

/**
 * Device-local journal of receives this device has not finished. The stored
 * `receive` operation is shared by every device on the seed, so another
 * device receiving the same token can overwrite its slot and status; what
 * this device sent to the mint is only certain from its own journal.
 */

export const KEPT_RECEIVE_KEY_PREFIX = "linkshu.keptReceive.";

const OutputSlot = Schema.Struct({
  keysetId: KeysetId,
  counter: Schema.Finite,
});
/** The first counter of one swap attempt's outputs. */
export type OutputSlot = typeof OutputSlot.Type;

class KeptReceive extends Schema.Class<KeptReceive>("KeptReceive")({
  tokenText: TokenText,
  /** Every slot a swap of the token may have been signed at, oldest first. */
  attempts: Schema.Array(OutputSlot),
}) {}

const encodeKept = Schema.encodeSync(Schema.fromJsonString(KeptReceive));
const decodeKept = Schema.decodeUnknownOption(
  Schema.fromJsonString(KeptReceive),
);

/** Hashed: a key may be listed or logged, the token text may not. */
const keptKey = (tokenText: TokenText): string =>
  KEPT_RECEIVE_KEY_PREFIX + bytesToHex(sha256(utf8ToBytes(tokenText)));

const readKept = (
  kv: KeyValueStoreService,
  key: string,
): Effect.Effect<KeptReceive | null> =>
  Effect.map(kv.get(key), (raw) => {
    const decoded = decodeKept(raw);
    return decoded._tag === "Some" ? decoded.value : null;
  });

export const findKept = (
  kv: KeyValueStoreService,
  tokenText: TokenText,
): Effect.Effect<KeptReceive | null> => readKept(kv, keptKey(tokenText));

export const loadKept = (
  kv: KeyValueStoreService,
): Effect.Effect<ReadonlyArray<KeptReceive>> =>
  Effect.flatMap(kv.listKeys(KEPT_RECEIVE_KEY_PREFIX), (keys) =>
    Effect.map(
      Effect.forEach(keys, (key) => readKept(kv, key)),
      (kept) => kept.flatMap((entry) => (entry === null ? [] : [entry])),
    ),
  );

export const isSameSlot = (a: OutputSlot, b: OutputSlot): boolean =>
  a.keysetId === b.keysetId && a.counter === b.counter;

/** Keeps the text, adding `slot` as its latest attempt when given. */
export const keepReceive = (
  kv: KeyValueStoreService,
  tokenText: TokenText,
  slot: OutputSlot | null = null,
): Effect.Effect<void> =>
  Effect.flatMap(findKept(kv, tokenText), (kept) => {
    const attempts = kept?.attempts ?? [];
    return kv.set(
      keptKey(tokenText),
      encodeKept(
        new KeptReceive({
          tokenText,
          attempts:
            slot === null
              ? attempts
              : [
                  ...attempts.filter((attempt) => !isSameSlot(attempt, slot)),
                  slot,
                ],
        }),
      ),
    );
  });

export const dropKept = (
  kv: KeyValueStoreService,
  tokenText: TokenText,
): Effect.Effect<void> => kv.remove(keptKey(tokenText));
