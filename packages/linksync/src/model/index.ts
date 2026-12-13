import * as Ev from "@evolu/common";
import * as D from "@linky-fit/domain";
import type { Pubkey, RumorId } from "@linky-fit/linkstr";
import { Schema, SchemaTransformation } from "effect";
import * as C from "../core";

export * from "@linky-fit/domain";

const {
  NonEmptyString: S,
  NonEmptyString100: S100,
  NonEmptyString1000: S1K,
} = D;
const { PositiveInt: P, NonNegativeInt: NN, SqliteBoolean: B, nullOr: n } = Ev;

export const messageContentColumns = {
  direction: S100,
  content: S,
  wrapId: S1K,
  rumorId: n(S1K),
  pubkey: n(S1K),
  createdAtSec: P,
  clientId: n(S1K),
  status: n(S100),
  localOnly: n(S100),
  replyToId: n(S1K),
  replyToContent: n(S),
  rootMessageId: n(S1K),
  editedAtSec: n(P),
  editedFromId: n(S1K),
  isEdited: n(S100),
  originalContent: n(S),
  deletedAtSec: n(P),
};

export const LinkySchema = {
  shardPointer: {
    id: D.ShardPointerId,
    scope: S100,
    index: NN,
    rotatedAtMs: n(P),
  },
  setting: { id: D.SettingId, key: S100, value: S1K },
  nostrIdentity: {
    id: D.NostrIdentityId,
    nsec: S1K,
    npub: n(S1K),
    source: n(S100),
    switchedAtSec: n(P),
  },
  contact: {
    id: D.ContactId,
    name: n(S1K),
    nameSetByUser: n(B),
    npub: n(S1K),
    lnAddress: n(S1K),
    lnAddressSetByUser: n(B),
    groupName: n(S1K),
    groupNamesJson: n(S1K),
    archivedAtSec: n(P),
    hiddenListingIdsJson: n(S),
  },
  listing: {
    id: D.ListingId,
    createdAtSec: P,
    side: S100,
    title: S1K,
    amount: S100,
    currency: S100,
    unit: S100,
    priceByAgreement: n(B),
    description: n(S1K),
    image: n(S),
    audience: n(S1K),
    pausedAtSec: n(P),
  },
  hiddenListing: { id: D.HiddenListingId, authorPubkey: S100, listingId: S1K },
  pinnedListing: { id: D.PinnedListingId, authorPubkey: S100, listingId: S1K },
  peerListings: {
    id: D.PeerListingsId,
    readerPubkey: S100,
    authorPubkey: S100,
    document: S,
    publishedAtSec: P,
  },
  recurringPayment: {
    id: D.RecurringPaymentId,
    createdAtSec: P,
    contactId: D.ContactId,
    mintUrl: S1K,
    rail: S100,
    amount: P,
    unit: S100,
    note: n(S1K),
    intervalUnit: S100,
    intervalCount: P,
    anchorAtSec: P,
    timeZone: n(S100),
    progress: S1K,
    lastRunAtSec: n(P),
    lastRunStatus: n(S100),
    pausedAtSec: n(P),
  },
  conversation: {
    id: D.ConversationId,
    kind: S100,
    contactId: n(D.ContactId),
    participantsJson: n(S),
    archivedAtSec: n(P),
    lastSeenAtSec: n(P),
    peerSeenSinceSec: n(P),
    peerSeenAtSec: n(P),
  },
  message: {
    id: D.MessageId,
    conversationId: D.ConversationId,
    ...messageContentColumns,
  },
  reaction: {
    id: D.ReactionId,
    conversationId: D.ConversationId,
    messageId: S1K,
    reactorPubkey: S1K,
    emoji: S100,
    createdAtSec: P,
    wrapId: S1K,
    clientId: n(S1K),
    status: n(S100),
  },
  unknownSenderMessage: {
    id: D.MessageId,
    peerPubkey: S1K,
    ...messageContentColumns,
  },
  cashuProof: {
    id: D.CashuProofId,
    mint: S1K,
    unit: S100,
    keysetId: S100,
    amount: P,
    secret: S1K,
    c: S1K,
    dleq: n(S1K),
    state: S100,
    operationId: n(D.CashuOperationId),
  },
  cashuOperation: {
    id: D.CashuOperationId,
    kind: S100,
    status: S100,
    mint: S1K,
    unit: S100,
    keysetId: n(S100),
    amount: P,
    feeReserve: n(NN),
    inputsTotal: n(P),
    quoteId: n(S1K),
    invoice: n(S),
    sourceMint: n(S1K),
    counter: n(NN),
    locked: n(B),
    expiresAtSec: n(P),
    createdAtSec: P,
    tokenText: n(S),
    error: n(S1K),
  },
  transaction: {
    id: D.TransactionId,
    createdAtSec: P,
    direction: S100,
    status: S100,
    amount: n(P),
    fee: n(P),
    method: n(S100),
    note: n(S1K),
    detailsJson: n(S),
    iconKind: n(S100),
    contactId: n(D.ContactId),
    mint: n(S1K),
    unit: n(S100),
    error: n(S1K),
    pendingLabel: n(S100),
  },
  onchainTransfer: {
    id: D.OnchainTransferId,
    createdAtSec: P,
    role: S100,
    peerPubkey: S100,
    direction: S100,
    amount: P,
    feeBasisPoints: NN,
    payoutAddress: n(S1K),
    refundAddress: n(S1K),
    refundToSender: n(B),
    userPaymentRequest: n(S1K),
    operatorPaymentRequest: n(S1K),
    depositAddress: n(S1K),
    addressIndex: n(NN),
    ecashSendId: n(S100),
    updateJson: n(S1K),
    sentAtSec: n(P),
    cancelledAtSec: n(P),
    payoutTxid: n(S100),
    closedByHand: n(S100),
    isTest: n(B),
  },
  onchainTransferMessage: {
    id: D.OnchainTransferMessageId,
    rumorId: S100,
    peerPubkey: S100,
    transferId: n(D.OnchainTransferId),
    content: S,
    sentAtSec: P,
  },
} satisfies Ev.EvoluSchema;

