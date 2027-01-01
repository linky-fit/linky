# Linky

Linky is a local-first app where contacts, private Nostr conversations and a Cashu/Lightning wallet live together, so paying someone is part of talking to them. This glossary fixes the words we use for its domain.

## Identity and people

**Recovery seed**:
The user's SLIP-39 secret. It restores the wallet, Evolu data and derived identity.
_Avoid_: mnemonic, backup phrase, master key

**Cashu seed**:
The key material derived from the recovery seed that wallet proofs are generated from.
_Avoid_: wallet mnemonic

**Identity**:
The Nostr key pair the user appears as to others.
_Avoid_: account, user, profile

**Derived identity**:
The identity whose key comes from the recovery seed; the account uses it unless a custom identity is active.
_Avoid_: default identity

**Custom identity**:
An identity whose secret key the user pasted in instead of deriving it from the recovery seed.
_Avoid_: imported account, nsec login

**External identity**:
A Nostr identity whose private key stays in a signer such as Amber. The device remembers the public key and which signer app to use. After restoring Linky, connect the signer again on that device.

**Attached identity**:
The custom identity a device keeps after the user switched back to the derived one, so it can be used again or removed; a device holds at most one.
_Avoid_: saved nsec, secondary account

**Profile**:
The public metadata an identity publishes about itself, such as name, picture and lightning address.
_Avoid_: user info, card

**Contact**:
A person the user saved, known by their public key.
_Avoid_: friend, buddy, user

**Deleted contact**:
A contact the user removed with one tap; the row and its messages stay, the toast offers to undo it, and an incoming message newer than the deletion brings the contact back. Nothing lists deleted contacts.
_Avoid_: archived contact, hidden contact

**Profile link**:
A `linky.fit/p/<name or npub>` page the user shares; opening it in Linky saves the user as a contact and opens the conversation, after onboarding if needed.
_Avoid_: invite link, share link

**Override**:
A contact field the user set by hand, which the peer's profile no longer changes.
_Avoid_: custom name, alias

**Peer**:
The other party of a conversation or offer, whether or not they are a contact.
_Avoid_: counterparty, remote user, other side

**Unknown sender**:
A peer with a conversation who is not a contact, because they wrote to the user or the user opened them from a search or a listing; they stay outside contacts until the user adds them, and their messages move into the conversation once the sender becomes a contact.
_Avoid_: stranger, anonymous contact

**Block**:
A private decision to stop communication from a peer and hide listings they author or pass on. Blocking a saved contact removes it from the contact list. The block syncs to other devices using the same identity.

**Report**:
A signed warning about a person or one listing, shared encrypted with direct contacts except the person concerned. Contacts see who reported it. Withdrawing a report leaves the block or hide in place.

## Messaging

**Conversation**:
The ongoing exchange between the user and one peer or a fixed set of peers.
_Avoid_: chat, thread, room

**Group conversation**:
A private conversation with two or more peers. Its participants identify it. Choosing a different set starts a separate history, even if the name stays the same. A contact group is a label on contacts and has no shared messages.
_Avoid_: group chat, room, channel

**Participant**:
One identity in a group conversation, including the user.

**Group name**:
The name every participant sees for a group conversation: the newest NIP-17 subject its messages carry. Renaming sends a message with the new subject, whose text announces the rename to clients that ignore subjects.
_Avoid_: group title, room name

**Pinned conversation**:
A direct or group conversation the user pinned above the others in the contacts tab; the pin syncs to all the user's devices.
_Avoid_: favorite chat, starred conversation

**Message**:
One piece of content sent in a conversation: text, a cashu token, a payment request or attachments.
_Avoid_: post, note, event

**Edit**:
A newer version of an own message that replaces its text but keeps its identity, so reactions and replies still point to it.
_Avoid_: correction, revision

**Deleted message**:
A message either participant deleted for both sides: its text and reactions go at once and a placeholder keeps its place in the chat, while the peer gets a deletion request to do the same.
_Avoid_: unsent message, retracted message, recalled message, removed message

**Reaction**:
An emoji a participant attaches to a message.
_Avoid_: like, emote

**Attachment**:
A file sent as its own message; only PDFs are supported.
_Avoid_: file message, upload

