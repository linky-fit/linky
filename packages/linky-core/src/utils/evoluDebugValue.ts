const cols = (names: string): ReadonlySet<string> => new Set(names.split(" "));

const COMMON_COLUMNS = cols(
  "id ownerId createdAt updatedAt isDeleted createdAtSec",
);

const TABLE_COLUMNS = new Map<string, ReadonlySet<string>>([
  [
    "contact",
    cols(
      "npub nameSetByUser lnAddressSetByUser archivedAtSec chatLastSeenAtSec chatPeerSeenSinceSec chatPeerSeenAtSec",
    ),
  ],
  ["nostrIdentity", cols("npub source switchedAtSec")],
  [
    "nostrMessage",
    cols(
      "contactId direction wrapId rumorId pubkey clientId status localOnly replyToId rootMessageId editedAtSec editedFromId isEdited deletedAtSec",
    ),
  ],
  ["nostrReaction", cols("messageId reactorPubkey wrapId clientId status")],
  ["cashuToken", cols("mint unit amount state")],
  ["cashuProof", cols("mint unit keysetId amount state operationId")],
  [
    "cashuOperation",
    cols(
      "kind status mint unit keysetId amount feeReserve inputsTotal sourceMint counter locked expiresAtSec",
    ),
  ],
  [
    "transaction",
    cols(
      "direction status amount fee category method phase iconKind contactId mint unit",
    ),
  ],
  ["ownerMeta", cols("scope")],
]);

export const formatEvoluDebugValue = (
  table: string,
  column: string,
  value: unknown,
): string => {
  if (!COMMON_COLUMNS.has(column) && !TABLE_COLUMNS.get(table)?.has(column)) {
    return "[redacted]";
  }
  return typeof value === "object" && value !== null
    ? JSON.stringify(value)
    : String(value ?? "");
};
