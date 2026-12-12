# Seen receipts

`SeenReceipts.send(SeenReceiptDraft)` and `SeenReceipts.sendLatest(draftNow)` (checks relay connectivity first). Inbound facts: `SeenReceiptReceived`, `OwnSeenReceiptConfirmed` representing `(sinceSec, seenUpToSec]`.

## Wire format

Kind 24136: `["p", to]`, `["p", author]`, `["client", clientId]`, `["linky", "seen_receipt"]`, `["since", String(sinceSec)]`, content = `String(seenUpToSec)`. Optional `recipientFirst: true` publishes recipient copy before self copy.