**Read cursor**:
The point in a conversation, expressed as a message time, up to which one side has read; it only moves forward.
_Avoid_: unread flag, read marker

**Seen receipt**:
A signal telling the peer how far the user has read, updating the peer's view of the user's read cursor.
_Avoid_: read receipt, double tick

**Relay**:
A Nostr server that stores and forwards events; the user has separate read and write relays.
_Avoid_: server, node

**Rumor**:
The unsigned inner event that carries a message's content; its id is the message's lasting identity.
_Avoid_: payload, inner message

**Gift wrap**:
The encrypted envelope a rumor travels in, so relays see only ciphertext and a recipient.
_Avoid_: encrypted event, DM event

**Self copy**:
The gift wrap of a send addressed to the user, which is how their other devices learn about it.
_Avoid_: backup copy, sent copy

**Recipient copy**:
The gift wrap of a send addressed to a peer. A group message has one recipient copy per peer and counts as delivered only once a relay has accepted each one.
_Avoid_: peer copy

**Own echo**:
The user's own send coming back from a relay; it confirms a pending message and is never shown as an incoming one.
_Avoid_: loopback, self message

**Plain event**:
A signed, public Nostr event published as-is, such as a profile or relay list.
_Avoid_: public message, unencrypted message

**Outbox**:
The durable queue that keeps retrying sends until a relay accepts them.
_Avoid_: send queue, retry queue

**Backfill**:
Events a relay replays from storage when the user connects, as opposed to **live** events that arrive afterwards; only live events interrupt the user.
_Avoid_: history sync, catch-up

**Inbox cursor**:
The time up to which a device has fetched and stored the identity's incoming gift wraps; the next start fetches from there, and it syncs, so a restored device starts where another one left off.
_Avoid_: since, checkpoint, last seen

**Block list**:
The peers the user blocked; nothing they send is shown or stored. Each device keeps its own, with the time of every block and unblock, and merges it with the mute list: per peer the later change wins, so a block or an unblock on one device reaches the others.
_Avoid_: ban list, ignore list

**Mute list**:
The block list as the identity publishes it in a plain event, which is how the user's other devices learn it.
_Avoid_: blocklist event, kind 10000

**Push marker**:
A plaintext tag on a gift wrap that asks the push service to notify the recipient; it deliberately reveals that much metadata.
_Avoid_: notification flag

**Payment notice**:
A wake-up signal telling a peer that the user just paid them in the conversation; it carries no value itself.
_Avoid_: payment message, payment receipt

## Wallet

**Mint**:
A Cashu server that issues and redeems ecash for Lightning payments; the wallet holds funds at one or more mints.
_Avoid_: bank, custodian, server

**New mint**:
A mint the user has not chosen to trust. Payments from new mints are claimed immediately and stay outside the balance until the user trusts the mint or moves the funds to a trusted mint.

**Dismissed payment**:
A payment from a new mint that the user has hidden from review. Its funds stay in the wallet and the user can restore the reminder from Mints.

**Trusted mint**:
A mint whose funds the user includes in the balance and can spend on payments. Choosing a default mint or offering a mint on payment requests also trusts it. Holding a balance alone does not.

**Default mint**:
The trusted mint chosen for new funds. A wallet can have none. Changing it never moves existing balances.
_Avoid_: primary mint, main mint

**Test mint**:
A mint that issues ecash without real Lightning behind it, hidden from balances unless the user allows test mints.
_Avoid_: fake mint, dev mint

**Proof**:
One unit of ecash the wallet holds at a mint.
_Avoid_: coin, note

**Token**:
Proofs encoded as shareable text, which whoever claims it first can redeem.
_Avoid_: ecash string, cashu link, voucher

**Balance**:
The sum of the user’s available proofs at trusted mints.
_Avoid_: funds, total

**Spendable balance**:
The largest balance at a single trusted mint, because one payment never spans mints.
_Avoid_: available balance

**Topup**:
Adding funds to the wallet by paying a Lightning invoice that a mint turns into proofs.
_Avoid_: deposit, charge, fund

**Melt**:
Paying a Lightning invoice with proofs the mint redeems.
_Avoid_: withdrawal, cash out, payout

