import { appScope, shardScope, type RotationRule } from "../core";

/**
 * Rotation is byte-aware and count-aware, whichever fires first. The byte
 * threshold, in UTF-8 bytes of column values, is a quarter of the official
 * Evolu relay's 1 MB per-owner quota. The relay also stores 70 to 130 bytes
 * of encryption and framing per mutation, which the mutation count bounds:
 * at 1000 a full shard stores about 400 KB there. Only `cashu` rotates that
 * late; the other scopes keep their earlier counts, so the newest shards a
 * fresh device reads hold no more than before.
 */
export const SHARD_MAX_BYTES = 256 * 1024;
export const SHARD_ROTATION_COOLDOWN_MS = 60_000;

const rotation = (maxMutations: number): RotationRule => ({
  maxBytes: SHARD_MAX_BYTES,
  maxMutations,
  cooldownMs: SHARD_ROTATION_COOLDOWN_MS,
});

/**
 * What arrives as a backlog is stored in batches and can outgrow the relay's
 * quota for one shard within the cooldown, so half that quota ends it early.
 */
const backlogRotation: RotationRule = {
  ...rotation(160),
  burstBytes: 2 * SHARD_MAX_BYTES,
};

/** A fast import can reach either limit during the cooldown. */
const contactRotation: RotationRule = {
  ...rotation(220),
  burstBytes: SHARD_MAX_BYTES,
  burstMutations: 1_000,
};

/**
 * The scope registry: the source of truth for owner types, rotation rules and
 * forget policies. `docs/concepts.md` renders it as a table; `scopes.test.ts`
 * fails when the two drift.
 */
export const linkyScopes = {
  meta: appScope(["shardPointer", "setting"]),
  identity: shardScope({
    tables: ["nostrIdentity"],
    rotation: null,
    forget: "never",
  }),
  contacts: shardScope({
    tables: [
      "contact",
      "recurringPayment",
      "listing",
      "hiddenListing",
      "pinnedListing",
      "pinnedConversation",
    ],
    rotation: contactRotation,
    forget: "never",
  }),
  peerListings: shardScope({
    tables: ["peerListings"],
    rotation: backlogRotation,
    forget: { keepNewest: 2 },
  }),
  messages: shardScope({
    tables: ["conversation", "message", "groupMessage", "reaction"],
    rotation: backlogRotation,
    forget: { keepNewest: 4 },
  }),
  unknownSenders: shardScope({
    tables: ["unknownSenderMessage"],
    rotation: backlogRotation,
    forget: { keepNewest: 2 },
  }),
  cashu: shardScope({
    tables: ["cashuProof", "cashuOperation"],
    rotation: rotation(1000),
    forget: "never",
  }),
  transactions: shardScope({
    tables: ["transaction"],
    rotation: rotation(220),
    forget: { keepNewest: 4 },
  }),
  onchain: shardScope({
    tables: ["onchainTransfer", "onchainTransferMessage"],
    rotation: rotation(220),
    forget: "never",
  }),
};

export type LinkyScopes = typeof linkyScopes;
export type LinkyScope = keyof LinkyScopes;

/** The scopes that hold conversations' messages, which a user forgets together. */
export const messageScopes = [
  "messages",
  "unknownSenders",
] as const satisfies ReadonlyArray<LinkyScope>;
