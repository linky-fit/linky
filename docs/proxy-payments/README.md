# Proposing private proxy payments on Nostr

[XX.md](./XX.md) is a standalone draft Nostr Implementation Possibility
(NIP). [24135.yaml](./24135.yaml) describes the inner rumor for the kind
registry. Neither identifier is reserved. This directory is a proposal for
review in Linky. Upstream submissions are separate.

## Where the standard stops

[NIP-69](https://github.com/nostr-protocol/nips/blob/master/69.md) publishes
orders to a shared market. [Mostro](https://mostro.network/docs-english/how-it-works.html)
coordinates trades through a node and a hold invoice. Here the offerer
privately invites known peers to pay a third party. Only one learns the
bank details. That selection and the race between replies are the parts
clients need to agree on.

| Shared behavior | Left to implementations |
| --- | --- |
| [NIP-17 inboxes](https://github.com/nostr-protocol/nips/blob/master/17.md) and [NIP-59 gift wraps](https://github.com/nostr-protocol/nips/blob/master/59.md) | How to find and trust peers, advertise currencies, schedule invitations or notify people |
| Snapshot fields, author roles, deadlines, single selection and final outcomes | Pricing, choice among acceptances, storage, locks, retry schedules and ordering of copy publication |
| Passing intact bank instructions only to the selected payer | Supported [bank QR formats](../../packages/proxy-payment/docs/bank-qr.md), bank apps and verification procedures |
| Agreed reimbursement in sats and its reported outcome | Wallet, mint, fees and reimbursement method. [NIP-47](https://github.com/nostr-protocol/nips/blob/master/47.md) and [NUT-18](https://github.com/cashubtc/nuts/blob/main/18.md) cover separate wallet and payment request concerns. |

### Compatibility with Linky

The [wire codec](../../packages/linkstr/docs/payment-kinds.md#bank-offers)
already emits kind `24135` with the two literal Linky markers. Changing either
would make deployed clients drop messages. The private JSON snapshots also
preserve the existing offer history. Linky's encoder fixes field order and
includes an opaque `client` id. Readers hash the exact received string.
New senders can omit that tag to avoid confusion with
[NIP-89 attribution](https://github.com/nostr-protocol/nips/blob/master/89.md#client-tag).
Linky's push marker, kind `24133` payment notice, listings document and
Cashu token delivery are outside this proposal.

The draft describes a stricter profile of the [current exchange](../../packages/proxy-payment/docs/offers.md).
Linky can display incomplete older messages and accepts some inconsistent
metadata the draft rejects. Its local reservation and self-copy-first send
help recover from failure but cannot arbitrate independent devices.
Linky also checks for mutual contacts before sending, accepting and
disclosing details. A compatible codec alone won't satisfy that policy.

Linky's timestamp ordering can let a later extension hide an acceptance
or payment report. Simultaneous extensions can depend on delivery order.
Linky also times out `bank_paid`, so it can cancel an offer after payment
or drop a late report. The draft keeps the reply, takes the greatest
deadline and leaves payment reports untimed. Do not claim full conformance
or count two packages as two clients.

### Kind number overlap

`24135` falls in [NIP-01's ephemeral range](https://github.com/nostr-protocol/nips/blob/master/01.md#kinds).
Only kind `1059` reaches relays here. [Noauth's enclave client](https://github.com/nostrband/noauth/blob/4d3f9a12ed036f6fea6965fc8a303c779ea1bd16/packages/backend/src/enclave.ts#L8-L22)
also uses `24135` for a remote signer. The proposed schema applies only
to decrypted proxy payment rumors. A global relay rule for `24135` could
reject unrelated traffic.

## How to submit

1. Recheck the [NIPs](https://github.com/nostr-protocol/nips), the
   [registry](https://github.com/nostr-protocol/registry-of-kinds/blob/master/schema.yaml)
   and open PRs in [both](https://github.com/nostr-protocol/nips/pulls)
   [repositories](https://github.com/nostr-protocol/registry-of-kinds/pulls)
   for equivalent proposals and kind conflicts. Search for `24135`,
   `bank_payment_offer` and proxy payments. Coordinate any collision before
   changing a deployed identifier.
2. Fork [nostr-protocol/nips](https://github.com/nostr-protocol/nips).
   Branch from current `master`, copy only [XX.md](./XX.md) to the root and
   change the NIP links to relative paths such as `17.md`. Add
   `- [NIP-XX: Private Proxy Payments](XX.md)` to the README list.
   Use `XX` as a placeholder until a free identifier is agreed, then update
   the filename, heading, list entry and links together. Upstream NIPs are
   [public domain](https://github.com/nostr-protocol/nips#license).
3. Open a PR for feedback. Describe the two-acceptance example, explain the
   difference from NIP-69, link the implementation at a specific commit and
   state what has actually been tested. Existing relays see only kind
   `1059`. No new relay messages are required.
4. Raise the overlap with [registry maintainers](https://github.com/nostr-protocol/registry-of-kinds#how-to-add-a-kind).
   Agree on a way to represent the rumor separately before proposing a
   global entry. If the registry cannot distinguish the two uses, keep
   the schema local pending agreement on a distinct kind and migration.
   For a separate registry PR, insert the indented block from [24135.yaml](./24135.yaml)
   under the existing `kinds:` in `schema.yaml`, keeping numeric order.
   Run `printf '' | nak validate --schema ./schema.yaml` from the registry
   checkout with [nak](https://github.com/fiatjaf/nak). Also pipe the
   example rumor as one line into the same validator. Link the NIP PR,
   known implementations and any verifiable usage figures. Cross-link both
   PRs. The schema checks tag shapes and JSON syntax. Clients must still
   enforce the two participants, content, authorization and transitions.

## Evidence for acceptance

Upstream [welcomes early discussion](https://github.com/nostr-protocol/nips#how-this-repository-works).
Its [acceptance criteria](https://github.com/nostr-protocol/nips#criteria-for-acceptance-in-this-repository)
call for two full client implementations and a relay where applicable,
backward compatibility and a single interoperable approach. A second
client has yet to be demonstrated here.

Run these cases with two clients in both roles, test identities and
synthetic bank instructions. Record versions, relay support and outcomes
without publishing private traffic. No real money is needed.

- Recompute the example rumor id. At Unix time `1758200000`, Bob should see
  one open invitation for 10,000 sats. Alice's self copy identifies Bob.
  At `1758200300` the unanswered invitation expires.
- Invite Bob and Carol. Cross both acceptances with selection of Bob.
  Only Bob gets instructions. Deliver Carol's `accepted_by_other` before
  her later acceptance echo. Her invitation stays closed.
- Replay Bob's `bank_paid` before the details self copy and again after it.
  Simulate reimbursement once, lose the first `settled` publication and
  retry. Both peers see closure. Only Bob receives the simulated payment.
- Cross an extension with an acceptance and then with a payment report.
  Both replies must survive in either delivery order. On Bob's second
  device, deliver details before his acceptance and check that he must wait.
- Delay `bank_paid` past the details deadline. The report still requires
  verification. If cancellation arrived first, retain the report for
  reconciliation and keep the offer closed.
- Try a changed sat amount, wrong author, mismatched tag and unsupported
  bank QR. None may lead to payment. Cancel before delayed details arrive
  and confirm they cannot reopen the offer.