**Autoswap**:
Moving funds from one mint to another by melting at the source and topping up at the target. The user can authorize a single move or choose to always swap new payments from a particular mint.
_Avoid_: transfer, rebalance, migrate funds

**Send**:
Turning proofs into a token for someone else to claim.
_Avoid_: pay, transfer

**Envelope**:
Proofs set aside at one mint for one payment, named by a key; every device derives the same envelope from the key, so the mint funds it once and the payment goes out at most once.
_Avoid_: reservation, escrow, locked funds

**Receive**:
Redeeming a token at its mint into the user's own proofs.
_Avoid_: claim, redeem, accept

**Deferred receive**:
A token kept because its mint could not be reached, loaded or asked when it arrived; any device receives it once the mint answers.
_Avoid_: parked token, queued claim

**Discard**:
Giving up a deferred receive at the user's request; nothing is received, so the token's value is gone unless the user kept its text.
_Avoid_: forget, cancel, delete

**Operation**:
A recorded wallet action (topup, melt, autoswap, send, receive or deferred receive) and its progress; operations are never deleted.
_Avoid_: job, task

**Pending operation**:
An operation waiting for the mint's final answer, which any of the user's devices can finish later.
_Avoid_: in-flight payment, stuck payment

**Transaction**:
An entry in the payment history the user sees; it is a view of the wallet's operations and on-chain transfers, not the source of truth.
_Avoid_: payment, operation, record

**Lightning address**:
An email-like address anyone can pay over Lightning. Anyone can put any address in their profile, so it never identifies a contact.
_Avoid_: LN address, LUD-16

**npub.cash**:
The hosted service that gives each identity a lightning address paying into the user's wallet.
_Avoid_: address service, custodial address

**Payment request**:
A NUT-18 request to be paid at one of the mints it lists, or any mint if it lists none, usually for a stated amount, sent as a message or shown as a QR code; once received it cannot be changed.
_Avoid_: invoice, bill, request for payment

**Request id**:
The id a payment request carries and its payment repeats; the only link between the two. It is not the id of the message that carried the request.
_Avoid_: payment id, request message id

**Note**:
The free text the user attaches to a payment or payment request, carried as the bolt11 description, the token memo, the LNURL comment or the request description, and kept on the transaction.
_Avoid_: memo, comment, message, label

**Label**:
The private text the user gives a transaction to recognize it in the history. The user can change or remove it at any time; it syncs to the user's devices, never reaches the other side, and leaves the transaction's note as it was.
_Avoid_: note, tag, title, category

**Auto-pay limit**:
The amount up to which invoices and payment requests are paid without asking.
_Avoid_: spending limit, confirmation threshold

**LNURL-auth login**:
Linky signing the user into another website with a key derived from their identity.
_Avoid_: Lightning login, wallet login

**Connected app**:
Another Nostr app the user logged in to with their identity over NIP-46: Linky keeps the key and answers the app's requests as its remote signer, for as long as the app stays connected and Linky is open on any of the user's devices. The connection belongs to the identity and syncs with the account: every open device shows a request that needs an answer, and the first answer closes it on all of them. An identity whose key an external signer holds has none. It starts from the app's `nostrconnect://` link or from a one-use `bunker://` link the user makes in Linky. A few kinds of public post need no question and for the rest Linky asks; the user decides per action, or for everything at once, what needs no question, and that applies on all their devices. Changes to the profile, relay lists and nutzap info, and deletions, always ask. The app's name and address are its own unverified claims.
_Avoid_: nostr login, bunker login, signer session, paired client

**Nostr Connect login**:
Linky signing the user into another website with their identity in one NIP-46 exchange, started by scanning or opening the site's `nostrconnect://` link; nothing stays connected afterwards. It is a **Linkauth login** over relays. Linky refuses it for an origin that publishes a **domain document**: any page can show such a link naming that site, so the site's own `#linkauth` link is the way in.
It is recognized by the link asking to sign kind 24139 or 24138; any other link makes a **connected app**.
_Avoid_: nostr login, remote signer session, bunker login

**Linkauth login**:
The user approving, in Linky, one signed login event for a website's **audience**. The site asks either with a `nostrconnect://` link (a Nostr Connect login) or with a `#linkauth` link, which Linky answers only after verifying the site through its **domain document**; the approval proves ownership of the identity to that origin only and lets the site neither post as the user nor read their messages. The identity the site learns is the user's Nostr public key, the same on every site, together with their public profile.
_Avoid_: sign in with Nostr, Nostr SSO, login assertion

