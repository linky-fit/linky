# Concepts

## Scopes

`meta` lives in `AppOwner`; every other scope lives in `ShardOwner`s derived via `deriveShardOwner(appOwner, [scope, index])`.

| Scope            | Owner                                | Tables                                                                     | Rotates                   | Forget        |
| ---------------- | ------------------------------------ | -------------------------------------------------------------------------- | ------------------------- | ------------- |
| `meta`           | `AppOwner`                           | `shardPointer`, `setting`                                                  | no                        | never         |
| `identity`       | `ShardOwner` `["identity", 0]`       | `nostrIdentity`                                                            | no                        | never         |
| `contacts`       | `ShardOwner` `["contacts", n]`       | `contact`, `recurringPayment`, `listing`, `hiddenListing`, `pinnedListing` | 256 KiB or 220 mutations  | never         |
| `peerListings`   | `ShardOwner` `["peerListings", n]`   | `peerListings`                                                             | 256 KiB or 160 mutations  | keep newest 2 |
| `messages`       | `ShardOwner` `["messages", n]`       | `conversation`, `message`, `reaction`                                      | 256 KiB or 160 mutations  | keep newest 4 |
| `unknownSenders` | `ShardOwner` `["unknownSenders", n]` | `unknownSenderMessage`                                                     | 256 KiB or 160 mutations  | keep newest 2 |
| `cashu`          | `ShardOwner` `["cashu", n]`          | `cashuProof`, `cashuOperation`                                             | 256 KiB or 1000 mutations | never         |
| `transactions`   | `ShardOwner` `["transactions", n]`   | `transaction`                                                              | 256 KiB or 220 mutations  | keep newest 4 |
| `onchain`        | `ShardOwner` `["onchain", n]`        | `onchainTransfer`, `onchainTransferMessage`                                | 256 KiB or 220 mutations  | never         |

A shard rotates at `SHARD_MAX_BYTES` (256 KiB) or the scope's mutation count, with `SHARD_ROTATION_COOLDOWN_MS` (60 s) cooldown. Rotation advances the scope's `shardPointer` without copying rows.

## Row movement & forgetting

- `insert` writes into the active shard (`revive: true` on repository inserts). `insertIfAbsent` and `ingest` do not revive tombstones.
- `update` is copy-on-write: in-place in the active shard, or copied into the active shard with the old copy tombstoned. No-op when unchanged.
- `write` applies a batch of inserts/updates in one `mutate` transaction. `remove` tombstones in place. `insertRemoved` tombstones an absent id.
- Reads merge visible shards highest-index-wins and drop tombstones.
- Fresh devices subscribe only the newest N shards of forgettable scopes; existing devices retain local shards until explicit `forget(scope?)`.

## Deterministic ids

Use `cashuProofIdFor`, `cashuOperationIdFor`, `directConversationIdFor`, `nostrMessageIdFor`, `nostrReactionIdFor`, `hiddenListingIdFor`, `pinnedListingIdFor`, `peerListingsIdFor`, `onchainTransferMessageIdFor`, `transactionIdForOperation`/`Quote`/`Request`/`Restore`, `settingIdFor`, `inboxCursorSettingIdFor`, `activeNostrIdentityId`, `shardPointerId`; use `createId` for everything else.
