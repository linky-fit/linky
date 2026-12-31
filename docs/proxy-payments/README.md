# Proposing private proxy payments on Nostr

[XX.md](./XX.md) is a standalone draft Nostr Implementation Possibility
(NIP). [24141.yaml](./24141.yaml) describes the inner rumor for the kind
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
| [NIP-17 inboxes](https://github.com/nostr-protocol/nips/blob/master/17.md) and [NIP-59 gift wraps](https://github.com/nostr-protocol/nips/blob/master/59.md) | How to find and trust peers, advertise currencies or notify people |
| Message fields, author roles, deadlines, single selection and final outcomes | Pricing, choice among acceptances, storage, locks, retry schedules and ordering of copy publication |
| Passing intact bank instructions only to the selected payer | Supported [bank QR formats](../../packages/proxy-payment/docs/bank-qr.md), bank apps and verification procedures |
| [Recommended features](./XX.md#recommended-features): staggered invitations, a one-tap extension and proof of payment | Whether to offer them, the delay between invitations, the length of an extension and the file host |
| Agreed reimbursement in sats and its reported outcome | Wallet, mint, fees and reimbursement method. [NIP-47](https://github.com/nostr-protocol/nips/blob/master/47.md) and [NUT-18](https://github.com/cashubtc/nuts/blob/main/18.md) cover separate wallet and payment request concerns. |

### Linky implementation

The [codec](../../packages/linkstr/docs/payment-kinds.md#bank-offers) and
[offer rules](../../packages/proxy-payment/docs/offers.md) use proposed
kind `24141`. It replaces Linky's private kind `24135`, also used by
[Noauth](https://github.com/nostrband/noauth/blob/4d3f9a12ed036f6fea6965fc8a303c779ea1bd16/packages/backend/src/enclave.ts#L8-L22).
[Goblin](https://docs.goblin.st/features/authorize-sessions.html) also uses
`24140`. Only kind `1059` reaches relays. Old clients cannot participate. Finish
outstanding offers before upgrading both peers. Never resend an old offer
under a new id without checking whether the bank transfer already happened.

The NIP leaves trust to the participants. **Testing with Linky requires
mutual contacts.** Linky must have saved the other person and be able
to read their [kind 34133 encrypted listings](../../packages/linkstr/docs/listings.md)
before inviting them, accepting or disclosing instructions. A second
client needs to publish that document for a full test with Linky.
Linky’s optional `["linky", "bank_payment_offer"]` tag, push notifications,
kind `24133` payment notices, five-minute default and Cashu payment
method are outside the NIP.

Of the recommended features, Linky has staggered invitations (up to 30
seconds apart) and the `+1 min` button. It does not yet attach a proof of
payment to an offer.

Linky pins the payer on one device and requires that device for
reimbursement. It records the outcome locally and uses authenticated
inbox history to retry missed final messages without another debit. After a crash with an uncertain payment,
check wallet history and reconcile with the payer before paying manually.

The invitation shows the reimbursement in the payer's display unit and
only names the currency of the bank transfer, whose exact amount comes with
the bank details. The phone screenshots show it from
[a contact](./screenshots/after-invite.png) and from
[someone the payer no longer has as a contact](./screenshots/after-invite-unknown.png).
Before this change it was [anonymous](./screenshots/before-invite.png).

## How to submit

1. Recheck the [NIPs](https://github.com/nostr-protocol/nips), the
   [registry](https://github.com/nostr-protocol/registry-of-kinds/blob/master/schema.yaml)
   and open PRs in [both](https://github.com/nostr-protocol/nips/pulls)
   [repositories](https://github.com/nostr-protocol/registry-of-kinds/pulls)
   and public client and relay documentation for conflicts. Search for `24141`,
   `bank_payment_offer` and proxy payments. Coordinate any collision before
   using a new identifier.
2. Fork [nostr-protocol/nips](https://github.com/nostr-protocol/nips).
   Branch from current `master`, copy only [XX.md](./XX.md) to the root and
   change the NIP links to relative paths such as `17.md`. Add
   `- [NIP-XX: Private Proxy Payments](XX.md)` to the README list.
   The flow diagram is Mermaid, which GitHub renders. No upstream NIP uses
   it yet, so be ready to replace it if reviewers object.
   Use `XX` as a placeholder until a free identifier is agreed, then update
   the filename, heading, list entry and links together. Upstream NIPs are
   [public domain](https://github.com/nostr-protocol/nips#license).
3. Open a PR for feedback. Describe the two-acceptance example, explain the
   difference from NIP-69, link the implementation at a specific commit and
   state what has actually been tested. Existing relays see only kind
   `1059`. No new relay messages are required.
4. Follow the [registry instructions](https://github.com/nostr-protocol/registry-of-kinds#how-to-add-a-kind)
   in a separate PR. Insert the indented block from [24141.yaml](./24141.yaml)
   under the existing `kinds:` in `schema.yaml`, keeping numeric order.
   Run `printf '' | nak validate --schema ./schema.yaml` from the registry
   checkout with [nak](https://github.com/fiatjaf/nak). Also pipe the
   example rumor as one line into the same validator. Link the NIP PR,
   known implementations and any verifiable usage figures. Cross-link both
   PRs. The schema checks basic tag shapes. Clients must still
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
  Both replies must survive in either delivery order. Repeat it with the
  payer's `extended`. Both peers end on the later deadline. On Bob's second
  device, deliver details before his acceptance and check that he must wait.
- Delay `bank_paid` past the details deadline. The report still requires
  verification. If cancellation arrived first, retain the report for
  reconciliation and keep the offer closed.
- Invite Bob, then Carol 10 seconds later. Both invitations carry the same
  deadline. Repeat it with Bob accepting before Carol's turn. Carol
  receives nothing.
- Send a proof of payment before its `bank_paid` arrives and again from
  Carol. Alice sees only Bob's proof with the offer. It triggers no
  reimbursement.
- Try a changed sat amount, wrong author, duplicate tag and unsupported
  bank QR. None may lead to payment. Cancel before delayed details arrive
  and confirm they cannot reopen the offer.
