import { Inspector, type LinkshuInspectorEvent } from "@linky-fit/linkshu";
import * as Lstr from "@linky-fit/linkstr";
import { Layer, Option, Schema, Stream } from "effect";
import * as U from "./utils";
export interface InspectorRow {
  at: number;
  channel: string;
  tag: string;
  summary: string;
  links: Record<string, string | string[]>;
  context?: Record<string, string>;
  payload: unknown;
}
export interface InspectorSink {
  readonly enabled: () => boolean;
  readonly report: (rows: InspectorRow[]) => void;
}
let sink: InspectorSink | null = null;
export const installInspectorSink = (next: InspectorSink): void => {
  sink = next;
};
export const getInspectorEmissionEnabled = (): boolean =>
  sink?.enabled() ?? false;
export const reportInspectorRows = (rows: InspectorRow[]): void =>
  sink?.report(rows);
type AppLogRow = Pick<InspectorRow, "payload" | "summary" | "tag"> & {
  links?: InspectorRow["links"];
};
export const reportAppLog = (r: AppLogRow): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportInspectorRows([
    {
      at: Date.now(),
      channel: "app.log",
      tag: r.tag,
      summary: r.summary,
      links: r.links ?? {},
      payload: r.payload,
    },
  ]);
};
// Human names for the nostr kinds the dev inspector surfaces.
const NOSTR_KIND_NAMES: Record<number, string> = {
  0: "profile",
  1: "note",
  5: "delete",
  7: "reaction",
  14: "chat message",
  15: "chat media",
  1059: "gift wrap",
  10000: "mute list",
  10002: "relay list",
  10050: "DM inbox relays",
  30315: "status",
  34133: "listings",
};
export const nostrKindLabel = (kind: number): string =>
  NOSTR_KIND_NAMES[kind]
    ? `${NOSTR_KIND_NAMES[kind]} (${kind})`
    : `kind ${kind}`;
