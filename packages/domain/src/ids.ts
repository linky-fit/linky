import * as Evolu from "@evolu/common";

export const ContactId = Evolu.id("Contact");
export type ContactId = typeof ContactId.Output;
export const ConversationId = Evolu.id("Conversation");
export type ConversationId = typeof ConversationId.Output;
export const MessageId = Evolu.id("Message");
export type MessageId = typeof MessageId.Output;
export const ReactionId = Evolu.id("Reaction");
export type ReactionId = typeof ReactionId.Output;
export const CashuProofId = Evolu.id("CashuProof");
export type CashuProofId = typeof CashuProofId.Output;
export const CashuOperationId = Evolu.id("CashuOperation");
export type CashuOperationId = typeof CashuOperationId.Output;
export const TransactionId = Evolu.id("Transaction");
export type TransactionId = typeof TransactionId.Output;
export const RecurringPaymentId = Evolu.id("RecurringPayment");
export type RecurringPaymentId = typeof RecurringPaymentId.Output;
export const ListingId = Evolu.id("Listing");
export type ListingId = typeof ListingId.Output;
export const HiddenListingId = Evolu.id("HiddenListing");
export type HiddenListingId = typeof HiddenListingId.Output;
export const PinnedListingId = Evolu.id("PinnedListing");
export type PinnedListingId = typeof PinnedListingId.Output;
export const PeerListingsId = Evolu.id("PeerListings");
export type PeerListingsId = typeof PeerListingsId.Output;
export const OnchainTransferId = Evolu.id("OnchainTransfer");
export type OnchainTransferId = typeof OnchainTransferId.Output;
export const OnchainTransferMessageId = Evolu.id("OnchainTransferMessage");
export type OnchainTransferMessageId = typeof OnchainTransferMessageId.Output;
export const NostrIdentityId = Evolu.id("NostrIdentity");
export type NostrIdentityId = typeof NostrIdentityId.Output;
export const ShardPointerId = Evolu.id("ShardPointer");
export type ShardPointerId = typeof ShardPointerId.Output;
export const SettingId = Evolu.id("Setting");
export type SettingId = typeof SettingId.Output;

// Evolu 7 string column types kept for sync compatibility with Evolu 7 devices.
export const NonEmptyString = Evolu.minLength(1)(Evolu.String);
export type NonEmptyString = typeof NonEmptyString.Output;
export const NonEmptyString100 = Evolu.maxLength(100)(NonEmptyString);
export type NonEmptyString100 = typeof NonEmptyString100.Output;
export const NonEmptyString1000 = Evolu.maxLength(1000)(NonEmptyString);
export type NonEmptyString1000 = typeof NonEmptyString1000.Output;

const hashId = Evolu.createIdFromString;
export const cashuProofIdFor = (secret: string): CashuProofId =>
  hashId<"CashuProof">(secret);
export const cashuOperationIdFor = (key: string): CashuOperationId =>
  hashId<"CashuOperation">(key);
export const onchainTransferMessageIdFor = (
  rumorId: string,
): OnchainTransferMessageId =>
  hashId<"OnchainTransferMessage">(`onchainTransferMessage/${rumorId}`);

const directCache = new Map<ContactId, ConversationId>();
export const directConversationIdFor = (id: ContactId): ConversationId => {
  const cached = directCache.get(id);
  if (cached !== undefined) return cached;
  const derived = hashId<"Conversation">(`conversation/direct/${id}`);
  if (directCache.size >= 4_000) directCache.clear();
  directCache.set(id, derived);
  return derived;
};

export const activeNostrIdentityId = hashId<"NostrIdentity">(
  "nostrIdentity/active",
);

const randomBytes = Evolu.createRandomBytes();
export function createId<B extends string>(): Evolu.Id & Evolu.Brand<B>;
// Evolu checks the brand only for a literal B, which this wrapper cannot pass on.
export function createId(): Evolu.Id {
  return Evolu.createId({ randomBytes });
}
