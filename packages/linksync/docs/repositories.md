# Repositories

Built over `LinkyStore` via `domainTableRepository` (plain domain values, schema validation on write, `RowNotFound`/`ShardDbError`, background `maybeRotate` after writes) or low-level `tableRepository`.

- **Contacts** (`makeContactsRepository`): `contact` table plus `archive`/`unarchive` (clears legacy conversation archive first).
- **Conversations** (`makeConversationsRepository`): `conversation`, `messages`, `reactions` in `messages` scope; `ensureDirect`, `forContact`, `messagesIn`, `visibleSinceSec`, `removedReactions`, monotonic `markSeen` (backed by `store.highest`), `setPeerSeen`.
- **Unknown senders** (`makeUnknownSendersRepository`): `unknownSenderMessage` in `unknownSenders` scope; idempotent `moveToContact` and `removeSender`.
- **Wallet** (`makeWalletRepository`): implements linkshu `ProofStore` & `OperationStore` over `cashu`; terminal `spent` beats highest-shard-wins across visible copies; `loadUnspent`, `findBySecrets`, `findByOperation`, `findOldestByKeysets`, `allProofs`, `subscribe`, `subscribeOperations`.
- **Transactions** (`makeTransactionsRepository`): normalized `TransactionRecord`s with derived `category` and deterministic ids (`transactionIdForOperation`/`Quote`/`Request`/`Restore`).
- **Recurring payments** (`makeRecurringPaymentsRepository`): normalized `RecurringPaymentRecord`s and `deleted` tombstones in `contacts`.
- **Listings** (`makeListingsRepository`, `makeHiddenListingsRepository`, `makePinnedListingsRepository`, `makePeerListingsRepository`): user listings, hidden/pinned marks (`listingKey`, `listingKeysOf`), and peer documents (`record` strictly newer, `ofReader`).
- **On-chain** (`makeOnchainTransfersRepository`, `makeOnchainTransferMessagesRepository`): transfers and raw operator messages in `onchain`.
- **Identity & Settings** (`makeIdentityRepository`, `makeSettingsRepository`, `makeInboxCursorsRepository`): mirrored Nostr identity, typed/raw app-owner settings (`LinkySettings`), and per-pubkey inbox cursors.
