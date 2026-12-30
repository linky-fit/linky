NIP-XX
======

Private Proxy Payments
----------------------

`draft` `optional`

An **offerer** asks one or more peers to pay a bank transfer in exchange for
a fixed number of sats. Several **payers** may accept. Only the payer who
receives the bank instructions from the offerer may make the transfer.

For example, Alice has a bill and offers 10,000 sats to Bob and Carol in
separate messages. Both accept. Alice sends the bill to Bob and tells Carol
that someone else took it. Bob pays the bill and tells Alice. Alice checks
the payment, reimburses Bob separately and closes the offer with both peers.

This protocol coordinates the exchange between people who trust each other.
It provides no escrow or proof of payment. The parties must already have a
way to reimburse the payer.

## Private delivery

Each update is a complete **snapshot** for one offerer and one payer.
Use a distinct unsigned kind `24135` rumor for each pair, even when sending
the same offer to many payers. Never publish it directly.

Follow [NIP-17](https://github.com/nostr-protocol/nips/blob/master/17.md)
for encryption and routing. Separately seal and gift wrap the same rumor
for the peer and for the author. Use [NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md)
v2, an empty-tag kind `13` seal signed by the author and a kind `1059`
[NIP-59](https://github.com/nostr-protocol/nips/blob/master/59.md) gift wrap
signed by a fresh key for each copy. Only publish each wrap to the inbox
relays in its recipient's verified kind `10050` list. If the peer has no
usable inbox, publish neither copy. If only the author lacks an inbox,
omit the self copy. Keep all offer metadata inside the seal.

Verify the kind `1059` wrap's id, signature and routing `p` tag for the local
identity before decrypting. Verify the kind `13` seal's id, signature and
empty tags before decrypting it. Check that the kind `24135` rumor is
unsigned, its `pubkey` matches the seal signer and
its `id` matches the [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md)
hash of the received rumor. Reject any failure. A self copy records the
author's own action. Neither a self copy nor relay acceptance proves delivery.

## Snapshot format

Here is Alice's first rumor to Bob, before encryption.

```json
{
  "id": "eb27b696d4d441cb48430e0aaf79cbaec16c32b4e7edf3274b7f30f63322b24d",
  "pubkey": "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  "created_at": 1758200000,
  "kind": 24135,
  "tags": [
    ["p", "c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5"],
    ["p", "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"],
    ["client", "ee976166-301a-40cf-9c03-73ac2e5650b5"],
    ["offer", "974b7af1-98c3-4629-acc0-a47aa3d32d07"],
    ["offerer", "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798"],
    ["linky", "bank_payment_offer"],
    ["status", "offered"]
  ],
  "content": "{\"amountText\":\"250 CZK\",\"offerId\":\"974b7af1-98c3-4629-acc0-a47aa3d32d07\",\"offererPublicKey\":\"79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798\",\"status\":\"offered\",\"statusUpdatedAtSec\":1758200000,\"text\":\"Can you pay this for me?\",\"type\":\"linky.bank_payment_offer\",\"version\":1,\"initiatedAtSec\":1758200000,\"amountSat\":10000,\"currency\":\"CZK\"}"
}
```

Require exactly two `p` tags, peer first and rumor `pubkey` second. Use
distinct valid Nostr public keys, one belonging to the reader. The offerer
is one of these two keys. The other is the payer. Require one each of
`offer`, `offerer`, `linky` and `status` as shown. The marker is literally
`bank_payment_offer`. The other three values must match `offerId`,
`offererPublicKey` and `status` in the content. The `linky` tag and
`linky.bank_payment_offer` type preserve compatibility with deployed
clients. Neither identifies the sending app. The optional `client` tag in
deployed messages is an opaque per-message id. Ignore it for authorization
and matching.

`content` is a JSON object encoded as a string. Fields below are required
unless marked optional. Omit absent fields. Strings must be nonempty with
no leading or trailing whitespace. Numbers are positive integers no greater
than 2⁵³ − 1. Times are Unix seconds.

| Field | Meaning |
| --- | --- |
| `type`, `version` | Literal string `linky.bank_payment_offer` and number `1`. |
| `offerId` | Fresh opaque string chosen by the offerer, e.g. a random UUID. Reuse across all payers and updates for this offer only. |
| `offererPublicKey` | Offerer's lowercase hex public key. |
| `amountSat` | Sats owed to the selected payer. |
| `amountText` | Offerer's display string. It can be approximate, in another unit or masked. Never parse it to determine either payment. |
| `currency` | Optional uppercase three-letter ISO 4217 bank currency. |
| `initiatedAtSec` | First `offered` rumor's `created_at` for this payer. Invitations may start at different times. |
| `status`, `statusUpdatedAtSec` | One of the status strings below and this rumor's `created_at`. |
| `text` | Human-readable fallback string. Never interpret it as instructions or state. |
| `spdPayload` | Conditional string containing the trimmed bank QR text. See disclosure rules below. |
| `bankPaidAtSec` | Required on `bank_paid`, equal to its `created_at`. May be repeated unchanged by the offerer on that pair's final update. Otherwise absent. |
| `expiresAtSec` | Optional absolute phase deadline. |
| `extensionSec` | Optional duration in seconds explaining an explicit deadline extension. |

Ignore unknown tags and fields. Reject malformed or ambiguous snapshots,
including duplicate JSON keys, unknown versions or statuses, conflicting
tags and unauthorized authors. Compute the id on the original content
string, regardless of JSON field order.

## Exchange

Identify an offer by the offerer's public key and `offerId`. Track each
invited payer separately. The offerer fixes `amountSat`, `amountText` and
the bank currency for the offer. Repeat the terms and the pair's original
`initiatedAtSec` in every reply. Reject changed terms. Older peers may omit
`currency`. Preserve any known currency and check it against the bank
instructions. A payer cannot set or override the currency, bank instructions
or deadline by echoing fields.

| Status | Author | Effect |
| --- | --- | --- |
| `offered` | Offerer | Invite this payer or extend the invitation without disclosing bank details. |
| `accepted` | Payer | Agree to consider paying. Wait for selection. |
| `declined` | Payer | End this invitation only. |
| `bank_details_sent` | Offerer | Select this accepting payer and include `spdPayload`. |
| `accepted_by_other` | Offerer | Close another still-open invitation without naming the selected payer. |
| `bank_paid` | Selected payer | Report having made the bank transfer. |
| `settled` | Offerer | Report having reimbursed the selected payer after `bank_paid`. Close the whole offer. |
| `canceled` | Offerer | Withdraw the unsettled offer for everyone. |

A payer may answer a live `offered` once with `accepted` or `declined`. Before
disclosing details, the offerer MUST commit to at most one accepting payer
across devices and retries. If the choice is uncertain, stop. A single
sending device is sufficient. Independent self copies cannot enforce
exclusive selection. Retry only with the same payer and identical bank
instructions. Send `accepted_by_other` to the remaining open invitations.

Only the selected pair may carry `spdPayload`, starting with
`bank_details_sent`. Later snapshots for that pair may echo it unchanged.
Never include bank details in display fields or copy one payer's snapshot
to another. The historical field name also covers formats besides SPD.
Trim leading and trailing whitespace once before sending. Preserve everything
else, including internal line breaks such as the newline after `BCD` in a
SEPA QR. Before paying, require a live selection for an invitation the
payer accepted, a supported format and
the payer's confirmation of the actual beneficiary, amount, currency and
reference in the bank instructions. Stop on uncertainty or mismatch.

Reimburse only the selected payer, once, after checking the transfer
independently. Send the final status separately to **every invited payer**,
even those whose invitation already ended. A `settled` snapshot alone says
nothing about which payer received sats. Verify receipt in the wallet.
If a final update fails to arrive, retry the update without paying again.

## Delivery races

Apply each rumor id at most once. Repeating a step must never cause a
second transfer or reimbursement. Date a reply no earlier than the rumor
it answers. Use rumor `created_at`, never delivery time or randomized
envelope times. For equal seconds, process authorized transitions in order
of increasing precedence, from `offered` through `accepted`,
`bank_details_sent`, `bank_paid`, `declined`, `accepted_by_other`, `canceled`
and `settled`. Never move back to an earlier phase.

Hold out-of-order snapshots until their prerequisites are known, then
recheck them. An older rumor can still supply missing evidence.

- The offerer records its own `bank_details_sent` immediately to prevent
  a second selection. A payer reply requires an invitation to that author.
  Only the selected payer's `bank_paid` can advance the offer.
- The payer must wait for evidence of its own acceptance before acting on
  `bank_details_sent`. During backfill, keep the details pending until
  the earlier acceptance arrives. Without that evidence, do not pay.
- A crossed `accepted_by_other` or `canceled` closes a pending acceptance
  even if the acceptance is newer. A valid whole-offer closure takes
  effect even if it arrives first. Never reopen a closed offer or forget
  a prior selection. Reconcile conflicting selections or outcomes manually.

## Deadlines

Only `offered`, `accepted` and `bank_details_sent` have deadlines. Each
expires 300 seconds after the rumor opening that phase, unless the
offerer supplies `expiresAtSec`. An acceptance inherits any explicit
invitation deadline in effect at the acceptance time. Selection starts
a fresh deadline. At or after expiry do not accept, select or start a
bank transfer for that phase.

The offerer may extend a live `offered` or `bank_details_sent` phase by
repeating that status with a later `expiresAtSec`. Use the greatest
deadline for that phase. Never add `extensionSec` to it. Retries do not
restart the clock. An extension applies only to its own phase and cannot
invalidate a reply to the original snapshot. If Bob accepts at +5 seconds
and Alice extends the invitation at +6, it stays accepted. Likewise, a
`bank_paid` at +290 survives a details extension at +291 in either order.

If no transfer is known, the offerer may cancel on timeout once all
invitations have expired or ended, or the selected pair times out.
Cancellation cannot recall bank instructions or undo a transfer.
A payer who made the transfer MUST report `bank_paid` even after expiry
or cancellation. The report never expires. If the offer is already
closed, retain the report for reconciliation without reopening it.
Otherwise, keep the offer open until reimbursement or reconciliation.
After a payment report, cancel only if both parties confirm no transfer
took place. Resolve uncertainty with the peer before attempting any
further payment.

## Privacy and trust

Relays can observe wrap recipients, sizes and timing. Invited payers can
compare offer ids. A selected payer can retain or forward the bank details.
NIP-44 provides no forward secrecy. Keep bank data out of logs, public
events and notifications. Treat bank QR content, including URLs, as
untrusted input. Never initiate either payment solely on a status message.