**Audience**:
The origin a Linkauth login is bound to: the `o` of a `#linkauth` link, or the origin of the `url` in a `nostrconnect://` link. Linky shows it before the user approves. For a `#linkauth` link Linky marks the origin verified, meaning that origin published a domain document and Linky loaded it from there; the name and icon shown beside it come from that document and are labelled as the site's own claim, since any origin can publish any name. For a `nostrconnect://` link the origin and the name are the site's unverified claims.
_Avoid_: domain, site URL, relying party

**Domain document**:
The small JSON file a site serves at `/.well-known/linkauth.json`, holding its name, icon, receiving key, relays and callbacks. Linky loads it directly from the device when it opens a `#linkauth` link; a site whose document cannot be loaded or does not list the link's callback is **unverified** and the login is not offered at all. Linky also loads it before offering a Nostr Connect login, and refuses that login when the document loads.
_Avoid_: manifest, site profile, identity file

**Delivery**:
How an approved Linkauth login reaches the site. By **callback**, the same-device way, Linky sends the browser back to a page listed in the domain document with the signed login in its URL fragment. By **nostr**, the QR-code way, Linky publishes the signed login, encrypted to the site's receiving key, to the relays in the domain document, and the user finishes on the other device. A denial is sent only by callback.
_Avoid_: redirect, callback mode, relay mode

**Callback**:
The page on the site, listed in its domain document, that a same-device Linkauth login returns the browser to, with the signed login or a denial in its URL fragment.
_Avoid_: redirect URL, return URL

## Proxy payments

**Proxy payment**:
Getting a bank transfer paid by a peer in exchange for sats.
_Avoid_: bank payment, fiat payment, exchange

**Bank QR**:
A scanned bank payment code in SPD, EPC, PAY by square, payme link or Pix format that describes the transfer to be paid.
_Avoid_: payment QR, SPAYD

**Offer**:
A proxy payment request the offerer sends to several peers at once, of whom only one ends up paying.
_Avoid_: bank offer, request, bid

**Offerer**:
The user who holds the bank QR and pays sats to whoever pays it.
_Avoid_: requester, initiator

**Payer**:
A peer an offer was sent to, who may accept it and pay the bank transfer.
_Avoid_: responder, counterparty, recipient

**Stagger**:
Sending an offer to its payers one after another with a delay, rather than all at once.
_Avoid_: drip, throttle

**Settled**:
The end of an offer in which the payer paid the bank transfer and the offerer paid them; **canceled** is the other way an offer ends for everyone.
_Avoid_: completed, finished, done

## Nearby

**Beacon**:
The Bluetooth broadcast a device runs for the user's contacts while the beacon switch is on; it tells mutual contacts that the user is nearby and may carry a trade.
_Avoid_: presence, advertisement

**Nearby**:
A mutual contact whose beacon this device received in the last two minutes.
_Avoid_: in range, close by, presence

**Trade**:
The buy or sell intent, without an amount, that a beacon can carry; shown as "Has cash" or "Needs cash". It is the cash intent as the beacon transmits it: cash offered buys BTC, cash wanted sells it.
_Avoid_: offer (taken by proxy payments), bid, listing

## Collaboration

**Collaboration**:
The bottom-bar section where contacts help each other for bitcoin: proxy payments, cash, goods and services.
_Avoid_: marketplace, exchange, services tab

**Cash intent**:
Whether the user offers cash for bitcoin, wants cash for bitcoin, or neither; a synced setting shared with mutual contacts in the listings document and carried by the beacon as its trade.
_Avoid_: cash status, cash offer, trade (that is the beacon's encoding of it)

**Listing**:
One thing the user offers to, or wants from, their mutual contacts: goods or a service with a title, a price and a unit; a price of zero makes it free, and no price leaves it to be agreed ("dohodou"). Listings live in a synced table and are shared in the listings document.
_Avoid_: offer (taken by proxy payments), ad, classified, product

**Listing audience**:
Who sees one of the user's listings: the **contacts** (the default), the **network** (the contacts and the contacts' contacts) or one contact **group**, whose members alone see it. On the wire, a network listing carries `reach: "network"`.
_Avoid_: visibility, privacy, reach (except as that wire field)

