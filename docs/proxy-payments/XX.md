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

Each message describes one step between one offerer and one payer.
Use a distinct unsigned kind `24141` rumor for each pair, even when sending
the same offer to many payers. Never publish it directly. The ephemeral
range of the inner kind has no effect on relay storage. Relays store
only the outer gift wraps.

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
identity before decrypting. Verify the kind `13` seal's id and signature
before decrypting it. Check that the kind `24141` rumor's `pubkey` matches
the seal signer and its `id` matches the [NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md)
hash of the received rumor. Reject any failure. A self copy records the
author's own action. Neither a self copy nor relay acceptance proves delivery.

## Message format

Here is Alice's first rumor to Bob, before encryption.

```json
{
  "id": "8882a1c8be904f861182a7b9f61a9efdbd2981469a3a5df3b2ea65a499e4b16d",
  "pubkey": "79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798",
  "created_at": 1758200000,
  "kind": 24141,
  "tags": [
    ["p", "c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5"],
    ["offer", "974b7af1-98c3-4629-acc0-a47aa3d32d07"],
    ["status", "offered"],
    ["sat", "10000"],
    ["fiat", "250.00", "CZK"],
    ["expires", "1758200300"]
  ],
  "content": ""
}
```

Include each tag exactly once with the arity shown, except that `expires`
is required only on `offered`, `bank_details_sent` and `extended` and
forbidden otherwise.
Ignore tag order and unknown tags. Reject malformed messages, unknown
statuses and duplicate recognized tags.

| Tag | Value |
| --- | --- |
| `p` | The other participant's lowercase hex Nostr public key. It differs from the author. One of these keys must belong to the reader. |
| `offer` | Fresh opaque id chosen by the offerer, preferably a random UUID. Use 1–128 ASCII letters, digits or characters from `-._~`. |
| `status` | One step from the table below. |
| `sat` | Reimbursement in whole sats. |
| `fiat` | Positive bank amount in major units and uppercase three-letter ISO 4217 currency code. Use 1–15 digits before the decimal point, no redundant leading zeros and exactly two fractional digits. Only currencies with two minor-unit digits are supported. |
| `expires` | Absolute deadline in Unix seconds, strictly after the rumor's `created_at`. |

Use ASCII decimal strings for numbers in tags. `sat` and `expires` are
integers from 1 to 9007199254740991 without leading zeros. Compare amounts
exactly. `content` is the empty string except on `bank_details_sent`, where
it is the nonempty, trimmed bank QR text itself.

## Exchange

The status determines which of the two participants authored the message.
For example, Bob accepts by setting `p` to Alice, changing `status` to
`accepted`, dropping `expires` and repeating `offer`, `sat` and `fiat`.
Alice checks that she invited Bob on those terms.

Identify the offer by the offerer's public key and `offer`. Use the same id
and terms across all invitations and replies. Track each payer separately.
Reject changed terms and actions outside the author's role. The same id
under a different offerer identifies a separate offer.

| Status | Author | Effect |
| --- | --- | --- |
| `offered` | Offerer | Invite this payer or extend the invitation without disclosing bank details. |
| `accepted` | Payer | Agree to consider paying. Wait for selection. |
| `declined` | Payer | End this invitation only. |
| `bank_details_sent` | Offerer | Select this accepting payer and include the bank QR. |
| `accepted_by_other` | Offerer | Close another still-open invitation without naming the selected payer. |
| `extended` | Payer | Move the deadline of the current invitation, acceptance or selection to a later `expires`. Changes nothing else. |
| `bank_paid` | Selected payer | Report having made the bank transfer. |
| `settled` | Offerer | Report having reimbursed the selected payer after `bank_paid`. Close the whole offer. |
| `canceled` | Offerer | Withdraw the unsettled offer for everyone. |

A payer may answer a live `offered` once with `accepted` or `declined`. Before
disclosing details, the offerer must commit to at most one accepting payer
across devices and retries. If the choice is uncertain, stop. A single
sending device is sufficient. Independent self copies cannot enforce
exclusive selection. Retry only with the same payer and identical bank
instructions. Send `accepted_by_other` to the remaining open invitations.

Bank instructions are the text a bank app would scan, for example Czech
QR Platba (`SPD*`), an EPC SEPA transfer (`BCD` on the first line),
PAY by square, a payme.sk payment link or a Brazilian Pix BR Code.
Choose a format both parties can use. Currency alone does not imply
support. A sample `bank_details_sent` for the invitation above would
carry `SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK` as content.

Only send the QR to the selected payer. Trim leading and trailing whitespace
once before sending. Preserve everything else, including internal line
breaks such as the newline after `BCD` in a SEPA QR. Never include bank
details in tags. Before paying, require a live selection for an invitation
the payer accepted, a supported QR format and an exact match of the bank
amount and currency. Show the beneficiary, amount, currency and reference
for the payer to confirm in the bank app.

If the instructions are unreadable, incomplete or inconsistent, do not pay. Tell the offerer privately. After confirming that no transfer was
made, the offerer cancels and uses a fresh offer id for any replacement.

Reimburse only the selected payer, once, after checking the transfer
independently. Send the final status separately to **every invited payer**,
even those whose invitation already ended. A `settled` message alone says
nothing about which payer received sats. Verify receipt in the wallet.
If a final update fails to arrive, retry the update without paying again.

## Delivery races

Apply each rumor id at most once. Repeating a step must never cause a
second transfer or reimbursement. Follow the exchange order above, even
when messages arrive in reverse order or clocks disagree. Never move
back to an earlier phase. Hold early messages until their prerequisites
are known, then recheck them.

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

An acceptance inherits its invitation's deadline. Selection sets a new
one. At or after the applicable deadline do not accept, select or
start a bank transfer. Use Unix time, never randomized envelope timestamps.

Either participant may extend a live deadline. The offerer repeats
`offered` or `bank_details_sent` with a later `expires` and a recomputed
rumor id, and may repeat `offered` for a payer who already accepted. The
payer sends `extended`. It needs no consent and binds nobody to pay. The
offerer can still withdraw the offer.
Use the sender’s own clock for `created_at`, even for same-second updates.
Use the greatest deadline seen for that pair, in whatever order messages
arrive. A retry preserves the deadline. An extension cannot invalidate a reply. If Bob accepts at +5
seconds and Alice extends the invitation at +6, it stays accepted.
Likewise, a `bank_paid` at +290 survives a details extension at +291
in either order.

Before selection the offerer may cancel at any time, including
automatically once every invitation has expired or ended. After selection, never cancel automatically on timeout.
Cancellation cannot recall bank instructions or undo a transfer.
A payer who made the transfer must report `bank_paid` even after expiry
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
