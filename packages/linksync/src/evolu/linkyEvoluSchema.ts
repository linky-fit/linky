import * as Evolu from "@evolu/common";
import { kyselySql } from "@evolu/common";
import type { IndexesConfig } from "@evolu/common/local-first";
import {
  ContactId,
  NonEmptyString,
  NonEmptyString100,
  NonEmptyString1000,
} from "@linky-fit/domain";
import { LinkySchema } from "../model";
import { messageContentColumns } from "../model/schema";

const CashuTokenId = Evolu.id("CashuToken");
export type CashuTokenId = typeof CashuTokenId.Output;
const { deletedAtSec: _deletedAtSec, ...legacyMsgCols } = messageContentColumns;
void _deletedAtSec;
const n = Evolu.nullOr;
const s = NonEmptyString;
const s100 = NonEmptyString100;
const s1000 = NonEmptyString1000;
const pos = Evolu.PositiveInt;

/** `LinkySchema` plus legacy lane tables/columns read only by migrations. */
export const LinkyEvoluSchema = {
  ...LinkySchema,
  contact: {
    ...LinkySchema.contact,
    chatLastSeenAtSec: n(pos),
    chatPeerSeenSinceSec: n(pos),
    chatPeerSeenAtSec: n(pos),
  },
  nostrMessage: {
    id: Evolu.id("NostrMessage"),
    contactId: ContactId,
    ...legacyMsgCols,
  },
  nostrReaction: {
    id: Evolu.id("NostrReaction"),
    messageId: s1000,
    reactorPubkey: s1000,
    emoji: s100,
    createdAtSec: pos,
    wrapId: s1000,
    clientId: n(s1000),
    status: n(s100),
  },
  cashuToken: {
    id: CashuTokenId,
    token: s,
    originalTokenText: n(s),
    rawToken: n(s),
    mint: n(s1000),
    unit: n(s100),
    amount: n(pos),
    state: n(s100),
    error: n(s1000),
  },
  transaction: {
    ...LinkySchema.transaction,
    category: n(s100),
    phase: n(s100),
  },
  ownerMeta: { id: Evolu.id("OwnerMeta"), scope: s100, value: s1000 },
};

export const linkyIndexes: IndexesConfig = (create) => [
  create("cashuProofState").on("cashuProof").column("state"),
  create("cashuProofOperationId").on("cashuProof").column("operationId"),
  create("cashuProofKeysetCreatedSecond")
    .on("cashuProof")
    .column("keysetId")
    .expression(kyselySql`substr("createdAt", 1, 19)`)
    .column("mint"),
  create("historyTable").on("evolu_history").column("table"),
];