**Passed-on listing**:
A contact's network listing that the user's listings document carries on to the user's own contacts, with its author's public key; it is never passed on further. A reader with whom its author shares directly sees only what the author's own document has, never a passed-on copy. The user passes on what they did not hide, unless they turned passing on off in Settings, which also keeps their contacts from learning who else they have as a contact. A reader who does not have its author as a contact sees, in the list, only the contacts it came through; its detail shows the author too, whom the reader can write to as an unknown sender without adding them.
_Avoid_: relayed listing (relay is a Nostr server), forwarded listing, shared listing (that is the chat copy)

**Hidden listing**:
Someone else's listing the user hid from Goods & services, whether or not its author is a contact; the hide syncs to all the user's devices, and a hidden listing is never passed on. Three distinct direct contacts reporting the same listing also hide it until the user restores it or the count drops below three. A blocked contact's listings, and what they pass on, are not shown at all.
_Avoid_: muted listing, blocked listing (blocking is for people)

**Pinned listing**:
Someone else's listing the user pinned above the other sections of Goods & services; the pin syncs to all the user's devices. Pinning a hidden listing shows it again, and hiding a pinned one unpins it.
_Avoid_: favorite listing, starred listing, bookmarked listing

**Paused listing**:
One of the user's own listings they paused: it stays on their devices but leaves the listings document until they resume it. The pause syncs to all the user's devices; a release older than the pause keeps publishing it.
_Avoid_: inactive listing, draft, archived listing

**Listings document**:
The one addressable Nostr event (kind 34133) in which a user shares their cash intent, listings and passed-on listings; its content is readable only by the contacts the user chose, each through their own key slot that may also carry reports, and a group's listings only by its members. A contact's document reaching the user proves the contact saved them.
_Avoid_: listings event, catalog, shop

**Shared listing**:
The copy of a listing, with its author, that one chat message carries, under the sender's optional note. It is what was discussed: it stays as sent when the author edits or withdraws the listing.
_Avoid_: forwarded offer, listing link

**Mutual contact**:
A contact who also saved the user. Nothing records this; it shows itself in what only a mutual contact can decode: a beacon sighting or a listings document.
_Avoid_: friend, follower, mutual follow

## Recurring payments

**Recurring payment**:
The user's instruction to pay a contact a fixed amount daily, weekly or monthly until it is paused or deleted.
_Avoid_: standing order, subscription, scheduled payment

**Run**:
One payment of a recurring payment, numbered by how many were paid before it; each number has its own envelope, so it is paid at most once. A missed period is paid once and the rest are skipped.
_Avoid_: execution, instance, occurrence

**Rail**:
How every run of a recurring payment reaches the contact, chosen once when it is created: a token sent over Nostr (Cashu) or a melt paying their Lightning address (Lightning).
_Avoid_: payment method, channel

## On-chain transfers

**On-chain transfer**:
Moving bitcoin between the user's wallet and an on-chain bitcoin wallet, as an on-chain send or an on-chain receive; the on-chain operator completes each by hand within 24 hours of accepting it. The UI says "Send to on-chain wallet" and "Receive from on-chain wallet".
_Avoid_: swap, on-chain swap, peg-in, peg-out, withdrawal

**On-chain send**:
An on-chain transfer out: the user pays the transfer amount plus the service fee in ecash the moment they request it, and the on-chain operator pays the transfer amount to the payout address, or returns the ecash when it will not take the transfer. The operator console labels it "Send from Linky".
_Avoid_: send (that is a token), payout, withdrawal

**On-chain receive**:
An on-chain transfer in: the user sends bitcoin within the operator's limits to the deposit address, the deposit sets the transfer amount (the deposit minus the service fee), and the on-chain operator pays it in ecash. Linky shows the deposit as seen, processing (one confirmation) or confirmed (two), never as a count. An older Linky asked for an exact amount instead; the operator still takes those. The operator console labels it "Receive to Linky".
_Avoid_: receive (that is a token), topup, deposit

