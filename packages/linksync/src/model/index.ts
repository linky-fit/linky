import type { AppOwner } from "@evolu/common";
import * as D from "@linky-fit/domain";
import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import { Schema, SchemaTransformation } from "effect";
import * as C from "../core";
import type { LinkyDbSchema } from "./schema";

export * from "@linky-fit/domain";
export { LinkySchema, linkyTableColumns } from "./schema";
export type {
  CashuOperationRow,
  CashuProofRow,
  InferDbSchema,
  LinkyDbSchema,
  LinkyTable,
} from "./schema";

const Flag = Schema.Literals(["1", "0"]).pipe(
  Schema.decodeTo(
    Schema.Boolean,
    SchemaTransformation.transform({
      decode: (f) => f === "1",
      encode: (on) => (on ? "1" : "0"),
    }),
  ),
);
const StringList = Schema.fromJsonString(Schema.Array(Schema.String));

const settingSchemas = {
  onboardingTutorial: Schema.Literal("dismissed"),
  defaultMint: Schema.NonEmptyString,
  allowTestMints: Flag,
  displayCurrencies: StringList,
  passOnListings: Flag,
  cashIntent: Schema.Literals(["offer", "want"]),
  proxyPaymentCurrencies: StringList,
  legacyLaneChanges: Schema.FiniteFromString,
};

export type SettingKey = keyof typeof settingSchemas;
export type SettingValues = {
  readonly [K in SettingKey]: Schema.Schema.Type<(typeof settingSchemas)[K]>;
};
export const LinkySettings: {
  readonly [K in SettingKey]: Schema.Codec<
    SettingValues[K],
    Schema.Codec.Encoded<(typeof settingSchemas)[K]>
  >;
} = settingSchemas;

const id = D.createIdFromString;
export const nostrMessageIdFor = (r: RumorId): D.MessageId =>
  id<"Message">(`message/nostr/${r}`);
export const nostrReactionIdFor = (r: RumorId, rx: Pubkey): D.ReactionId =>
  id<"Reaction">(`reaction/nostr/${rx}/${r}`);
export const settingIdFor = (k: SettingKey): D.SettingId =>
  id<"Setting">(`setting/${k}`);
export const inboxCursorSettingIdFor = (pk: Pubkey): D.SettingId =>
  id<"Setting">(`setting/inboxCursor/${pk}`);
export const hiddenListingIdFor = (a: Pubkey, l: string): D.HiddenListingId =>
  id<"HiddenListing">(`hiddenListing/${a}/${l}`);
export const pinnedListingIdFor = (a: Pubkey, l: string): D.PinnedListingId =>
  id<"PinnedListing">(`pinnedListing/${a}/${l}`);
export const peerListingsIdFor = (r: Pubkey, a: Pubkey): D.PeerListingsId =>
  id<"PeerListings">(`peerListings/${r}/${a}`);

export const SHARD_MAX_BYTES = 256 * 1024;
export const SHARD_ROTATION_COOLDOWN_MS = 60_000;
const rot = (maxMutations: number): C.RotationRule => ({
  maxBytes: SHARD_MAX_BYTES,
  maxMutations,
  cooldownMs: SHARD_ROTATION_COOLDOWN_MS,
});
const sh = <T extends string>(
  tables: ReadonlyArray<T>,
  maxMutations: number | null,
  keep?: number,
) =>
  C.shardScope({
    tables,
    rotation: maxMutations === null ? null : rot(maxMutations),
    forget: keep === undefined ? "never" : { keepNewest: keep },
  });

export const linkyScopes = {
  meta: C.appScope(["shardPointer", "setting"]),
  identity: sh(["nostrIdentity"], null),
  contacts: sh(
    [
      "contact",
      "recurringPayment",
      "listing",
      "hiddenListing",
      "pinnedListing",
    ],
    220,
  ),
  peerListings: sh(["peerListings"], 160, 2),
  messages: sh(["conversation", "message", "reaction"], 160, 4),
  unknownSenders: sh(["unknownSenderMessage"], 160, 2),
  cashu: sh(["cashuProof", "cashuOperation"], 1000),
  transactions: sh(["transaction"], 220, 4),
  onchain: sh(["onchainTransfer", "onchainTransferMessage"], 220),
};

export type LinkyScopes = typeof linkyScopes;
export type LinkyScope = keyof LinkyScopes;
export const messageScopes = [
  "messages",
  "unknownSenders",
] as const satisfies ReadonlyArray<LinkyScope>;

export type LinkyStore = C.ShardStore<LinkyDbSchema, LinkyScopes>;
export const createLinkyStore = (
  db: C.ShardDb<LinkyDbSchema>,
  appOwner: AppOwner,
  opts: {
    readonly scopes?: LinkyScopes;
    readonly retention?: C.ShardRetention;
    readonly holdWritesUntilHydrated?: boolean;
    readonly backgroundSubscribe?: C.BackgroundSubscribeBatch;
    readonly onTrace?: (trace: C.StoreTrace) => void;
  } = {},
): LinkyStore =>
  C.createShardStore<LinkyDbSchema, LinkyScopes>({
    db,
    appOwner,
    scopes: opts.scopes ?? linkyScopes,
    holdWritesUntilHydrated: opts.holdWritesUntilHydrated ?? false,
    ...(opts.retention ? { retention: opts.retention } : {}),
    ...(opts.backgroundSubscribe
      ? { backgroundSubscribe: opts.backgroundSubscribe }
      : {}),
    ...(opts.onTrace ? { onTrace: opts.onTrace } : {}),
  });