const NOSTR_KIND_EXPLANATIONS: Record<number, string> = {
  0: "Profile metadata: display name, picture, and lightning address.",
  7: "Reaction to a message (emoji) — inside Linky it travels as the rumor of a gift wrap.",
  14: "Unsigned chat message rumor — normally only seen inside a decrypted gift wrap.",
  1059: "NIP-59 gift wrap: an encrypted envelope that hides sender and content. Outer timestamps are randomized up to 2 days back, so inbox sync re-queries a window and the same wraps legitimately reappear.",
  10000:
    "NIP-51 mute list: the pubkeys this user blocked, as public p tags. Each device merges the newest one into its block list before its inbox opens.",
  10002:
    "NIP-65 relay list: announces which relays this user writes to and reads from.",
  10050:
    "NIP-17 DM inbox relay list: tells other clients where to deliver gift-wrapped DMs for this user.",
  30315: "NIP-38 user status.",
  34133:
    "Linky listings: the author's cash intent and goods or services, encrypted so that only the contacts with a key slot in the event can read it.",
};
const TAG_DESCRIPTIONS = new Map<string, string>(
  "secrets.nativeBackfill\tOn native app start, every identity secret found in WebView localStorage was checked against the native secret store (iOS Keychain, Android encrypted preferences). backfilled: it was missing natively, got written and read back equal. alreadyPresent: the native copy matches. mismatch: the native copy differs and was left alone. failed: there is no native store, or the read, write or read-back failed. localStorage is never changed. Outcomes are listed by storage key; values are never logged.\nliveUpdate.downloaded\tThe Android app downloaded a newer web bundle published for its native runtime and verified its signature and SHA-256. It applies like a web update: right away on a fresh untouched launch, otherwise from the update banner.\nliveUpdate.applying\tThe Android app is switching to a downloaded web bundle and reloading. The bundle is kept only once it mounts; if it never does, the next launch runs the previous bundle.\nliveUpdate.booted\tThe Android app mounted a live-updated web bundle that matches its native runtime and kept it for later launches.\nliveUpdate.rejected\tA live update was applied but never mounted: the launch after it ran the previous bundle. The app stops offering that version until a newer release arrives.\nliveUpdate.failed\tChecking for, downloading or settling a live update failed (network, a rejected signature, a SHA-256 mismatch, storage). The app keeps its current bundle and checks again later.\napp.renderFailed\tA screen failed to render and the app replaced itself with the crash screen, which offers the diagnostics download and a reload. The payload names the error with secrets redacted; the diagnostics hold its stack.\nnavigation.unknownPath\tThe web app opened on a path no screen has. linkWaiting: a link came along in the address's fragment, so the app opens its home, where the link is handled; otherwise it shows the not-found screen. The path itself is not logged.\nnfc.written\tA write of the user's profile (nostr://npub) or of a Cashu token (cashu://) to an NFC tag finished, on iOS or Android. status success: the tag holds the link, and a token counts as written to NFC from then on; cancelled: the user or the system sheet cancelled, or the user left the screen; disabled: NFC is off; busy: another write was running; unsupported: the phone has no NFC; error: the tag refused or was lost. The operation link is the token's; the link itself is never logged.\ninstallBanner.prompted\tThe user opened the browser's own install prompt from the install banner on a mobile browser. The browser then installs Linky or the user declines, which keeps the banner away like a dismissal.\ninstallBanner.dismissed\tThe user dismissed the install banner on a mobile browser; it stays away on this device for a week.\nprofile.pictureUploadStarted\tA cropped profile photo is being uploaded publicly before publishing its URL to Nostr. The blob link is the SHA-256 of the photo bytes.\nprofile.pictureUploaded\tThe public photo upload returned an HTTPS URL and a matching SHA-256. The profile can now publish that URL.\nprofile.pictureUploadFailed\tThe public photo upload failed. The profile save stops before replacing the previously published photo.\nidentitySwitch.profileChecked\tBefore switching identity (target custom: a pasted custom identity; default: back to the identity the recovery seed derives), Linky fetched that identity's profile from the current relays and looked up its bought linky.fit name on npub.linky.fit. profile none: relays answered with no profile, so the switch publishes the Linky profile right away. found: the user picks the Linky or the Nostr profile. unchecked: no relay answered, so the user may only publish the Linky profile or cancel. boughtName found makes the name the identity's address and handle; none or lookup-failed use its npub address. The pubkey link is the identity to switch to.\nidentitySwitch.profileChosen\tThe user answered the profile choice of an identity switch (target custom or default). check checking means the user cancelled before the check finished. choice linky publishes the Linky name, picture and about; nostr publishes the identity's own profile; both use the identity's Linky address and keep the fields of its own profile Linky does not model. cancel leaves the current identity and stores nothing.\nauth.loggedOut\tUser confirmed logout. Every open tab reloads and the first one to boot deletes everything the site stored on this device: the Evolu databases, IndexedDB (including this inspector buffer), localStorage, caches and the service worker. The payload says whether Evolu was connected, i.e. whether unsynced data may have been lost.\npush.nativeRegistered\tThe iOS or Android app registered this phone's Expo push token for the identity with the push service, or failed to (no permission, no token on a simulator or a phone without Google Play Services, or a server error); the payload has the platform and the error, never the token. Fires on enabling notifications, on the first start online, on each revalidation when the app comes to the foreground and when the OS rotates the token. Earlier Android builds logged `transport` `fcm` or `unifiedpush` here.\npush.nativeUnregistered\tThe phone asked the push service to forget its push token for the identity, when the user turned notifications off or logged out. `removed` says whether nothing stays registered; `hadToken` whether a token was stored at all.\npush.webRegistered\tThe web app registered this browser's Web Push subscription for the identity with the push service, or failed to; the payload has the error, never the endpoint or its keys. Fires on enabling notifications, on each start with notifications on, and on each revalidation (focus, coming online, a push or a subscription change).\npush.webUnregistered\tThe user turned notifications off: the web app asked the push service to forget this browser's subscription for the identity and dropped the subscription. `disabled` says whether either step succeeded.\npush.received\tThe service worker received a push while this page was open and told it what it did: `shown` a notification, `suppressed` it because a Linky window was visible, or `dropped` it because it was for an identity this device does not run. `kind` is what the push held as far as the worker read it (message, cashu, paymentNotice, onchainTransfer, recurringReminder, undecrypted, or inbox when unread); the wrap link is the gift wrap it announced.\npush.backgroundShown\tThe Android app's background task handled an inbox push: it showed the decrypted message under the sender's name (`decrypted`), showed a generic notification because the wrap could not be fetched or read, or dropped the push because it was for another identity. Pushes arriving while the app is in the foreground skip it. The wrap link is the gift wrap the push announced.\npush.subscriptionChanged\tThe browser replaced or dropped the Web Push subscription (pushsubscriptionchange); the page registers again right away.\npush.notificationOpened\tA tapped notification opened the app on `target`: the conversation (chat), the on-chain transfer, or the contacts or wallet tab when the notification named neither. Never the ids it carried.\nrecurring.remindersSynced\tThe app told the push service when to remind this identity of upcoming recurring payments (a minute after each due time still ahead), or failed to. It syncs again when a due time passes, which cancels that reminder because this running app sends the payment. The server stores only the times, never notes, amounts or recipients; the notes due at each time stay on the device.\nlistings.imageUploaded\tThe photo picked for a listing was resized, encrypted and uploaded to Blossom before the listing was saved. The payload has its type, size and dimensions; the url and key stay out of the log.\nlistings.imageUploadFailed\tThe photo picked for a listing could not be prepared or uploaded, so the listing was not saved and the form stayed open.\nlistings.attached\tThe user replied to or shared a listing, or picked one from the composer's @ suggestions: it is attached to the composer of the chat in the contact link, replacing any other. The pubkey link is the listing's author.\nlistings.sharedSent\tA message carrying a shared listing was enqueued. Message, rumor and contact links tie it to the send; the pubkey link is the listing's author. The payload says whether it had a note or a photo, never the photo's url or key.\nlistings.storeFailed\tContacts' listings documents newer than their stored copies could not be written to the synced `peerListings` table. They still show on this device; the next document or sync tries again. The payload lists the authors.\nlistings.hidden\tThe user hid someone's listing, a contact's or a stranger's: a `hiddenListing` row now keeps it out of Goods & services on every device, any `pinnedListing` row for it was removed, and it is never passed on. The payload has the author pubkey and listing id.\nlistings.shown\tThe user showed a hidden listing again: its `hiddenListing` row was removed on every device. The payload has the author pubkey and listing id.\nlistings.pinned\tThe user pinned someone's listing to the top of Goods & services: a `pinnedListing` row now keeps it there on every device, and a `hiddenListing` row for it was removed. The payload has the author pubkey and listing id.\nlistings.unpinned\tThe user unpinned someone's listing: its `pinnedListing` row was removed on every device and it went back to its section. The payload has the author pubkey and listing id.\nlistings.paused\tThe user paused one of their own listings: its `listing` row got `pausedAtSec`, so the next listings document leaves it out. The payload has the listing id.\nlistings.resumed\tThe user resumed a paused listing of their own: its `pausedAtSec` was cleared, so the next listings document carries it again. The payload has the listing id.\ncontacts.npubSaved\tA Nostr contact was saved after the duplicate check. The contact link identifies the new row; the insert itself runs in the background.\ncontacts.sharedProfileOpened\tA profile link (`#add/<npub>` from a linky.fit profile page) was opened once the account hydrated. The contact link identifies the saved or already existing contact whose conversation opens next; created tells which.\nscan.read\tThe scanner handed on a code read by the camera, from a picked picture, or pasted into it, before the text is handled as if typed. The payload names its kind (npub, token, invoice, bank payment, login and so on), where it came from and the scanner's entry point; never the text, which can be a token or a login secret.\nlinks.inboundOpened\tA link from outside the app was handled once a signed-in, hydrated session was there: a web link's fragment or a nostr, cashu, nostrconnect or linky URL. The payload names its kind and where it came from; never the link, which can carry a token or a login secret.\ncontacts.deleted\tUser deleted a contact: the contact row (contacts scope) records the deletion time in archivedAtSec and the conversation's read cursor moves there; the row and its messages stay. The contact and conversation links identify both rows.\nunknownSenders.messageStored\tA message to or from a peer who is not a contact was stored in the unknown senders scope, which syncs to the user's other devices and keeps fewer shards than conversations. Fires once per message; a refetch of a stored rumor is skipped. Message, rumor and pubkey links identify it.\nunknownSenders.movedToContact\tAn unknown sender turned out to be a contact (saved, matched by npub or lightning address, or restored after a deletion), and their messages moved from the unknown senders scope into the contact's conversation under the same ids. Pubkey, contact and conversation links identify both sides; the payload counts the moved messages.\nunknownSenders.removed\tThe user blocked an unknown sender and their messages were removed from the unknown senders scope on every device. The pubkey link identifies the sender.\ncontacts.restored\tA deleted contact came back, either by the user undoing the deletion or because an incoming message newer than the deletion time arrived; it clears archivedAtSec on the contact and on its conversation, where older app versions keep it.\nShardsForgotten\tExplicit local forget of old chat shards, conversations and unknown senders' messages alike. Evolu deletes each forgotten shard's local rows and history while leaving relay history untouched. Payload lists scope, index and owner; owner links correlate with shard rotation and subscription rows.\nOwnerDeleted\tEvolu deleted a shard owner's local rows and history (initiated in this tab or a sibling tab) and ended its sync subscriptions across tabs. The owner link names the deleted shard.\nevolu.shardsForgetFailed\tForgetting one or more old chat shards failed (for example, the database was held). Retention stayed at the last confirmed deletion so surviving shards remain visible and retrying continues cleanly.\nShardsSubscribed\tThe set of owners this device syncs was reconciled: the app owner plus every visible shard of every scope, at boot, after each rotation and after explicit forgetting. Owner links list the whole set; the payload says why and how many.\nAccountHydrated\tThe account's data has arrived from an Evolu relay: the app owner and then every shard its pointers make visible finished a sync round. Nostr and the writes the user did not ask for start only after this. Owner links list the synced owners; the payload gives the owner count and the time since the page loaded.\nShardRotated\tA scope's shard pointer moved to a new index, rotated on this device (its writes crossed the byte or mutation rule, or the debug page asked) or on another one. The new shard is subscribed for sync; the owner link is its id.\nOwnerSyncFailed\tA route of the owner to an Evolu relay failed, as Evolu's sync state reports it, such as with ProtocolQuotaError when the relay stores no more for the owner. The owner stays unsynced through that relay until a later round succeeds, so hydration and pointer repair keep waiting for it. The owner link names the owner; the payload names the error.\nWriteFailed\tEvolu could not store a local write, so none of its batch was stored. The write fails, so its caller retries or reports it like any failed write. Owner links name the affected owners; the payload names the tables, the row count and the error.\nWriteSlow\tA local write took 250 ms or more from being queued to Evolu's worker applying it. Evolu re-runs every subscribed query inside each write, so the time grows with what the app keeps subscribed and with how much data the device holds. The payload gives the tables, the row count and the duration.\nReadSlow\tA local Evolu read took 100 ms or more. queryMs includes time spent in SQLite and waiting behind Evolu sync work on the JS thread; mapMs is JS row mapping time.\nShardPointerRepaired\tAfter hydration, a scope's shard pointer stood below a shard that holds rows, so this device moved it back up to the newest such shard and the shards in between are read again. It happens when a device wrote the pointer from a stale read, such as a seed restore on an older build. The payload gives scope, from and to; the owner link is the shard now active.\nLaneMigrationStarted\tFirst launch on this device after the shard storage update: the old owner lanes are about to be copied into the per-scope shards. Owner links list the legacy lanes read.\nLaneMigrationScopeIngested\tOne scope of the lane migration finished: how many rows of each table were copied into the active shard and how many were skipped (a required column missing, a reaction without its message).\nLaneMigrationDone\tThe lane migration finished. The payload carries the per-table counts, whether the grace period for older app versions, 180 days from release 26.9.18, is still running, the lanes' change count and the count the account recorded before. When the account's record covers the lanes, messages and transactions are skipped: another device copied them, possibly into shards this device does not keep.\nLaneGracePeriodReingestStarted\tA later launch inside the grace period, at most once a day per device: the old lanes are checked for changes, and read again when they changed, so rows written by an older app version reach the shards.\nLaneGracePeriodUnchanged\tA later launch inside the grace period found the old lanes holding the same changes as at the last ingest, so it skipped reading and ingesting them. Owner links list the lanes checked.\nLaneGracePeriodReingested\tA boot or late-row grace-period re-ingest finished; counts show which lane rows were newer than their shard copies. Messages and transactions are skipped when the account's recorded change count already covers the lanes.\nLaneSpentProofsMirrored\tDuring the migration grace period, spent shard proofs mark their existing legacy copies spent so older devices stop counting them. Owner and proof links identify the copies; no proof secrets are logged.\nUnknownSenderOverlayImported\tAfter hydration, the unknown-sender messages this device kept in its localStorage overlay were imported into the unknown senders scope and the overlay was cleared. Messages another device already stored and messages of blocked senders are skipped; the payload counts both sides. Message and pubkey links identify the rows.\nArchiveCopiedToContact\tAfter hydration, conversation archives this device sees were copied onto their contacts, where the archive state now lives. It also fires for archives an older app version wrote on the conversation; an archive is copied only onto a contact without one, and an unarchive clears both, so it is never undone. Contact and conversation links identify the rows.\nProxyPaymentCurrenciesMovedToSetting\tAfter hydration, the currencies the own profile status offers as proxy payments were carried into the synced `proxyPaymentCurrencies` setting, from which the listings document names them to the contacts. It fires only while the setting is unset. The payload lists the currencies.\nHiddenListingsMovedToTable\tAfter hydration, the listings hidden in this device's localStorage or on contact rows (`hiddenListingIdsJson`, nightly builds) moved into the `hiddenListing` table, the stored keys were dropped and the contact column cleared. A listing another device already showed again stays shown. The payload lists the author pubkeys and listing ids; contact links identify the cleared rows.\nevolu.legacySpentProofSyncFailed\tA terminal proof state could not be mirrored to legacy storage. An older device may show stale funds until its mint check corrects them; the next proof change retries.\ncashu.sendForgetFailed\tA send whose token message went out could not be closed afterwards. It stays pending, where the transfer cleanup closes it once the message shows as sent, and return-to-wallet still works on it. The operation link names the send.\ncashu.mintUnreachableSkipped\tA payment's mint did not answer, so it tried the next mint that covers the amount. Nothing moved at the skipped mint; payments try it last for five minutes or until it answers. The payload names both mints.\nevolu.shardPointerRepairFailed\tWriting a repaired shard pointer failed; the pointer stays where it was and the next launch checks again.\nevolu.laneMigrationScreenReleased\tThe first-run migrating screen waited 15 seconds for an Evolu relay and gave way to the app. The legacy lanes are still copied into the shards once a relay answers; until then the app shows the shards as they are.\nevolu.laneMigrationFailed\tThe lane migration threw before it could finish; the done flag stays unset and the next launch retries. The app keeps running on the lanes meanwhile.\nEvoluSyncRetry\tThe user retried Evolu sync after a quota error (via requestSync) or reloaded the app to apply server configuration changes. Local history is preserved.\nEvoluError\tEvolu reported a database or sync error. The owner link identifies the affected sync account when available; relay reachability alone does not confirm its data synced.\nWirePublished\tOutgoing: linkstr signed a gift wrap and handed it to the listed relays; the payload includes per-relay accepted/failed results. One operation usually produces two wraps: a copy for the recipient and a copy for the sender's own devices.\nWireSubscribed\tlinkstr opened a live subscription with this filter at the relay; matching events stream in as WireEventReceived rows until it closes.\nWireRequestResent\tThe relay sent neither EOSE nor CLOSED for a subscription or fetch within half the EOSE timeout, so linkstr sent the same filter again on a fresh subscription; whichever answers first is kept. Relays drop queries this way under load.\nWireEventReceived\tAn event delivered by a relay on an open subscription, before decryption or routing. Follow its wrap id to see what the inbox made of it.\nInboxWalkGivenUp\tA read relay's last attempts all ended before its backfill walk finished, so the inbox cursor no longer waits for that relay; the relay keeps being retried, and wraps only it holds are fetched once it answers.\nInboxEventUnconfirmed\tThe app's inbox handler failed on an event, so the event stays unconfirmed and holds the inbox cursor until the inbox reopens; the next session fetches it again. The wrap link ties it to the event's InboxRouted row.\nInboxRouted\tThe inbox decrypted an incoming gift wrap and routed it to an app-level fact (e.g. ReactionAdded) — or dropped it (WrapDropped) when the rumor could not be used, for example an unsupported kind.\nChatImageShared\tUser exported a decrypted chat image through the system share sheet; the rumor link ties it to the message it came from.\nChatImageSaved\tUser saved a decrypted chat image as a file download; the rumor link ties it to the message it came from.\nChatFileShared\tUser exported a decrypted chat PDF through the system share sheet; the rumor link ties it to the message it came from.\nChatFileSaved\tUser saved a decrypted chat PDF as a file download; the rumor link ties it to the message it came from.\nChatFileShareFailed\tSystem share of a chat PDF failed for a reason other than the user cancelling; the app fell back to a file download when triggered from the message menu.\nAppDataExported\tUser exported contacts and the cashu wallet as a backup file: a browser download on the web, the system share sheet in the native shell. The payload holds counts only, never the rows.\nAppDataExportFailed\tThe backup file could not be built or handed to the platform for a reason other than the user dismissing the share sheet.\nbankOffer.recipientPinned\tBank details are reserved for this recipient in IndexedDB, committed before publishing, so the choice survives the app being killed. Retries and resends after a restart keep the same recipient even if delivery acknowledgments are lost or earlier acceptances arrive late.\nbankOffer.liveOfferReopened\tThe user asked to offer a bank QR that already has a live proxy payment offer from this device, so that offer was opened instead of sending a second one that would pin the bank details to another payer.\nbankOffer.staggerExtended\tA staggered proxy payment offer reached its next queued recipient: the configured delay elapsed without a winner, so the offer was extended while keeping the original expiry.\npayment.offlineQueueDropped\tAfter hydration, payments an older release queued while offline were dropped, since payments now fail offline instead of waiting. None had a token yet, so no funds moved; each chat placeholder now says the payment failed. Message links identify the placeholders.\npaymentRequest.authorizationLost\tThe reviewed request or approved recipient changed during token creation. Delivery was stopped and the app attempted to return the pending transfer to the wallet; a failed return leaves it recoverable.\npaymentRequest.planned\tThe wallet chose how to pay a NUT-18 payment request of this amount, before anything moved: Direct from a mint the request accepts (other mints before the default one), NeedsMintMove into the default mint, Lightning from another mint into one the request accepts, or why it cannot pay. The fee is what leaves the wallet on top of the amount.\npaymentRequest.lightningMove\tTo pay a request at a mint the wallet held too little at, the amount plus the send's fee allowance was moved over Lightning (melt at the source, mint at the target). Once moved, the sats stay at the target even if the payment then fails.\npaymentRequest.delivery\tThe NUT-18 payment payload left over the request's transport: a NIP-17 message to the request's nprofile and its relays, or a POST to its URL. queued means the message is stored but no relay took it yet; failed POSTs are taken back into the wallet.\nmessages.deleted\tThe user deleted a message for both sides: the local row became a placeholder (deletedAtSec set, text replaced), its reactions went, and a NIP-09 deletion request (kind 5 with a k tag naming the message kind) was queued for the peer. The rumor link is the deletion, the message link the deleted rumor id.\nmessages.deletedByPeer\tThe peer deleted a message of the conversation; the matching local row became a placeholder and its reactions were removed. A deletion is honoured only for messages of the chat with that peer.\nmessages.deletionConfirmed\tThe echo of an own deletion sent from another device still found the message here and turned it into a placeholder; usually Evolu sync marked the row first and this never fires.\npaymentRequest.editRejected\tAn incoming edit tried to create or change a payment request. Payment requests are immutable; the sender must send a new request.\npaymentRequest.paymentLinked\tAn incoming NUT-18 payment payload names the request id of a payment request the user sent in the same conversation, so its receive is recorded as that request's fulfillment. Fires when the auto-receive starts; the paymentRequest link is the request id, the rumor link the payment message.\nonchainTransfer.requested\tThe user requested an on-chain transfer from the on-chain operator: the transfer row was stored and the OnchainTransferRequest app message queued on the outbox (rumor link). The onchainTransfer link is also the paymentRequest link, because the transfer id is the NUT-18 request id both sides use. The payload has the direction, amount, the service fee in basis points the user saw and the bitcoin network; addresses stay out.\nonchainTransfer.cancelSent\tThe user cancelled a transfer before any funds moved: OnchainTransferCancel was queued for the on-chain operator and the transfer shows as cancelled from now on. The payload names the phase it was cancelled in.\nonchainTransfer.updateReceived\tAn update from the on-chain operator moved one of the user's transfers to a newer revision and was stored. Only updates from the configured operator's pubkey, for a transfer held with that operator, and with a higher revision than the stored one are applied; inbox replays and older revisions write nothing and emit no row. A live update that makes the transfer ready, completed, declined or refunded also shows the user a toast or a PWA notification, unless that transfer is open.\nonchainTransfer.supportOpened\tThe user tapped Contact support on an on-chain transfer screen. Linky saves the on-chain operator as a contact unless it is one and opens their chat, the user's support chat; opened false means saving the contact failed and the status line says why. The onchainTransfer link is missing when it came from the send or receive screen, before any transfer existed.\nonchainTransfer.payoutChecked\tLinky looked on chain (the Esplora API under the operator's explorer) for the payout of a paid on-chain send the operator has not completed, and found none yet, or the lookup failed (the payload says why). It checks only when the user opens the payout address in the explorer from the transfer screen, so the explorer learns the user's IP address by their own action; an operator may settle a transfer by hand without sending completed.\nonchainTransfer.payoutFound\tLinky found a transaction paying the send's payout address at least its amount, unconfirmed or mined after the request, that settles none of the user's other transfers, and stored its txid on the transfer, which completes it. stored false means the write failed and the next check tries again.\nonchainTransfer.sendTapped\tThe user tapped Send on an accepted on-chain send. payable false means the operator's payment request does not name this transfer, its amount or the operator, and nothing was paid; otherwise the usual payment request flow (paymentRequest rows) pays it and the transfer is marked sent once paid.\npaymentRequest.paymentUnlinked\tAn incoming NUT-18 payment payload names a request id the user sent no payment request with in that conversation (a topup QR, another wallet's request, or a copied id). It is still received, just not linked to a request. A bare token names no request and emits nothing.\nbankOffer.snapshotNotAuthorized\tA bank-offer snapshot was rejected or held for an authenticated offerer snapshot. It cannot update the offer or authorize settlement yet.\nbankOffer.staggerDropped\tThe queued recipients of a staggered proxy payment offer were discarded because the offer stopped being open — someone accepted it, it ended, or it expired.\nmuteList.fetchOwn\tBefore the inbox opens, and before each block is published, the user's newest kind-10000 mute list is fetched from every read and write relay; the result is null when no relay holds one.\ninbox.cursorLoaded\tThe Nostr inbox opened and read its cursors: this device's local one and the synced one any device of the account wrote. It starts from the newer of the two, minus the two-day backdate margin, or from the fallback window when neither exists. The pubkey link names the identity.\ninbox.syncedCursorWritten\tThis device wrote its inbox cursor to the synced setting, so a restored or second device starts its backfill there. Written when the inbox moves its cursor 12 hours past the synced value; the payload holds the new and previous value.\ninbox.syncedCursorWriteFailed\tWriting the synced inbox cursor to Evolu failed; the local cursor is unaffected and the next advance tries again.\nreactions.retractionStored\tA retraction arrived for a reaction this device has not stored, so a removed copy was written in its place; any device that receives the reaction later finds it removed. The rumor link is the reaction's id, the pubkey link who retracted it.\nblockList.muteListMerged\tThe newest mute list was merged into this device's block list. Each block and unblock carries its time (in the list's encrypted content), and per pubkey the later change wins, a tie keeping the block; a block made here that no relay has confirmed yet also beats a later-dated unblock. A public entry without a time counts as blocked when its list was signed, or as the oldest block in a list with timed changes. Added and removed list what the merge changed locally; publish says the merged list goes out, after which the list is fetched again (up to three times) to confirm no concurrent publish replaced it. A fetch that cannot tell whether a list exists merges nothing. The wrap link is the fetched list's event id.\nblockList.muteListReceived\tThe live subscription to the user's own mute list delivered a list newer than the last one it delivered this session, usually one another device published, and it was merged into this device's block list with the same rules as blockList.muteListMerged. Added and removed list what the merge changed locally. Publish says the list lacks a change this device holds, so a mute list sync follows; that sync publishes only if the relays' newest list lacks it too, so this device's own publish echoing back publishes nothing. The wrap link is the received list's event id.\nblockList.blocked\tThe user blocked a pubkey: a saved contact (which is deleted with it unless it already was) or an unknown sender. The mute list sync follows, so the user's other devices learn it.\nblockList.unblocked\tThe user unblocked a pubkey, from Settings or by undoing a block. The mute list sync follows; new messages from the pubkey are accepted again.\nbeacon.started\tThe Bluetooth beacon service was started after the key table and trade were pushed to native code. The payload gives the contact count and the trade; keys never appear in the inspector.\nbeacon.stopped\tThe app stopped the Bluetooth beacon service: the switch went off, the permissions were lost, the account closed, or a logout or identity switch is about to reload the app.\nbeacon.keysPushed\tA new beacon key table went to native code, after contacts, the block list or the message order changed. Only the contact count is logged.\nbeacon.tradeSet\tThe user changed the trade the beacon carries: buy, sell or none.\nbeacon.permissionChanged\tThe Bluetooth permission state native reports changed, after a prompt or when the app returned from system settings.\nbeacon.statusChanged\tThe native beacon service reported a new status: running, Bluetooth on or off, advertising, or an error. On Android, the notification's Stop action turns the beacon switch off, also when the app was closed at the time. With Bluetooth off the service keeps running and resumes when it comes back.\nbeacon.nearbySeen\tA contact's beacon or identity broadcast was received and they are now nearby. The contact link is the contact id.\nbeacon.nearbyExpired\tA nearby contact's beacon was not received for two minutes, or the beacon stopped, so they are no longer nearby.\nprofiles.searchProfiles\tAdd-contact text search: a NIP-50 kind-0 query fanned out to the read relays plus the configured search relays; relays without NIP-50 answer with unrelated profiles, so only hits that match the query locally are returned (the params carry the query and limit).\ncontacts.dedupeFailed\tThe contact dedupe the user started threw before finishing; the payload carries the error. Contacts already merged before the failure stay merged.\ncontacts.ownerMigrated\tOne-time move of legacy contact rows into the app owner lane after a seed login; the payload counts the rows that were rewritten and those that failed.\nprofileShare.tiltOpened\tThe phone was held with the top of the screen pointing down, so the full-screen contact card opened for the person facing it. It closes on tap or when the phone comes back upright.\nprofileShare.tiltSettingChanged\tThe user toggled tilt to show profile in Settings. Enabling waits for motion permission; denial or a failed request leaves it off. The payload records the resulting setting and permission outcome.\nlnurlAuth.requested\tA scanned LUD-04 login request was recognized and put in front of the user; nothing is signed and no key is derived until they approve it. The challenge link ties it to the approval or failure that follows.\nlnurlAuth.approved\tThe user approved an LNURL-auth request and the domain confirmed the login. Linky signed the challenge with a linking key derived per domain from the active Nostr key; the session itself lives at the domain, not in the app.\nlnurlAuth.failed\tAn approved LNURL-auth request did not end in a confirmed login — the domain rejected it (expired challenge, unknown key), answered with something other than OK, or the callback never completed. The payload carries the reason shown to the user.\nnostrConnectLogin.requested\tA scanned, pasted or opened nostrconnect:// URI was recognized and put in front of the user; nothing is sent to the site until they approve it. The site's name and URL in the payload are its own unverified claims, and the pubkey link is the site's one-off client key. For a login request, domainDocument says why the origin's /.well-known/linkauth.json could not be loaded, which is what lets the request through.\nnostrConnectLogin.refused\tA nostrconnect:// login was refused without being offered: its origin publishes a valid /.well-known/linkauth.json, so that site logs in with its own Log in with Linky button, and a relay request naming it may come from any page. Nothing was sent to the site. domainName is the name from the site's document; the pubkey link is the requesting client key.\nnostrConnectLogin.approved\tThe user approved a Nostr Connect login and the NIP-46 exchange finished: Linky acked the connect, answered get_public_key and signed at most one login event (signedKind) with the identity key. No session is kept.\nnostrConnectLogin.failed\tAn approved Nostr Connect login did not finish — the site never answered, asked for a signature other than a login, or no relay accepted the replies. The payload carries the error tag; the URI secret is never logged.\nlinkauthLogin.resolved\tA #linkauth link (opened, scanned or pasted) was checked against the site it names: Linky fetched the origin's /.well-known/linkauth.json directly from the device. The outcome is verified, or the reason the login is not offered: unverified-domain (the document could not be loaded or is invalid; detail says why), callback-not-listed (the link's return address is not one the site published) or malformed-link. Verified carries the site's name, its relay count and the delivery kind (callback or nostr). The nonce link ties the check to the login's outcome.\nlinkauthLogin.requested\tA verified #linkauth login was put in front of the user; nothing is signed until they approve it. The audience is the origin the login is bound to; the name comes from the site's domain document. Delivery says how an approval is answered: callback (the browser goes back to the site) or nostr (an encrypted event is published to the site's relays, for a QR code on another device).\nlinkauthLogin.approved\tThe user approved a verified login. Linky signed the canonical login event for the audience and nonce with the identity key. With callback delivery it navigated the browser to the site's callback with the event in the URL fragment. With nostr delivery it published the event, encrypted to the site's key, to the relays from the site's document: the wrap link matches the wire rows, and results lists which relays accepted it. Whether the site accepted the login is not visible from here.\nlinkauthLogin.denied\tThe user cancelled a verified login and nothing was signed. With callback delivery the browser was sent back to the site's callback with a denied result; with nostr delivery nothing is sent.\nlinkauthLogin.failed\tAn approved verified login did not go out: it could not be signed (for example no unlocked identity), or with nostr delivery no relay of the site accepted the event. The dialog stays open so the user can retry; nothing reached the site.\nrelayList.publishFailed\tPublishing the user's NIP-65 / NIP-17 relay lists after an add or remove failed; the local list was already updated, so the relays are out of sync until the next successful publish.\nrelayList.syncFailed\tFetching the user's relay lists from the relays at startup failed; the app keeps using its cached list.\nsession.secretsDegraded\tAt boot the native secure storage failed (an error or no answer within 5 s) for the listed secrets, and the app runs on their localStorage copies. Keys under unreadable have no copy either, so the app treats them as unknown rather than missing: when the wallet seed would come from one, the wallet stays unconfigured for this launch instead of generating a new seed. The payload names the keys, never the values.\nsession.secretsUnavailable\tAt boot the native secure storage failed and localStorage holds no identity, so the app shows the signed-out screen without touching the stored account. The payload names the keys that failed.\nsecrets.nativeWriteRolledBack\tSaving identity secrets (a restore, identity switch or new cashu seed) on a native app: the native secure storage failed or did not read back the new value for the keys under missed. The app removed every key of the set from the native store, so the next boot reads the complete new set from localStorage instead of a mix of old and new secrets; notRemoved lists keys the native store also failed to remove. The payload names the keys, never the values.\nboot.storageIssue\tWeb boot: the browser's device storage (OPFS) is unavailable or did not answer within 3 seconds, so the app asks whether to continue in a temporary session. The payload's issue is unavailable or stalled. A stalled probe that answers later lets boot go on with device storage.\nboot.temporarySession\tWeb boot: this page load keeps the database in memory, because the user chose a temporary session. Synced data loads, nothing is saved on the device, and the choice lasts for the browser tab.\nboot.evolu7Moving\tWeb boot: the browser still holds an Evolu 7 database, which Evolu moves into the new storage before the app starts. The boot's watchdogs wait meanwhile, since a reload would roll the move back.\nboot.evolu7Moved\tWeb boot: Evolu finished moving the Evolu 7 database and the database answers.\notaUpdate.checked\tThe phone app asked the update server for a newer over-the-air update on its channel (when it comes back to the foreground, at most every 15 minutes, or from Settings, Advanced, Over-the-air updates; launch checks are expo-updates' own and not logged). A newer update or a rollback is downloaded next.\notaUpdate.downloaded\tThe phone app downloaded and verified an over-the-air update. It applies on the next reload: from the update banner, or the next launch.\notaUpdate.pending\tA downloaded over-the-air update waits, and the update banner offers it.\notaUpdate.reloadRequested\tThe user took the downloaded over-the-air update. The app reloads into it once no wallet work runs, and starts no new wallet work meanwhile.\notaUpdate.channelChanged\tThe user picked the over-the-air update channel the phone follows, under Settings, Advanced, Over-the-air updates. Every later check asks that channel, across restarts; the payload has the channel before and after.\notaUpdate.failed\tChecking for, downloading or reloading into an over-the-air update failed (network, signature, storage). The payload's stage says which. A failed reload falls back to reloading the running bundle; the app keeps its current bundle and checks again later.\npwa.updateWaitsForWalletWork\tApplying an app update waits until no other tab runs wallet work (payments, receives, moves); the update applies once they finish.\nevolu.serversChanged\tThe user changed the Evolu server list. The payload records the saved configured and enabled servers, including an empty selection. A reload applies the new transports.\nevolu.linkyRelayMigrated\tThe one-time upgrade enabled the Linky Evolu relay before database startup, preserving the other configured servers and their disabled states.\nrecommendedRelays.fetched\tThe app fetched linky.fit/recommended-relays (at launch and once a day). Nostr relays apply right away; Evolu relays apply on the next launch. The payload lists the recommendation and the Nostr relays it dropped, which leave the relay lists too.\nrecommendedRelays.fetchFailed\tFetching linky.fit/recommended-relays failed; the app keeps using the last fetched recommendation, or the one bundled with the build.\nrelayList.reconciled\tThe fetched Nostr relay lists lacked a recommended relay, still carried a dropped one, or the two lists disagreed, so the app published both with the recommended relays plus the user's own. Event links identify the signed list publications; a failed publish retries after 30 seconds.\nevolu.userServersMigrated\tThe one-time upgrade kept every previously configured Evolu relay that is not recommended as one the user added. It runs before database startup; the payload records the old stored list and whether the old built-in defaults applied.\nrelayList.linkyRelayMigrated\tThe one-time upgrade published both Nostr relay lists with the Linky relay added. Event links identify the signed list publications; failed attempts remain pending for retry.\npay.step\tOne step of paying a contact with a cashu token sent as a chat message (start, mint-selected, swap-ok, plan-send-token, publish-pending, publish-ok, publish-failed, payment-notice-publish, message-ack). The client and message links tie the steps to the gift wraps they produced.\nprofile.ownAddressClaimResumed\tOne pass over a linky.fit address purchase the profile does not name yet, never paying again. outcome keep: npub.cash did not set the name yet or did not answer, refused it while the wallet does not show the invoice paid (the refusal is kept and shown), or the profile could not be read or saved, so it runs again with a backoff while the app is open; done: the profile names the address; lost: the wallet shows the invoice paid and npub.cash will never set the name for it (taken meanwhile, another name already set, or the payment token refused). The payload names the username.\nprofile.ownAddressClaimGivenUp\tUser confirmed giving up a pending linky.fit address claim, offered once its invoice expired or npub.cash refused it. If the payment did go through, the name stays unclaimed. The payload names the username and npub.cash's refusal, if any.\ncontacts.addToGroup\tUser assigned the contacts just saved from a chat message to a group; the payload lists the contact ids and the group name.\nChatImageShareFailed\tSystem share of a chat image failed for a reason other than the user cancelling; the app fell back to a file download when triggered from the message menu.\nmints.fetchInfo\tlinkshu loaded a mint's published info and keysets afresh for the mint's cached metadata (fee, icon, MPP) without adding it to the known mints. The payload names the mint; MintUnreachable or MintRejected means the refresh failed and the cached row stays as it was.\nmints.addKnownMint\tlinkshu recorded a mint in its known-mint set without contacting it. The payload names the mint; repeating the operation leaves one entry.\nmints.removeKnownMint\tlinkshu tried to forget a known mint. MintInUse means unspent proofs or pending deferred receives still name it; proofCount and deferredReceiveCount report how many. Success removes the seen entry without contacting the mint.\nvalidation.inspectProofStates\tRead-only mint status check for the token list or detail. Reports the mint's answer (unspent, pending, spent, unknown) per stored proof without exposing secrets.\nvalidation.checkTransfer\tNUT-07 check of one transfer: a send's handed-out proofs, or the proofs a received token text carries. A send whose proofs are all spent closes as claimed.\ntokens.importProofs\tBackup proofs were restored in their recorded state without contacting the mint; secrets already in the inventory were skipped. The result counts what was added.\ntokens.importOperation\tA backup operation was restored as-is; an existing operation with the same key was replaced.\ntokens.ingestLegacyRows\tRows of the legacy cashuToken table were carried into the proof inventory: accepted → available, reserved → held by its pending melt (available when none matches), issued/externalized → a send transfer with handed-out proofs, error → spent only when the recorded error says so. Rows whose proofs are already stored are skipped.\ntokens.forget\tA transfer was closed by the app because nothing is left to do about it (a delivered messenger send, a dismissed failed receive, a deferred receive the user discarded). Handed-out proofs stay handed out until the mint reports them spent; a discarded deferral's token is gone unless the user kept its text. Discarding a deferral a resume pass already handed to its receive fails with InvalidTransferTransition.\nrestore.restore\tSeed scan for proofs not already in the inventory. Missing-token recovery follows this with tokens.reclaim for only the newly discovered proofs; ordinary restore keeps them as-is.\ntokens.reclaim\tSelected stored proofs were checked and re-signed at their mints. Reports reclaimed, already spent, and unresolved proof ids; pending and held proofs remain untouched. Fresh proofs are stored before old copies are marked spent.\ntokens.reclaimMint\tOne mint's part of a bulk reclaim. Proof ids identify the selected inputs; a successful result is the net amount returned after mint fees. A failed attempt leaves unconfirmed inputs for retry.\nProofsChanged\tA batch of stored proofs moved to a new state inside linkshu (e.g. available → spent, (new) → handedOut); the reason names the operation that caused it, the operation link points at the melt or send holding them. Amounts and counts only — the proofs themselves never travel.\nOperationChanged\tA stored operation (melt, topup, autoswap, send, receive, deferredReceive) changed status; the reason names what caused it. Follow the operation link to the proofs it holds and the operation rows around it.\nCounterAdvanced\tlinkshu moved a deterministic derivation counter (NUT-13) for one mint/unit/keyset — the audit trail for output derivation and collision recovery.\nQuoteStateChanged\tA mint or melt quote was observed in a new state while a linkshu flow (topup, autoswap, melt) watched it; the quote link ties the sequence together. `via` says which watcher saw it — the poll, or a NUT-17 websocket subscription the mint pushed it over.\ntopup.paidByCashuRequest\tA payment payload naming the request id of the topup QR's cashu request was received, so the invoice screen closed. The receive logged and announced the payment; the unpaid Lightning quote stays pending until the mint retires it. Quote and paymentRequest links tie it to the topup and the receive.\ntopup.subscribe\tA topup's NUT-17 subscription failed or its socket closed. It will retry with backoff while HTTP polling continues. The quote link connects the retry to settlement; normal cancellation emits no failure.\nautoswap.estimate\tlinkshu priced moving an amount between mints: a mint quote at the target and a melt quote for its invoice at the source, plus the source's input fee allowance. Nothing is paid; both quotes expire unused. A following autoswap.claim with the same mints performs the move.\nsettings.allowTestMints\tThe user switched the synced \"Allow test mints\" setting. Off hides test-mint balances, mint lists and chat tokens and refuses new test-mint tokens; stored test-mint proofs stay untouched.\nsettings.defaultMint\tThe user (or a new account's first launch) chose the default mint, the mint new funds arrive at. It is stored on this device and in the synced setting, so other devices follow it; no funds move.\nsettings.displayCurrencies\tThe user enabled or disabled a display currency in Settings. The list is a synced setting, so other devices follow it; which enabled currency is shown stays per device.\nLightningFeeProbed\tlinkshu measured a mint's Lightning fee by pricing another mint's unpaid invoice as a melt quote. Nothing is paid; links carry both quote ids.\nnpubCash.claimsUnsaved\tStorage refused to keep tokens Linky's npub.cash server had just handed out, each only once. They are held in memory for this session and received at once; while one is neither saved nor received, the user is asked to copy it.\nnpubCash.upstreamQuotesListed\tThe wallet asked upstream npub.cash which mint quotes for the user's <npub>@npub.cash address were paid; the payload counts what was listed and what was new. Each new quote is then minted by a linkshu topup.adopt operation sharing its quote link.\nmelt.resume\tlinkshu asked the mint about one persisted unsettled melt (a payment that stayed PENDING or whose response was lost). The result says what happened: paid (change reclaimed, reserved inputs dropped), unpaid (inputs back in balance), pending (left alone), or a failure when the mint gave no usable answer. Row and quote links tie it to the original melt.melt and its lifecycle rows.\nmelt.resumePending\tOne pass over every persisted unsettled melt, run when the wallet runtime comes up and when the browser comes back online; the payload lists each record's outcome.\nreceive.resume\tlinkshu retried one token kept because its mint could not be loaded or asked (a deferredReceive). A result with status received means it landed in the balance; status pending means the mint still cannot be used: nothing was written and the token stays kept. TokenAlreadyKnown, a TokenAlreadySpent from the state check, AmountConsumedByFee or TokenParseFailed close the deferral. A MintUnreachable, MintRejected or TokenAlreadySpent from the swap means the receive was already written: the deferral closed and the failed receive carries the token from here, retried quietly at the next launch when the failure was transient.\nreceive.resumeDeferred\tOne pass over every kept token whose mint could not be used, run when the wallet runtime comes up, when the browser comes back online, and on a backoff while tokens wait; the payload lists each deferral's outcome (received, closed, failed when its swap failed and a failed receive took it over, pending when the mint still cannot be used).\nreceive.resumeDeferredRejected\tA receive.resumeDeferred pass ended with an error instead of a result, usually because the wallet runtime shut down mid-pass. Nothing about the kept tokens changed beyond what earlier rows show; the next pass retries them.\nmelt.historyResolved\tThe app updated a pending Lightning payment in the transaction history after melt.resume settled it — to paid (amount and fee) or failed. The quote link connects it to the melt rows.\nrecurring.run\tOne attempt at a recurring payment on this device: it opened the run's envelope (keyed by payment id and runIndex) at the order's mint, asked the mint about it and delivered it. status paid (delivered false: the envelope was already spent, e.g. by another device; a token counts as delivered once a relay accepted its message), waiting (a melt of it is in flight, or its token message is still queued), busy (another tab holds it, or a melt record does; retried after the retry delay), unfunded (the balance covered the amount but not the swap fee; handled like waiting for funds), mixed (part of it spent; needs the user) or failed with the error. The operation link joins it to the linkshu envelope.* rows.\nrecurring.skipped\tA due recurring payment was skipped without paying — the user cancelled it from the in-app countdown, funds stayed insufficient or attempts kept failing until the grace window closed, or the contact can no longer be paid. The payload's reason says which; the schedule moved on to the next due time.\nrecurring.confirmationShown\tA due recurring payment was about to go out while Linky was visible, so the app showed the countdown with pay-now and cancel instead of paying silently. sendAtSec is when it pays on its own.\nrecurring.waitingForRates\tA recurring payment fixed in a fiat currency is due but no exchange rate is available to turn it into sats; the scheduler retries on the next pass. Reported once per due time.\nrecurring.updated\tThe user edited a recurring payment: amount, interval, recipient, or next payment date. The payload carries the new values and the previous ones.\nrecurring.waitingForFunds\tA recurring payment is due but the balance at its mint is below its amount and the mint holds no envelope for the run; the scheduler keeps retrying until the grace window closes. Reported once per due time.\nrecurring.envelopesRecovered\tA scheduler pass walked the envelopes of one recurring payment, from its current run up to the first key the mint never signed (a stale write can move the count below an envelope already funded), once per session and again after a wallet restore; deleted payments included. The payload lists each key's status; settled false means the walk is repeated after the retry delay (mint unreachable, a melt in flight, a token not delivered yet).\nrecurring.deletedTokenDelivered\tThe Cashu token set aside for a deleted recurring payment was delivered to its contact: it may already have been in their chat, so it is theirs and never returns to the balance. The user is told once.\nrecurring.deletedTokenKept\tA deleted Cashu recurring payment still holds a token that is not delivered here: this device knows no npub for its contact (the token goes out once the contact turns up), or part of the token was spent elsewhere (the rest is neither sent nor released). The token stays set aside, since it may already have been delivered; the user is told once per session.\nrecurring.envelopeReleased\tThe envelope of a deleted Lightning recurring payment was swapped back into the balance (or the attempt failed, see error). A Cashu recurring payment's envelope is never released: its token is delivered to the contact instead.\nsend.rowForgotten\tThe app dropped a pending send row because its token verifiably reached the recipient (chat message published, or payment request POSTed). Follow the row link back to the send.send operation that produced it.\nperf.boot\tCold boot timings from the start of boot() until the signed-in database opened (or stopped for onboarding). Breaks down logout wipe, file cleanup, storage check, pending identity switch, session load, key derivation, registry creation, pending Evolu wipe and Evolu open in ms.\nperf.appState\tThe app moved between foreground (active) and inactive or background states, with the route on screen and ms since the previous state change.\nperf.networkReady\tForeground network readiness flipped (device online and app active). Each transition to ready=true starts or resumes relay, profile, inbox, and wallet catch-up work.\nperf.tabSwitch\tThe user switched bottom tabs. commitMs is time to the first animation frame after navigation and paintMs is time to the second frame after layout and paint settled.\nperf.jsStall\tThe JS thread missed frames for at least 100 ms while the app was active in the foreground. Compare its timestamp with adjacent evolu.sync, nostr.wire, cashu, and app.log rows to see what blocked the thread.\nperf.kvSlow\tA 500 ms window of uncached synchronous native SQLite KV operations exceeded 40 ms total or 25 calls. Lists read and write counts and timings, never keys or values."
    .split("\n")
    .map((line) => {
      const sep = line.indexOf("\t");
      return [line.slice(0, sep), line.slice(sep + 1)] as const;
    }),
);
const scanForKinds = (v: unknown, depth: number, out: Set<number>): void => {
  if (depth > 4) return;
  if (Array.isArray(v)) {
    for (const e of v) scanForKinds(e, depth + 1, out);
    return;
  }
  if (!U.isRecord(v)) return;
  for (const [k, e] of Object.entries(v)) {
    if (k === "kind" && typeof e === "number") out.add(e);
    else if (k === "kinds" && Array.isArray(e)) {
      for (const n of e) if (typeof n === "number") out.add(n);
    } else scanForKinds(e, depth + 1, out);
  }
};
export const describeInspectorRow = (row: CollectedInspectorRow): string => {
  const base =
    TAG_DESCRIPTIONS.get(row.tag) ??
    `An inspector event tagged "${row.tag}" on the "${row.channel}" channel. Rows sharing any of its link ids are related.`;
  if (!row.channel.startsWith("nostr.")) return base;
  const kinds = new Set<number>();
  scanForKinds(row.payload, 0, kinds);
  const lines = [...kinds]
    .sort((a, b) => a - b)
    .flatMap((k) =>
      NOSTR_KIND_EXPLANATIONS[k]
        ? [`${nostrKindLabel(k)}: ${NOSTR_KIND_EXPLANATIONS[k]}`]
        : [],
    );
  return lines.length > 0 ? `${base}\n\n${lines.join("\n")}` : base;
};
export const INSPECTOR_ENABLED_STORAGE_KEY = "linky.inspector_enabled";
export const INSPECTOR_LOGS_ENABLED_STORAGE_KEY =
  "linky.inspector_logs_enabled";