export type InferDbSchema<ES extends Ev.EvoluSchema> = {
  readonly [T in keyof ES]: {
    readonly [C in keyof ES[T]]: Ev.StandardSchemaV1.InferOutput<ES[T][C]>;
  };
};
export type LinkyDbSchema = InferDbSchema<typeof LinkySchema>;
export type LinkyTable = keyof LinkyDbSchema;
export type CashuProofRow = C.Row<LinkyDbSchema["cashuProof"]>;
export type CashuOperationRow = C.Row<LinkyDbSchema["cashuOperation"]>;

function schemaColumns(s: typeof LinkySchema): C.TableColumns<LinkyDbSchema>;
function schemaColumns(
  s: Record<string, Record<string, unknown>>,
): Record<string, ReadonlyArray<string>> {
  return Object.fromEntries(
    Object.entries(s).map(([t, cols]) => [t, Object.keys(cols)]),
  );
}
export const linkyTableColumns = schemaColumns(LinkySchema);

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
const sh = <T extends string>(
  tables: ReadonlyArray<T>,
  maxMutations: number | null,
  keep?: number,
) =>
  C.shardScope({
    tables,
    rotation:
      maxMutations === null
        ? null
        : {
            maxBytes: SHARD_MAX_BYTES,
            maxMutations,
            cooldownMs: SHARD_ROTATION_COOLDOWN_MS,
          },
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
  appOwner: Ev.AppOwner,
  opts: Partial<
    Omit<C.ShardStoreOptions<LinkyDbSchema, LinkyScopes>, "db" | "appOwner">
  > = {},
): LinkyStore =>
  C.createShardStore<LinkyDbSchema, LinkyScopes>({
    db,
    appOwner,
    scopes: linkyScopes,
    holdWritesUntilHydrated: false,
    ...opts,
  });