**On-chain operator**:
The one person who completes on-chain transfers from the operator console; Linky knows them by a fixed npub. The UI never names them: their chat is the user's support chat and carries no transfer state.
_Avoid_: swap operator, exchanger, admin, LSP

**Closed by hand**:
An on-chain transfer the on-chain operator marked completed or cancelled in the console after settling it outside the protocol; it gets no more updates and the user is not told, so Linky keeps showing its last phase.
_Avoid_: resolved, force-closed, archived

**Test transfer**:
An on-chain transfer the on-chain operator marked as a test; the console hides it and leaves it out of the stats.
_Avoid_: dummy transfer, fake transfer

**Waiting for details**:
An on-chain transfer the on-chain operator has not accepted yet, so it has no payment request or deposit address; Linky notifies the user once it has.
_Avoid_: waiting for the operator, pending approval

**Transfer amount**:
The sats the user gets from an on-chain transfer: one of the fixed amounts in the on-chain config for an on-chain send, any amount up to the config's maximum for an on-chain receive; the user pays it plus the service fee.
_Avoid_: swap amount, bucket, receive amount

**Service fee**:
The on-chain operator's percentage of the transfer amount, charged on top of it; the operator also pays the miner fee on payouts.
_Avoid_: swap fee, commission, network fee

**Deposit address**:
The unused Taproot address the on-chain operator derives for an on-chain receive, for the user to send to.
_Avoid_: invoice, receive address

**Reserved deposit address**:
A deposit address of a user's on-chain receive that closed before any deposit; the user may still pay it, and their next on-chain receive gets it again while it stays unused.
_Avoid_: old address, leftover address

**Short deposit**:
An on-chain receive whose deposit address got less than the transfer amount plus the service fee; it cannot complete until enough arrives, and the on-chain operator refunds it otherwise.
_Avoid_: underpayment, partial deposit

**Payout address**:
The user's bitcoin address an on-chain send pays.
_Avoid_: withdrawal address

**Refund address**:
Where the on-chain operator returns an on-chain receive's coins if it cannot complete; the address the user sends from, unless they set a custom refund address.
_Avoid_: return address

**On-chain config**:
The on-chain operator's public NIP-78 event with the service fee, the transfer amounts, the pause switch and the description.
_Avoid_: swap config, swap settings, terms

## Sync and devices

**Device**:
One installation of Linky with its own local copy of the user's data.
_Avoid_: client, instance

**Session**:
The identity secrets, Evolu instance and store one page load runs on; switching identity, restoring or logging out starts a new page load.
_Avoid_: login, auth state

**Evolu relay**:
The server that syncs encrypted data between the user's devices; it never sees plaintext.
_Avoid_: sync server, backend, Evolu server

**Recommended relay**:
A Nostr relay or Evolu relay that linky.fit/recommended-relays lists; every device keeps it configured, and the relays the user added come on top.
_Avoid_: default relay, built-in relay

**Hydrated**:
A device is hydrated once the account's synced data, its shard pointers included, has arrived from an Evolu relay since the app opened. Until then it makes no write the user did not ask for, and a device that restored the account, or cleared its local data, holds the user's writes too.
_Avoid_: synced, bootstrapped, ready

**Complete**:
A scope is complete once the device is hydrated and every shard of the scope it shows, older ones included, has synced since the app opened. A write that would be wrong with a contact, edit or removal still missing waits for it.
_Avoid_: fully hydrated, fully synced

**Device-local**:
State that stays on one device and never syncs, such as wallet counters.
_Avoid_: local-only, cached

**Scope**:
One kind of synced data with its own storage policy: identity, contacts, messages, unknown senders, wallet, transactions or on-chain transfers.
_Avoid_: lane, category, bucket

**Shard**:
One bounded slice of a scope's history; writes go to the newest shard and older ones fill no further.
_Avoid_: lane, partition, page

**Rotation**:
Starting a new shard for a scope once the current one is full.
_Avoid_: rollover, split

**Forget**:
Dropping a scope's older shards from a device; messages, unknown senders' messages and transactions can be forgotten, money and contacts never.
_Avoid_: delete, prune, archive

**Inspector**:
The diagnostic timeline of everything a device did: user actions, relay, mint, sync and push traffic.
_Avoid_: debug log, event log