export const readInspectorPreference = (s: string | null): boolean | null =>
  s === "true" ? true : s === "false" ? false : null;
export const resolveInspectorEnabled = (
  pref: boolean | null,
  isDev: boolean,
): boolean => pref ?? isDev;
export const resolveInspectorEmissionEnabled = (
  isDev: boolean,
  live: boolean,
  logs: boolean,
): boolean => isDev || live || logs;
export const INSPECTOR_REPORT_PATH = "/__inspector/report";
export const INSPECTOR_EVENTS_PATH = "/__inspector/events";
export const INSPECTOR_STREAM_PATH = "/__inspector/stream";
export const INSPECTOR_CLEAR_PATH = "/__inspector/clear";
export interface CollectedInspectorRow extends InspectorRow {
  id: number;
  client: string;
}
const InspectorChannel = Schema.String.check(
  Schema.isPattern(/^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)*$/),
);
export const isInspectorChannel = Schema.is(InspectorChannel);
const decodeRowWire = Schema.decodeUnknownOption(
  Schema.Struct({
    at: Schema.Finite,
    channel: InspectorChannel,
    context: Schema.optional(Schema.Unknown),
    links: Schema.optional(Schema.Unknown),
    payload: Schema.optional(Schema.Unknown),
    summary: Schema.String,
    tag: Schema.NonEmptyString,
  }),
);
const decodeCollectedWire = Schema.decodeUnknownOption(
  Schema.Struct({ client: Schema.String, id: Schema.Finite }),
);
const LEGACY_LINKS: Record<string, string> = {
  wrapIds: "wrap",
  rumorId: "rumor",
  clientId: "client",
};
const toArr = (v: string | string[]) => (typeof v === "string" ? [v] : v);
const parseLinkVal = (v: unknown): string | string[] | null => {
  if (typeof v === "string") return v.length > 0 ? v : null;
  if (!Array.isArray(v)) return null;
  const ss = v.filter(
    (e): e is string => typeof e === "string" && e.length > 0,
  );
  return ss.length > 0 ? ss : null;
};
const parseRowLinks = (v: unknown): Record<string, string | string[]> => {
  if (!U.isRecord(v)) return {};
  const links: Record<string, string | string[]> = {};
  for (const [raw, val] of Object.entries(v)) {
    if (raw === "relay") continue;
    const p = parseLinkVal(val);
    if (p === null) continue;
    const k = LEGACY_LINKS[raw] ?? raw;
    links[k] = links[k] === undefined ? p : [...toArr(links[k]), ...toArr(p)];
  }
  return links;
};
const parseRowCtx = (
  v: unknown,
  legacy: unknown,
): Record<string, string> | undefined => {
  const ctx: Record<string, string> = {};
  if (U.isRecord(v))
    for (const [k, e] of Object.entries(v))
      if (typeof e === "string") ctx[k] = e;
  if (
    ctx.relay === undefined &&
    U.isRecord(legacy) &&
    typeof legacy.relay === "string" &&
    legacy.relay.length > 0
  )
    ctx.relay = legacy.relay;
  return Object.keys(ctx).length > 0 ? ctx : undefined;
};
export const parseInspectorRow = (v: unknown): InspectorRow | null => {
  const w = Option.getOrNull(decodeRowWire(v));
  if (!w) return null;
  const ctx = parseRowCtx(w.context, w.links);
  return {
    at: w.at,
    channel: w.channel,
    tag: w.tag,
    summary: w.summary,
    links: parseRowLinks(w.links),
    ...(ctx === undefined ? {} : { context: ctx }),
    payload: w.payload,
  };
};
export const parseCollectedInspectorRow = (
  v: unknown,
): CollectedInspectorRow | null => {
  const w = Option.getOrNull(decodeCollectedWire(v));
  const row = w && parseInspectorRow(v);
  return w && row ? { ...row, ...w } : null;
};
export const inspectorLinkIds = (
  links: Record<string, string | string[]>,
): string[] => Object.values(links).flatMap(toArr);
export const INSPECTOR_MAX_ROWS = 5_000;
export const INSPECTOR_QUERY_DEFAULT_LIMIT = 500;
export interface InspectorQuery {
  channel?: string;
  client?: string;
  cursor?: number;
  limit?: number;
}
type InspectorStoreChange =
  | { kind: "append"; rows: CollectedInspectorRow[] }
  | { kind: "clear" };
export interface InspectorStore {
  append: (client: string, rows: InspectorRow[]) => CollectedInspectorRow[];
  clear: () => void;
  query: (query?: InspectorQuery) => {
    cursor: number;
    rows: CollectedInspectorRow[];
  };
  subscribe: (listener: (change: InspectorStoreChange) => void) => () => void;
}
export const createInspectorStore = (
  maxRows = INSPECTOR_MAX_ROWS,
): InspectorStore => {
  const rows: CollectedInspectorRow[] = [];
  const listeners = new Set<(c: InspectorStoreChange) => void>();
  let nextId = 1;
  return {
    append(client, incoming) {
      const appended = incoming.map(
        (r): CollectedInspectorRow => ({
          ...r,
          id: nextId++,
          client,
        }),
      );
      rows.push(...appended);
      if (rows.length > maxRows) rows.splice(0, rows.length - maxRows);
      if (appended.length > 0)
        for (const l of listeners) l({ kind: "append", rows: appended });
      return appended;
    },
    clear() {
      rows.length = 0;
      for (const l of listeners) l({ kind: "clear" });
    },
    query({ channel, client, cursor = 0, limit } = {}) {
      const matching = rows.filter(
        (r) =>
          r.id > cursor &&
          (channel === undefined || r.channel === channel) &&
          (client === undefined || r.client === client),
      );
      if (limit !== undefined && matching.length > limit) {
        const page = matching.slice(0, limit);
        return { rows: page, cursor: page.at(-1)?.id ?? cursor };
      }
      return { rows: matching, cursor: nextId - 1 };
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
};
const short = (id: string): string =>
  id.length > 9 ? `${id.slice(0, 8)}…` : id;
const errorTag = (e: unknown): string | null =>
  U.isRecord(e) && typeof e._tag === "string" ? e._tag : null;
const makeRow = (
  at: number,
  channel: string,
  tag: string,
  summary: string,
  payload: unknown,
  links: InspectorRow["links"] = {},
  context?: Record<string, string>,
): InspectorRow => ({
  at,
  channel,
  tag,
  summary,
  links,
  ...(context === undefined ? {} : { context }),
  payload,
});
const relayCtx = (relay?: string) =>
  relay === undefined ? undefined : { relay };
const scanForLinkIds = (
  v: unknown,
  depth: number,
  out: { operation: Set<string>; quote: Set<string>; proof: Set<string> },
): void => {
  if (depth > 3) return;
  if (Array.isArray(v)) {
    for (const e of v) scanForLinkIds(e, depth + 1, out);
    return;
  }
  if (!U.isRecord(v)) return;
  for (const [k, e] of Object.entries(v)) {
    if (k === "proofIds" && Array.isArray(e)) {
      for (const id of e) if (typeof id === "string") out.proof.add(id);
    } else if (typeof e === "string" && e.length > 0) {
      if (k === "operationId") out.operation.add(e);
      else if (k === "quoteId" || k === "meltQuoteId" || k === "mintQuoteId")
        out.quote.add(e);
    } else scanForLinkIds(e, depth + 1, out);
  }
};
const operationLinks = (params: unknown, result: unknown) => {
  const f = {
    operation: new Set<string>(),
    quote: new Set<string>(),
    proof: new Set<string>(),
  };
  scanForLinkIds(params, 0, f);
  scanForLinkIds(result, 0, f);
  return {
    ...(f.operation.size > 0 ? { operation: [...f.operation] } : {}),
    ...(f.quote.size > 0 ? { quote: [...f.quote] } : {}),
    ...(f.proof.size > 0 ? { proof: [...f.proof] } : {}),
  };
};
export const linkshuEventToRow = (
  e: LinkshuInspectorEvent,
  at: number,
): InspectorRow => {
  const mk = (
    tag: string,
    summary: string,
    links: InspectorRow["links"],
    ctx?: Record<string, string>,
  ) => makeRow(at, "cashu", tag, summary, e, links, ctx);
  switch (e._tag) {
    case "OperationSucceeded":
      return mk(e.name, e.name, operationLinks(e.params, e.result));
    case "OperationFailed": {
      const r = errorTag(e.error);
      return mk(
        e.name,
        `${e.name} — failed${r === null ? "" : `: ${r}`}`,
        operationLinks(e.params, e.error),
      );
    }
    case "ProofsChanged":
      return mk(
        e._tag,
        `${e.count} proofs · ${e.amount} sat ${e.from ?? "(new)"} → ${e.to} (${e.reason})`,
        e.operationId === null ? {} : { operation: e.operationId },
        { mint: e.mint },
      );
    case "OperationChanged":
      return mk(
        e._tag,
        `${e.kind} ${short(e.operationId)} ${e.from ?? "(new)"} → ${e.to} (${e.reason})`,
        { operation: e.operationId },
      );
    case "CounterAdvanced":
      return mk(
        e._tag,
        `counter ${e.keysetId} ${e.from} → ${e.to} (${e.reason})`,
        { keyset: e.keysetId },
        { mint: e.mint, unit: e.unit },
      );
    case "QuoteStateChanged":
      return mk(
        e._tag,
        `${e.flow} quote ${short(e.quoteId)} → ${e.state}${e.via === "subscription" ? " (websocket)" : ""}`,
        { quote: e.quoteId },
        { mint: e.mint },
      );
    case "LightningFeeProbed":
      return mk(
        e._tag,
        `${e.mint} melt fee_reserve ${e.feeReserve} sat on ${e.amount} sat (${e.percent.toFixed(2)} %)`,
        { meltQuote: e.meltQuoteId, mintQuote: e.mintQuoteId },
        { mint: e.mint, probeMint: e.probeMint },
      );
  }
};
export const linkshuAppInspector: Layer.Layer<Inspector> = Layer.succeed(
  Inspector,
  {
    emit: (build) => {
      if (!getInspectorEmissionEnabled()) return;
      try {
        reportInspectorRows([linkshuEventToRow(build(), Date.now())]);
      } catch (error) {
        console.warn("[linky] linkshu inspector row mapping failed", error);
      }
    },
    events: Stream.empty,
  },
);
const decodeRawSummary = Schema.decodeUnknownOption(
  Schema.Struct({ id: Schema.String, kind: Schema.Number }),
);
const decodeFilterKinds = Schema.decodeUnknownOption(
  Schema.Struct({ kinds: Schema.Array(Schema.Number) }),
);
const filterKindsLabel = (f: unknown): string =>
  Option.match(decodeFilterKinds(f), {
    onNone: () => "events",
    onSome: ({ kinds }) => kinds.map(nostrKindLabel).join(", "),
  });
const operationSummary = (name: string, p: unknown): string =>
  p instanceof Lstr.ReactionDraft
    ? `react ${p.emoji} → ${short(p.to)}`
    : p instanceof Lstr.RetractionDraft
      ? `retract ${p.reactionIds.length} reaction(s) → ${short(p.to)}`
      : name;
const wrapLink = (id: string | null): InspectorRow["links"] =>
  id === null ? {} : { wrap: [id] };
const dtl = (d: string | null) => (d === null ? "" : ` — ${d}`);
const routedSummaryAndLinks = (
  r: unknown,
  rumorKind: number | null,
): { summary: string; links: InspectorRow["links"] } => {
  const sfx = rumorKind === null ? "" : ` (rumor ${nostrKindLabel(rumorKind)})`;
  const optCl = (id: string, cl: string | null): InspectorRow["links"] => ({
    rumor: id,
    ...(cl === null ? {} : { client: cl }),
  });
  if (r instanceof Lstr.ReactionAdded)
    return {
      summary: `ReactionAdded ${r.emoji} from ${short(r.from)}`,
      links: { rumor: r.reactionId },
    };
  if (r instanceof Lstr.OwnReactionConfirmed)
    return {
      summary: `OwnReactionConfirmed ${r.emoji} (own copy)`,
      links: optCl(r.reactionId, r.clientId),
    };
  if (r instanceof Lstr.ReactionRetracted)
    return {
      summary: `ReactionRetracted ${r.reactionIds.length} reaction(s) from ${short(r.from)}`,
      links: {},
    };
  if (r instanceof Lstr.OwnRetractionConfirmed)
    return {
      summary: `OwnRetractionConfirmed ${r.reactionIds.length} reaction(s) (own copy)`,
      links: optCl(r.retractionId, r.clientId),
    };
  if (r instanceof Lstr.WrapDropped)
    return { summary: `WrapDropped ${r.reason}${sfx}`, links: {} };
  return { summary: `InboxRouted${sfx}`, links: {} };
};
const profileWatchSummary = (r: unknown, kind: number | null): string =>
  r instanceof Lstr.ProfileUpdated
    ? `ProfileUpdated ${short(r.pubkey)}`
    : r instanceof Lstr.StatusUpdated
      ? `StatusUpdated "${r.content}" ${short(r.pubkey)}`
      : r instanceof Lstr.ProfileEventDropped
        ? `ProfileEventDropped ${r.reason}${kind === null ? "" : ` (${nostrKindLabel(kind)})`}`
        : "ProfileWatchRouted";
export const linkstrEventToRow = (
  e: Lstr.InspectorEvent,
  at: number,
): InspectorRow => {
  const op = (
    tag: string,
    summary: string,
    links?: InspectorRow["links"],
    relay?: string,
  ) => makeRow(at, "nostr.operation", tag, summary, e, links, relayCtx(relay));
  const wire = (
    summary: string,
    links?: InspectorRow["links"],
    relay?: string,
  ) => makeRow(at, "nostr.wire", e._tag, summary, e, links, relayCtx(relay));
  const pubSummary = (
    k: number,
    id: string,
    res: ReadonlyArray<{ accepted: boolean }>,
  ) =>
    `publish ${nostrKindLabel(k)} ${short(id)} → ${res.filter((r) => r.accepted).length}/${res.length} relays accepted`;
  switch (e._tag) {
    case "OperationSucceeded":
      return op(e.name, operationSummary(e.name, e.params), {
        rumor: e.rumorId,
        client: e.clientId,
        wrap:
          e.selfCopy === null
            ? [e.recipientCopy.wrapId]
            : [e.selfCopy.wrapId, e.recipientCopy.wrapId],
      });
    case "OperationFailed": {
      const r = errorTag(e.error);
      const links: InspectorRow["links"] =
        e.error instanceof Lstr.NoRelayReachable ||
        e.error instanceof Lstr.RecipientNotReached
          ? {
              rumor: e.error.rumorId,
              client: e.error.clientId,
              wrap: [e.error.selfCopy.wrapId, e.error.recipientCopy.wrapId],
            }
          : {};
      return op(
        e.name,
        `${operationSummary(e.name, e.params)} — failed${r === null ? "" : `: ${r}`}`,
        links,
      );
    }
    case "WirePublished":
      return wire(pubSummary(1059, e.wrapId, e.results), { wrap: [e.wrapId] });
    case "WirePlainPublished":
      return wire(pubSummary(e.kind, e.eventId, e.results), {
        wrap: [e.eventId],
      });
    case "WireSubscribed":
      return wire(
        `subscribe ${filterKindsLabel(e.filters[0])} @ ${e.relay}`,
        {},
        e.relay,
      );
    case "WireFetched": {
      const ids = e.events.flatMap((f) =>
        Option.match(decodeRawSummary(f), {
          onNone: () => [],
          onSome: ({ id }) => [id],
        }),
      );
      return wire(
        `fetch ${filterKindsLabel(e.filter)} ← ${e.relay}: ${e.events.length} event(s)${dtl(e.detail)}`,
        ids.length ? { wrap: ids } : {},
        e.relay,
      );
    }
    case "WireSubscriptionEnded":
      return wire(
        `subscription ended @ ${e.relay}${dtl(e.detail)}`,
        {},
        e.relay,
      );
    case "WireRequestResent":
      return wire(
        `REQ ${filterKindsLabel(e.filters[0])} resent @ ${e.relay} — no EOSE yet`,
        {},
        e.relay,
      );
    case "WireEventReceived": {
      const raw = Option.getOrNull(decodeRawSummary(e.event));
      return wire(
        raw
          ? `${nostrKindLabel(raw.kind)} ${short(raw.id)} ← ${e.relay}`
          : `event ← ${e.relay}`,
        raw ? { wrap: [raw.id] } : {},
        e.relay,
      );
    }
    case "InboxWrapDeduped":
      return op(
        e._tag,
        `gift wrap ${short(e.wrapId)} deduped (already handled)`,
        { wrap: [e.wrapId] },
      );
    case "InboxWalkGivenUp":
      return op(
        e._tag,
        `inbox stops waiting for ${e.relay}'s backfill walk after ${e.failedAttempts} failed attempts`,
        {},
        e.relay,
      );
    case "InboxEventUnconfirmed":
      return op(
        e._tag,
        `${e.eventTag} left unconfirmed (${e.delivery}): ${e.error}`,
        wrapLink(e.wrapId),
      );
    case "InboxRouted": {
      const { links, summary } = routedSummaryAndLinks(e.event, e.rumorKind);
      return op(e._tag, summary, { ...links, ...wrapLink(e.wrapId) });
    }
    case "PlainOperationSucceeded":
      return op(
        e.name,
        e.name,
        e.eventIds.length ? { wrap: [...e.eventIds] } : {},
      );
    case "ProfileWatchRouted":
      return op(
        e._tag,
        profileWatchSummary(e.event, e.kind),
        wrapLink(e.eventId),
      );
  }
};
export interface PersistentInspectorLogStats {
  oldestAt: number | null;
  rowCount: number;
  totalSize: number;
}
export interface InspectorLogStorage {
  apply: (mutation: {
    appendedRows: CollectedInspectorRow[];
    deletedRows: CollectedInspectorRow[];
  }) => Promise<void>;
  clear: () => Promise<void>;
  load: () => Promise<CollectedInspectorRow[]>;
}
const MAX_AGE_MS = 86_400_000;
const MAX_SIZE = 25 * 1024 * 1024;
const byOrder = (a: CollectedInspectorRow, b: CollectedInspectorRow) =>
  a.id - b.id || a.at - b.at;
export const serializeInspectorLogsNdjson = (
  rows: CollectedInspectorRow[],
): string =>
  rows.length === 0
    ? ""
    : `${[...rows]
        .sort(byOrder)
        .map((r) => JSON.stringify(r))
        .join("\n")}\n`;
export const makePersistentInspectorLog = (storage: InspectorLogStorage) => {
  type Entry = { row: CollectedInspectorRow; size: number };
  const pending: { client: string; row: InspectorRow }[] = [];
  const listeners = new Set<(s: PersistentInspectorLogStats) => void>();
  let entries: Entry[] | null = null;
  let nextId = 1;
  let totalSize = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let init: Promise<void> | null = null;
  let queue = Promise.resolve();
  const statsOf = (): PersistentInspectorLogStats => ({
    oldestAt: (entries ?? []).reduce<number | null>(
      (o, e) => (o === null ? e.row.at : Math.min(o, e.row.at)),
      null,
    ),
    rowCount: entries?.length ?? 0,
    totalSize,
  });
  const notify = () => {
    if (entries === null) return;
    const s = statsOf();
    for (const l of listeners) l(s);
  };
  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
  const enqueue = <T>(op: () => Promise<T>): Promise<T> => {
    const res = queue.then(op, op);
    queue = res.then(
      () => undefined,
      () => undefined,
    );
    return res;
  };
  const commit = async (existing: Entry[], added: Entry[]) => {
    const cutoff = Date.now() - MAX_AGE_MS;
    const ret = [...existing, ...added].filter((e) => e.row.at >= cutoff);
    let size = ret.reduce((s, e) => s + e.size, 0);
    let i = 0;
    while (i < ret.length && size > MAX_SIZE) size -= ret[i++]?.size ?? 0;
    const next = ret.slice(i);
    const kept = new Set(next.map((e) => e.row));
    await storage.apply({
      appendedRows: added.map((e) => e.row).filter((r) => kept.has(r)),
      deletedRows: existing.map((e) => e.row).filter((r) => !kept.has(r)),
    });
    entries = next;
    totalSize = size;
    notify();
  };
  const ensure = (): Promise<void> =>
    entries !== null
      ? Promise.resolve()
      : (init ??= (async () => {
          const ordered = [...(await storage.load())].sort(byOrder);
          nextId = ordered.reduce((hi, r) => Math.max(hi, r.id), 0) + 1;
          await commit(
            ordered.map((row) => ({ row, size: JSON.stringify(row).length })),
            [],
          );
        })());
  const flush = async () => {
    clearTimer();
    if (pending.length === 0) return;
    const incoming = pending.splice(0);
    await enqueue(async () => {
      await ensure();
      const added = incoming.map(({ client, row }) => {
        const collected: CollectedInspectorRow = {
          ...row,
          client,
          id: nextId++,
        };
        return { row: collected, size: JSON.stringify(collected).length };
      });
      await commit(entries ?? [], added);
    });
  };
  return {
    append(client: string, rows: InspectorRow[]) {
      pending.push(...rows.map((row) => ({ client, row })));
      timer ??= setTimeout(() => void flush(), 250);
    },
    initialize: async () => (await enqueue(ensure), statsOf()),
    subscribe(l: (s: PersistentInspectorLogStats) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async clear() {
      pending.length = 0;
      clearTimer();
      await enqueue(async () => {
        await storage.clear();
        entries = [];
        totalSize = 0;
        init = Promise.resolve();
        notify();
      });
    },
    async rows() {
      await flush();
      await enqueue(ensure);
      return (entries ?? []).map((e) => e.row);
    },
  };
};
const toJsonSafe = (v: unknown, depth: number): U.JsonValue => {
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v);
  if (typeof v === "string")
    return v.length <= 10_000
      ? v
      : `${v.slice(0, 10_000)}…(+${v.length - 10_000} chars)`;
  if (v instanceof Uint8Array) return `Uint8Array(${v.length})`;
  if (v instanceof Error)
    return { name: v.name, message: U.getUnknownErrorMessage(v, "") };
  if (depth >= 10) return "…(max depth)";
  if (Array.isArray(v)) {
    const items = v.slice(0, 500).map((e) => toJsonSafe(e, depth + 1));
    if (v.length > 500) items.push(`…(+${v.length - 500} more)`);
    return items;
  }
  if (typeof v === "object") {
    const out: U.JsonRecord = {};
    for (const [k, val] of Object.entries(v))
      if (val !== undefined) out[k] = toJsonSafe(val, depth + 1);
    return out;
  }
  return String(v);
};
export const prepareInspectorRows = (
  rows: ReadonlyArray<InspectorRow>,
): InspectorRow[] =>
  rows.map((r) => ({ ...r, payload: toJsonSafe(r.payload, 0) }));
