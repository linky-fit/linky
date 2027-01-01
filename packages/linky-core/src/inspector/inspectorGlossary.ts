import type { CollectedInspectorRow } from "./inspectorRows";
import { nostrKindLabel } from "./nostrKindNames";
import { isRecord } from "../utils/unknown";

// Human vocabulary for inspector rows: per-tag and per-kind explanations shown
// by the inspector UI.

const NOSTR_KIND_EXPLANATIONS: Record<number, string> = {
  0: "Profile metadata: display name, picture, and lightning address.",
  7: "Reaction to a message (emoji) — inside Linky it travels as the rumor of a gift wrap.",
  14: "Unsigned chat message rumor — normally only seen inside a decrypted gift wrap.",
  1059: "NIP-59 gift wrap: an encrypted envelope that hides sender and content. Outer timestamps are randomized up to 2 days back, so inbox sync re-queries a window and the same wraps legitimately reappear.",
  10000:
    "NIP-51 mute list: the pubkeys this user blocked, as public p tags. Each device merges the newest one into its block list before its inbox opens.",
  10002:
    "NIP-65 relay list: announces which relays this user writes to and reads from.",
  10019: "NIP-61 mint, relay and key preferences for receiving Nutzaps.",
  10050:
    "NIP-17 DM inbox relay list: tells other clients where to deliver gift-wrapped DMs for this user.",
  30000:
    "NIP-51 follow set. Linky encrypts contact public keys to the publishing identity.",
  30315: "NIP-38 user status.",
  38000:
    "NIP-87 mint recommendation. A public review may include a star rating.",
  38172:
    "NIP-87 Cashu mint announcement. A signed announcement can supply the URL for a review that references it.",
  34133:
    "Linky listings: the author's cash intent and goods or services, encrypted so that only the contacts with a key slot in the event can read it.",
};

const TAG_DESCRIPTIONS: Record<string, string> = {
  "signer.connect":
    "The user asked a signer to select a Nostr identity. No credentials have changed yet.",
  "signer.identity":
    "This device saved or removed its signer public key and will restart with the selected identity.",
  "signer.unavailable":
    "The signer could not complete the named NIP-55 operation. Check its remembered permissions for Linky.",
  "mintRecommendations.fetch":
    "Linky requested recent public Cashu mint reviews and any needed mint announcements from the configured read relays. It matches issuers locally and counts one rating per signing key and mint.",
  "voice.call":
    "Voice call settings, availability updates, call states, signaling and wake or relay service failures. The call id links the steps without recording media, network addresses or credentials.",
  "groupConversations.started":
    "The user chose recipients for a group conversation. No message is sent until they press Send.",
  "groupConversations.delivery":
    "The result of a group send or retry. A missing DM relay list stops publication. Failed copies can be retried with the same rumor id.",
  "groupConversations.renamed":
    "The user renamed a group conversation: a message carrying the new name as its NIP-17 subject was stored after every participant's relays accepted it. The payload has the name's length.",
  "conversations.pinned":
    "The user pinned a direct or group conversation to the top of the contacts tab: a `pinnedConversation` row now keeps it there on every device. The payload has how many peers it has.",
  "conversations.unpinned":
    "The user unpinned a conversation: its `pinnedConversation` row was removed on every device and it went back among the others. The payload has how many peers it has.",
  "chat.sendGroupMessage":
    "Publishing one independently encrypted copy of a group message to the participant’s DM relays.",
  "secrets.nativeBackfill":
    "On native app start, every identity secret found in WebView localStorage was checked against the native secret store (iOS Keychain, Android encrypted preferences). backfilled: it was missing natively, got written and read back equal. alreadyPresent: the native copy matches. mismatch: the native copy differs and was left alone. failed: there is no native store, or the read, write or read-back failed. localStorage is never changed. Outcomes are listed by storage key; values are never logged.",
  "liveUpdate.downloaded":
    "The Android app downloaded a newer web bundle published for its native runtime and verified its signature and SHA-256. It applies like a web update: right away on a fresh untouched launch, otherwise from the update banner.",
  "liveUpdate.applying":
    "The Android app is switching to a downloaded web bundle and reloading. The bundle is kept only once it mounts; if it never does, the next launch runs the previous bundle.",
  "liveUpdate.booted":
    "The Android app mounted a live-updated web bundle that matches its native runtime and kept it for later launches.",
  "liveUpdate.rejected":
    "A live update was applied but never mounted: the launch after it ran the previous bundle. The app stops offering that version until a newer release arrives.",
  "liveUpdate.failed":
    "Checking for, downloading or settling a live update failed (network, a rejected signature, a SHA-256 mismatch, storage). The app keeps its current bundle and checks again later.",
  "app.renderFailed":
    "A screen failed to render and the app replaced itself with the crash screen, which offers the diagnostics download and a reload. The payload names the error with secrets redacted; the diagnostics hold its stack.",
  "navigation.screenLoadFailed":
    "The web app could not download a screen's script, for example while offline. The screen says so and tries again when opened, on a tap and once the device is back online. attempt counts the tries since the screen opened.",
  "navigation.screenLoadRecovered":
    "A screen whose script had failed to download has loaded and shows.",
  "navigation.screenOutdated":
    "The server no longer has a screen's script because another version of the app was deployed. The screen offers to reload the app; nothing reloads by itself.",
  "navigation.unknownPath":
    "The web app opened on a path no screen has. linkWaiting: a link came along in the address's fragment, so the app opens its home, where the link is handled; otherwise it shows the not-found screen. The path itself is not logged.",
  "nfc.read":
    "An iPhone scan finished, was cancelled or failed. The result names the session status only. The scanner records the type of the accepted link separately.",
  "nfc.written":
    "An NFC write of a linky.fit profile link or Cashu token finished on iOS or Android. Success means the tag holds the link and a token now counts as written to NFC. Cancellation can come from the user, the system sheet or leaving the screen. Occupied asks before replacing existing records and tooSmall means the link exceeds the tag capacity. Disabled means NFC is off, busy means another write was running, unsupported means the phone has no NFC and error means the write failed. The operation link identifies the token. The tag contents are never logged.",
  "installBanner.prompted":
    "The user opened the browser's own install prompt from the install banner on a mobile browser. The browser then installs Linky or the user declines, which keeps the banner away like a dismissal.",
  "installBanner.dismissed":
    "The user dismissed the install banner on a mobile browser; it stays away on this device for a week.",
  "profile.pictureUploadStarted":
    "A cropped profile photo is being uploaded publicly before publishing its URL to Nostr. The blob link is the SHA-256 of the photo bytes.",
  "profile.pictureUploaded":
    "The public photo upload returned an HTTPS URL and a matching SHA-256. The profile can now publish that URL.",
  "profile.pictureUploadFailed":
    "The public photo upload failed. The profile save stops before replacing the previously published photo.",
  "profile.photoFailed":
    "The user picked a profile photo or opened the selfie camera and got no photo: the image could not be read, or the camera was denied or missing. The payload has the raw error.",
  "profile.saveFailed":
    "Saving the own profile stopped: the photo upload failed, or no relay took the status or the profile. The form keeps the edits. The payload has the upload error or the name of the publish failure; the relays' answers are in the wire rows.",
  "identitySwitch.profileChecked":
    "Before switching identity (target custom: a pasted custom identity; default: back to the identity the recovery seed derives), Linky fetched that identity's profile from the current relays and looked up its bought linky.fit name on npub.linky.fit. profile none: relays answered with no profile, so the switch publishes the Linky profile right away. found: the user picks the Linky or the Nostr profile. unchecked: no relay answered, so the user may only publish the Linky profile or cancel. boughtName found makes the name the identity's address and handle; none or lookup-failed use its npub address. The pubkey link is the identity to switch to.",
  "identitySwitch.profileChosen":
    "The user answered the profile choice of an identity switch (target custom or default). check checking means the user cancelled before the check finished. choice linky publishes the Linky name, picture and about; nostr publishes the identity's own profile; both use the identity's Linky address and keep the fields of its own profile Linky does not model. cancel leaves the current identity and stores nothing.",
  "onboarding.legalLink":
    "The user tapped the Terms of Service or Privacy Policy on the welcome screen. The URL identifies the document requested.",
  "auth.capacitorHandover":
    "An Android start found the encrypted preferences the Capacitor shell (fit.linky.app up to 26.12.1) kept the identity in, and moved it into the secure store before reading the session. migrated: the device signed into that account, with its stored secrets and what its recovery seed derives for the ones it lacked, and waits for the account's data from the Evolu relays; identitySource custom means its active nsec is not the seed's. finished: an earlier start saved the account and every secret of it reads back; this one restored a missing identity source marker, copied its attached identity and removed the shell's copy. empty: the shell's preferences held no identity and were removed. The shell's copy stays for the next start on every other outcome: unreadable (it could not be decrypted), noSeed (it holds no recovery seed), invalidSeed (its seed derives nothing), signedIn (the device holds another account, or not all of this one), secretsUnavailable (the secure store could not answer), notSaved (the app could not save the secrets or the identity source marker) and notCleared (the account moved, but the shell's copy was not removed; a later start or a logout removes it). Values are never logged.",
  "auth.accountDeletion":
    "The user confirmed account deletion, the app wrote the terminal marker, synchronized row removals, attempted Nostr withdrawal or removed push registrations. Only the stage is recorded.",
  "auth.loggedOut":
    "User confirmed logout. Every open tab reloads and the first one to boot deletes everything the site stored on this device: the Evolu databases, IndexedDB (including this inspector buffer), localStorage, caches and the service worker. The payload says whether Evolu was connected, i.e. whether unsynced data may have been lost.",
  "auth.logoutNotStarted":
    "The user confirmed a logout, but the device did not take it: the browser's storage or service worker refused. Erasing the device did not start and the user stays logged in. The payload has the raw error.",
  "push.nativeRegistered":
    "The iOS or Android app registered this phone's Expo push token for the identity with the push service, or failed to (no permission, no token on a simulator or a phone without Google Play Services, or a server error); the payload has the platform and the error, never the token. Fires on enabling notifications, on the first start online, on each revalidation when the app comes to the foreground and when the OS rotates the token. Earlier Android builds logged `transport` `fcm` or `unifiedpush` here.",
  "push.nativeUnregistered":
    "The phone asked the push service to forget its push token for the identity, when the user turned notifications off or logged out. `removed` says whether nothing stays registered; `hadToken` whether a token was stored at all.",
  "push.webRegistered":
    "The web app registered this browser's Web Push subscription for the identity with the push service, or failed to; the payload has the error, never the endpoint or its keys. Fires on enabling notifications, on each start with notifications on, and on each revalidation (focus, coming online, a push or a subscription change).",
  "push.webUnregistered":
    "The user turned notifications off: the web app asked the push service to forget this browser's subscription for the identity and dropped the subscription. `disabled` says whether either step succeeded.",
  "push.received":
    "The service worker received a push while this page was open and told it what it did: `shown` a notification, `suppressed` it because a Linky window was visible, or `dropped` it because it was for an identity this device does not run. `kind` is what the push held as far as the worker read it (message, cashu, paymentNotice, onchainTransfer, recurringReminder, undecrypted, or inbox when unread); the wrap link is the gift wrap it announced.",
  "push.backgroundShown":
    "The Android app's background task handled an inbox push: it showed the decrypted message under the sender's name (`decrypted`), showed a generic notification because the wrap could not be fetched or read, or dropped the push because it was for another identity. Pushes arriving while the app is in the foreground skip it. The wrap link is the gift wrap the push announced.",
  "push.subscriptionChanged":
    "The browser replaced or dropped the Web Push subscription (pushsubscriptionchange); the page registers again right away.",
  "push.notificationOpened":
    "A tapped notification opened the app on `target`: the conversation (chat), the on-chain transfer, or the contacts or wallet tab when the notification named neither. Never the ids it carried.",
  "recurring.remindersSynced":
    "The app told the push service when to remind this identity of upcoming recurring payments (a minute after each due time still ahead), or failed to. It syncs again when a due time passes, which cancels that reminder because this running app sends the payment. The server stores only the times, never notes, amounts or recipients; the notes due at each time stay on the device.",
  "listings.imageUploaded":
    "The photo picked for a listing was resized, encrypted and uploaded to Blossom before the listing was saved. The payload has its type, size and dimensions; the url and key stay out of the log.",
  "listings.imageUploadFailed":
    "The photo picked for a listing could not be prepared or uploaded, so the listing was not saved and the form stayed open.",
  "listings.attached":
    "The user replied to or shared a listing, or picked one from the composer's @ suggestions: it is attached to the composer of the chat in the contact link, replacing any other. The pubkey link is the listing's author.",
  "listings.sharedSent":
    "A message carrying a shared listing was enqueued. Message, rumor and contact links tie it to the send; the pubkey link is the listing's author. The payload says whether it had a note or a photo, never the photo's url or key.",
  "listings.storeFailed":
    "Contacts' listings documents newer than their stored copies could not be written to the synced `peerListings` table. They still show on this device; the next document or sync tries again. The payload lists the authors.",
  "moderation.failed":
    "The device did not store a block, a report, a withdrawal or the hiding of a reported listing; the user saw a message without the reason. The payload names the action and the raw error. It never names the person or listing.",
  "listings.publishHeld":
    "The user's listings document changed, but an older contacts or peer listings shard has not synced for 15 s, so it is not published yet: that shard could still remove a contact from a group or a listing to pass on. The user got a toast; the publish follows once the shards synced and the device is online.",
  "moderation.changed":
    "The user reported a person or listing to direct contacts, withdrew a report or dismissed a warning. Only the action and subject type are recorded.",
  "listings.hidden":
    "The user hid someone's listing, a contact's or a stranger's: a `hiddenListing` row now keeps it out of Goods & services on every device, any `pinnedListing` row for it was removed, and it is never passed on. The payload has the author pubkey and listing id.",
  "listings.shown":
    "The user showed a hidden listing again: its `hiddenListing` row was removed on every device. The payload has the author pubkey and listing id.",
  "listings.pinned":
    "The user pinned someone's listing to the top of Goods & services: a `pinnedListing` row now keeps it there on every device, and a `hiddenListing` row for it was removed. The payload has the author pubkey and listing id.",
  "listings.unpinned":
    "The user unpinned someone's listing: its `pinnedListing` row was removed on every device and it went back to its section. The payload has the author pubkey and listing id.",
  "listings.paused":
    "The user paused one of their own listings: its `listing` row got `pausedAtSec`, so the next listings document leaves it out. The payload has the listing id.",
  "listings.resumed":
    "The user resumed a paused listing of their own: its `pausedAtSec` was cleared, so the next listings document carries it again. The payload has the listing id.",
  "contacts.npubSaved":
    "A Nostr contact was saved after the duplicate check. The contact link identifies the new row; the insert itself runs in the background.",
  "contacts.sharedProfileOpened":
    "A profile link (`#add/<npub>` from a linky.fit profile page) was opened once the account hydrated. The contact link identifies the saved or already existing contact whose conversation opens next; created tells which.",
  "scan.read":
    "The scanner handed on a code from the camera, an image, NFC or the clipboard. The payload names its kind (npub, token, invoice, bank payment, login and so on), where it came from and the scanner's entry point. The text itself can be a token or a login secret and is never logged.",
  "links.sharedProfileHeld":
    "A profile link has waited 15 s because the account's contacts have not all synced, so opening it could save a contact twice. The user got a toast; the link opens once they synced.",
  "links.inboundOpened":
    "A link from outside the app was handled once a signed-in, hydrated session was there: a web link's fragment or a nostr, cashu, nostrconnect or linky URL. The payload names its kind and where it came from; never the link, which can carry a token or a login secret.",
  "contacts.writeFailed":
    "The device did not store a contact change the user or Linky made; the user saw a message without the reason and a form kept its input. The payload names the action (save, delete or restore) and the raw error. The contact link identifies the row, which a failed first save never created.",
  "contacts.deleted":
    "User deleted a contact: the contact row (contacts scope) records the deletion time in archivedAtSec and the conversation's read cursor moves there; the row and its messages stay. The contact and conversation links identify both rows.",
  "unknownSenders.messageStored":
    "A message to or from a peer who is not a contact was stored in the unknown senders scope, which syncs to the user's other devices and keeps fewer shards than conversations. Fires once per message; a refetch of a stored rumor is skipped. Message, rumor and pubkey links identify it.",
  "unknownSenders.movedToContact":
    "An unknown sender turned out to be a contact (saved, matched by npub or lightning address, or restored after a deletion), and their messages moved from the unknown senders scope into the contact's conversation under the same ids. Pubkey, contact and conversation links identify both sides; the payload counts the moved messages.",
  "unknownSenders.removed":
    "The user blocked an unknown sender and their messages were removed from the unknown senders scope on every device. The pubkey link identifies the sender.",
  "contacts.restored":
    "A deleted contact came back, either by the user undoing the deletion or because an incoming message newer than the deletion time arrived; it clears archivedAtSec on the contact and on its conversation, where older app versions keep it.",
  ShardsForgotten:
    "Explicit local forget of old chat shards, conversations and unknown senders' messages alike. Evolu deletes each forgotten shard's local rows and history while leaving relay history untouched. Payload lists scope, index and owner; owner links correlate with shard rotation and subscription rows.",
  OwnerDeleted:
    "Evolu deleted a shard owner's local rows and history (initiated in this tab or a sibling tab) and ended its sync subscriptions across tabs. The owner link names the deleted shard.",
  "evolu.shardsForgetFailed":
    "Forgetting one or more old chat shards failed (for example, the database was held). Retention stayed at the last confirmed deletion so surviving shards remain visible and retrying continues cleanly.",
  ShardsSubscribed:
    "The set of owners this device syncs was reconciled: the app owner plus every visible shard of every scope, at boot, after each rotation and after explicit forgetting. Owner links list the whole set; the payload says why and how many.",
  AccountHydrated:
    "The account's data has arrived from an Evolu relay: the app owner and then every shard its pointers make visible finished a sync round. Nostr and the writes the user did not ask for start only after this. Owner links list the synced owners; the payload gives the owner count and the time since the page loaded.",
  ShardRotated:
    "A scope's shard pointer moved to a new index, rotated on this device (its writes crossed the byte or mutation rule, or the debug page asked) or on another one. The new shard is subscribed for sync; the owner link is its id.",
  OwnerSyncFailed:
    "A route of the owner to an Evolu relay failed, as Evolu's sync state reports it, such as with ProtocolQuotaError when the relay stores no more for the owner. The owner stays unsynced through that relay until a later round succeeds, so hydration and pointer repair keep waiting for it. The owner link names the owner; the payload names the error.",
  WriteFailed:
    "Evolu could not store a local write, so none of its batch was stored. The write fails, so its caller retries or reports it like any failed write. Owner links name the affected owners; the payload names the tables, the row count and the error.",
  WriteSlow:
    "A local write took 250 ms or more from being queued to Evolu's worker applying it. Evolu re-runs every subscribed query inside each write, so the time grows with what the app keeps subscribed and with how much data the device holds. The payload gives the tables, the row count and the duration.",
  ReadSlow:
    "A local Evolu read took 100 ms or more. queryMs includes time spent in SQLite and waiting behind Evolu sync work on the JS thread; mapMs is JS row mapping time.",
  ShardPointerRepaired:
    "After hydration, a scope's shard pointer stood below a shard that holds rows, so this device moved it back up to the newest such shard and the shards in between are read again. It happens when a device wrote the pointer from a stale read, such as a seed restore on an older build. The payload gives scope, from and to; the owner link is the shard now active.",
  LaneMigrationStarted:
    "First launch on this device after the shard storage update: the old owner lanes are about to be copied into the per-scope shards. Owner links list the legacy lanes read.",
  LaneMigrationScopeIngested:
    "One scope of the lane migration finished: how many rows of each table were copied into the active shard and how many were skipped (a required column missing, a reaction without its message).",
  LaneMigrationDone:
    "The lane migration finished. The payload carries the per-table counts, whether the grace period for older app versions, 180 days from release 26.9.18, is still running, the lanes' change count and the count the account recorded before. When the account's record covers the lanes, messages and transactions are skipped: another device copied them, possibly into shards this device does not keep.",
  LaneGracePeriodReingestStarted:
    "A later launch inside the grace period, at most once a day per device: the old lanes are checked for changes, and read again when they changed, so rows written by an older app version reach the shards.",
  LaneGracePeriodUnchanged:
    "A later launch inside the grace period found the old lanes holding the same changes as at the last ingest, so it skipped reading and ingesting them. Owner links list the lanes checked.",
  LaneGracePeriodReingested:
    "A boot or late-row grace-period re-ingest finished; counts show which lane rows were newer than their shard copies. Messages and transactions are skipped when the account's recorded change count already covers the lanes.",
  LaneSpentProofsMirrored:
    "During the migration grace period, spent shard proofs mark their existing legacy copies spent so older devices stop counting them. Owner and proof links identify the copies; no proof secrets are logged.",
  UnknownSenderOverlayImported:
    "After hydration, the unknown-sender messages this device kept in its localStorage overlay were imported into the unknown senders scope and the overlay was cleared. Messages another device already stored and messages of blocked senders are skipped; the payload counts both sides. Message and pubkey links identify the rows.",
  ArchiveCopiedToContact:
    "After hydration, conversation archives this device sees were copied onto their contacts, where the archive state now lives. It also fires for archives an older app version wrote on the conversation; an archive is copied only onto a contact without one, and an unarchive clears both, so it is never undone. Contact and conversation links identify the rows.",
  ProxyPaymentCurrenciesMovedToSetting:
    "After hydration, the currencies the own profile status offers as proxy payments were carried into the synced `proxyPaymentCurrencies` setting, from which the listings document names them to the contacts. It fires only while the setting is unset. The payload lists the currencies.",
  HiddenListingsMovedToTable:
    "After hydration, the listings hidden in this device's localStorage or on contact rows (`hiddenListingIdsJson`, nightly builds) moved into the `hiddenListing` table, the stored keys were dropped and the contact column cleared. A listing another device already showed again stays shown. The payload lists the author pubkeys and listing ids; contact links identify the cleared rows.",
  "evolu.legacySpentProofSyncFailed":
    "A terminal proof state could not be mirrored to legacy storage. An older device may show stale funds until its mint check corrects them; the next proof change retries.",
  "cashu.sendForgetFailed":
    "A send whose token message went out could not be closed afterwards. It stays pending, where the transfer cleanup closes it once the message shows as sent, and return-to-wallet still works on it. The operation link names the send.",
  "wallet.operationFailed":
    "A payment, receive, topup, move between mints or token update threw instead of answering with one of linkshu's own errors, for example because a recipient's Lightning address gave no invoice. The payload has the error's name and the key of the text the user saw; its message is left out, as it can repeat a payment service's answer. Failures linkshu names are in the cashu rows.",
  "cashu.mintUnreachableSkipped":
    "A payment's mint did not answer, so it tried the next mint that covers the amount. Nothing moved at the skipped mint; payments try it last for five minutes or until it answers. The payload names both mints.",
  "cashu.mintShortSkipped":
    "A payment's mint holds the amount but not the fee on top, or charges a fee that would consume the whole token, so it tried the next mint that covers the amount. Nothing was sent from the skipped mint. The payload names both mints.",
  "evolu.shardPointerRepairFailed":
    "Writing a repaired shard pointer failed; the pointer stays where it was and the next launch checks again.",
  "evolu.laneMigrationScreenReleased":
    "The first-run migrating screen waited 15 seconds for an Evolu relay and gave way to the app. The legacy lanes are still copied into the shards once a relay answers; until then the app shows the shards as they are.",
  "evolu.laneMigrationFailed":
    "The lane migration threw before it could finish; the done flag stays unset and the next launch retries. The app keeps running on the lanes meanwhile.",
  EvoluSyncRetry:
    "The user retried Evolu sync after a quota error (via requestSync) or reloaded the app to apply server configuration changes. Local history is preserved.",
  EvoluError:
    "Evolu reported a database or sync error. The owner link identifies the affected sync account when available; relay reachability alone does not confirm its data synced.",
  WirePublished:
    "Outgoing: linkstr signed a gift wrap and handed it to the listed relays; the payload includes per-relay accepted/failed results. A recipient copy usually has one row per relay, written when that relay answered. One operation usually produces two wraps: a copy for the recipient and a copy for the sender's own devices.",
  WireSubscribed:
    "linkstr opened a live subscription with this filter at the relay; matching events stream in as WireEventReceived rows until it closes.",
  WireRequestResent:
    "The relay sent neither EOSE nor CLOSED for a subscription or fetch within half the EOSE timeout, so linkstr sent the same filter again on a fresh subscription; whichever answers first is kept. Relays drop queries this way under load.",
  WireEventReceived:
    "An event delivered by a relay on an open subscription, before decryption or routing. Follow its wrap id to see what the inbox made of it.",
  InboxWalkGivenUp:
    "A read relay's last attempts all ended before its backfill walk finished, so the inbox cursor no longer waits for that relay; the relay keeps being retried, and wraps only it holds are fetched once it answers.",
  InboxEventUnconfirmed:
    "The app's inbox handler failed on an event, so the event stays unconfirmed and holds the inbox cursor until the inbox reopens; the next session fetches it again. The wrap link ties it to the event's InboxRouted row.",
  InboxRouted:
    "The inbox decrypted an incoming gift wrap and routed it to an app-level fact (e.g. ReactionAdded) — or dropped it (WrapDropped) when the rumor could not be used, for example an unsupported kind.",
  AttachmentLoadFailed:
    "A chat photo, PDF or listing photo could not be downloaded or decrypted. `attempt` counts this view's tries: above 1, the user pressed Try again or the device came back online.",
  ChatImageShared:
    "User exported a decrypted chat image through the system share sheet; the rumor link ties it to the message it came from.",
  ChatImageSaved:
    "User saved a decrypted chat image as a file download; the rumor link ties it to the message it came from.",
  ChatImageSaveFailed:
    "A decrypted chat image could not be saved for a reason other than the user cancelling; the app told the user.",
  ChatFileShared:
    "User exported a decrypted chat PDF through the system share sheet; the rumor link ties it to the message it came from.",
  ChatFileSaved:
    "User saved a decrypted chat PDF as a file download; the rumor link ties it to the message it came from.",
  ChatFileSaveFailed:
    "A decrypted chat PDF could not be saved for a reason other than the user cancelling; the app told the user.",
  ChatFileShareFailed:
    "System share of a chat PDF failed for a reason other than the user cancelling; the app fell back to a file download when triggered from the message menu.",
  AppDataExported:
    "User exported contacts and the cashu wallet as a backup file: a browser download on the web, the system share sheet in the native shell. The payload holds counts only, never the rows.",
  AppDataExportFailed:
    "The backup file could not be built or handed to the platform for a reason other than the user dismissing the share sheet.",
  "bankOffer.recipientPinned":
    "Bank details are reserved for this recipient in IndexedDB, committed before publishing, so the choice survives the app being killed. Retries and resends after a restart keep the same recipient even if delivery acknowledgments are lost or earlier acceptances arrive late.",
  "bankOffer.liveOfferReopened":
    "The user asked to offer a bank QR that already has a live proxy payment offer from this device, so that offer was opened instead of sending a second one that would pin the bank details to another payer.",
  "bankOffer.staggerExtended":
    "A staggered proxy payment offer reached its next queued recipient: the configured delay elapsed without a winner, so the offer was extended while keeping the original expiry.",
  "payment.offlineQueueDropped":
    "After hydration, payments an older release queued while offline were dropped, since payments now fail offline instead of waiting. None had a token yet, so no funds moved; each chat placeholder now says the payment failed. Message links identify the placeholders.",
  "paymentRequest.authorizationLost":
    "The reviewed request or approved recipient changed during token creation. Delivery was stopped and the app attempted to return the pending transfer to the wallet; a failed return leaves it recoverable.",
  "paymentRequest.planned":
    "The wallet chose how to pay a NUT-18 payment request of this amount, before anything moved: Direct from a mint the request accepts (other mints before the default one), NeedsMintMove into the default mint, Lightning from another mint into one the request accepts, or why it cannot pay. The fee is what leaves the wallet on top of the amount.",
  "paymentRequest.lightningMove":
    "To pay a request at a mint the wallet held too little at, the amount plus the send's fee allowance was moved over Lightning (melt at the source, mint at the target). Once moved, the sats stay at the target even if the payment then fails.",
  "paymentRequest.delivery":
    "The NUT-18 payment payload left over the request's transport: a NIP-17 message to the request's nprofile and its relays, or a POST to its URL. queued means the message is stored but no relay took it yet; failed POSTs are taken back into the wallet. A delivered POST with a detail failed at the transport, but the mint says its recipient claimed the token; unconfirmed means the mint could not tell, so the send stays pending.",
  "messages.deleted":
    "The user deleted a message for both sides: the local row became a placeholder (deletedAtSec set, text replaced), its reactions went, and a NIP-09 deletion request (kind 5 with a k tag naming the message kind) was queued for the peer. The rumor link is the deletion, the message link the deleted rumor id.",
  "reactions.oldKept":
    "The user changed their reaction and the new one was queued, but the old one could not be removed from this device or its removal could not be queued. The new one is shown, and the next change to it removes the old one too. The rumor link is the message.",
  "messages.actionFailed":
    "Sending, editing, deleting or reacting to a message in a direct conversation failed on this device. The payload names the action, the copy the user saw and the technical reason. Nothing is retried on its own unless the copy says the change will still be sent.",
  "messages.deletedByPeer":
    "The peer deleted a message of the conversation; the matching local row became a placeholder and its reactions were removed. A deletion is honoured only for messages of the chat with that peer.",
  "messages.deletionConfirmed":
    "The echo of an own deletion sent from another device still found the message here and turned it into a placeholder; usually Evolu sync marked the row first and this never fires.",
  "paymentRequest.editRejected":
    "An incoming edit tried to create or change a payment request. Payment requests are immutable; the sender must send a new request.",
  "paymentRequest.paymentLinked":
    "An incoming NUT-18 payment payload names the request id of a payment request the user sent in the same conversation, so its receive is recorded as that request's fulfillment. Fires when the auto-receive starts; the paymentRequest link is the request id, the rumor link the payment message.",
  "onchainTransfer.requested":
    "The user requested an on-chain transfer from the on-chain operator: the transfer row was stored and the OnchainTransferRequest app message queued on the outbox (rumor link). The onchainTransfer link is also the paymentRequest link, because the transfer id is the NUT-18 request id both sides use. The payload has the direction, amount, the service fee in basis points the user saw and the bitcoin network; addresses stay out.",
  "onchainTransfer.cancelSent":
    "The user cancelled a transfer before any funds moved: OnchainTransferCancel was queued for the on-chain operator and the transfer shows as cancelled from now on. The payload names the phase it was cancelled in.",
  "onchainTransfer.failed":
    "The device could not queue an on-chain transfer's request or cancel for the operator, or could not store the transfer, its payment time or its cancel. The payload has the error and the i18n key of the text the user saw.",
  "onchainTransfer.updateReceived":
    "An update from the on-chain operator moved one of the user's transfers to a newer revision and was stored. Only updates from the configured operator's pubkey, for a transfer held with that operator, and with a higher revision than the stored one are applied; inbox replays and older revisions write nothing and emit no row. A live update that makes the transfer ready, completed, declined or refunded also shows the user a toast or a PWA notification, unless that transfer is open.",
  "onchainTransfer.supportOpened":
    "The user tapped Contact support on an on-chain transfer screen. Linky saves the on-chain operator as a contact unless it is one and opens their chat, the user's support chat; opened false means saving the contact failed and the status line says why. The onchainTransfer link is missing when it came from the send or receive screen, before any transfer existed.",
  "onchainTransfer.payoutChecked":
    "Linky looked on chain (the Esplora API under the operator's explorer) for the payout of a paid on-chain send the operator has not completed, and found none yet, or the lookup failed (the payload says why). It checks only when the user opens the payout address in the explorer from the transfer screen, so the explorer learns the user's IP address by their own action; an operator may settle a transfer by hand without sending completed.",
  "onchainTransfer.payoutFound":
    "Linky found a transaction paying the send's payout address at least its amount, unconfirmed or mined after the request, that settles none of the user's other transfers, and stored its txid on the transfer, which completes it. stored false means the write failed and the next check tries again.",
  "onchainTransfer.sendTapped":
    "The user tapped Send on an accepted on-chain send. payable false means the operator's payment request does not name this transfer, its amount or the operator, and nothing was paid; otherwise the usual payment request flow (paymentRequest rows) pays it and the transfer is marked sent once paid.",
  "paymentRequest.paymentUnlinked":
    "An incoming NUT-18 payment payload names a request id the user sent no payment request with in that conversation (a topup QR, another wallet's request, or a copied id). It is still received, just not linked to a request. A bare token names no request and emits nothing.",
  "bankOffer.snapshotNotAuthorized":
    "A bank-offer snapshot was rejected or held for an authenticated offerer snapshot. It cannot update the offer or authorize settlement yet.",
  "bankOffer.staggerDropped":
    "The queued recipients of a staggered proxy payment offer were discarded because the offer stopped being open — someone accepted it, it ended, or it expired.",
  "muteList.fetchOwn":
    "Before the inbox opens, and before each block is published, the user's newest kind-10000 mute list is fetched from every read and write relay; the result is null when no relay holds one.",
  "inbox.cursorLoaded":
    "The Nostr inbox opened and read its cursors: this device's local one and the synced one any device of the account wrote. It starts from the newer of the two, minus the two-day backdate margin, or from the fallback window when neither exists. The pubkey link names the identity.",
  "inbox.syncedCursorWritten":
    "This device wrote its inbox cursor to the synced setting, so a restored or second device starts its backfill there. Written when the inbox moves its cursor 12 hours past the synced value; the payload holds the new and previous value.",
  "inbox.syncedCursorWriteFailed":
    "Writing the synced inbox cursor to Evolu failed; the local cursor is unaffected and the next advance tries again.",
  "reactions.retractionStored":
    "A retraction arrived for a reaction this device has not stored, so a removed copy was written in its place; any device that receives the reaction later finds it removed. The rumor link is the reaction's id, the pubkey link who retracted it.",
  "blockList.muteListMerged":
    "The newest mute list was merged into this device's block list. Each block and unblock carries its time (in the list's encrypted content), and per pubkey the later change wins, a tie keeping the block; a block made here that no relay has confirmed yet also beats a later-dated unblock. A public entry without a time counts as blocked when its list was signed, or as the oldest block in a list with timed changes. Added and removed list what the merge changed locally; publish says the merged list goes out, after which the list is fetched again (up to three times) to confirm no concurrent publish replaced it. A fetch that cannot tell whether a list exists merges nothing. The wrap link is the fetched list's event id.",
  "blockList.muteListReceived":
    "The live subscription to the user's own mute list delivered a list newer than the last one it delivered this session, usually one another device published, and it was merged into this device's block list with the same rules as blockList.muteListMerged. Added and removed list what the merge changed locally. Publish says the list lacks a change this device holds, so a mute list sync follows; that sync publishes only if the relays' newest list lacks it too, so this device's own publish echoing back publishes nothing. The wrap link is the received list's event id.",
  "blockList.blocked":
    "The user blocked a pubkey: a saved contact (which is deleted with it unless it already was) or an unknown sender. The mute list sync follows, so the user's other devices learn it.",
  "blockList.unblocked":
    "The user unblocked a pubkey, from Settings or by undoing a block. The mute list sync follows; new messages from the pubkey are accepted again.",
  "beacon.started":
    "The Bluetooth beacon service was started after the key table and trade were pushed to native code. The payload gives the contact count and the trade; keys never appear in the inspector.",
  "beacon.stopped":
    "The app stopped the Bluetooth beacon service: the switch went off, the permissions were lost, the account closed, or a logout or identity switch is about to reload the app.",
  "beacon.keysPushed":
    "A new beacon key table went to native code, after contacts, the block list or the message order changed. Only the contact count is logged.",
  "beacon.tradeSet":
    "The user changed the trade the beacon carries: buy, sell or none.",
  "beacon.permissionChanged":
    "The Bluetooth permission state native reports changed, after a prompt or when the app returned from system settings.",
  "beacon.statusChanged":
    "The native beacon service reported a new status: running, Bluetooth on or off, advertising, or an error. On Android, the notification's Stop action turns the beacon switch off, also when the app was closed at the time. With Bluetooth off the service keeps running and resumes when it comes back.",
  "beacon.nearbySeen":
    "A contact's beacon or identity broadcast was received and they are now nearby. The contact link is the contact id.",
  "beacon.nearbyExpired":
    "A nearby contact's beacon was not received for two minutes, or the beacon stopped, so they are no longer nearby.",
  "profiles.searchProfiles":
    "Add-contact text search: a NIP-50 kind-0 query fanned out to the read relays plus the configured search relays; relays without NIP-50 answer with unrelated profiles, so only hits that match the query locally are returned (the params carry the query and limit).",
  "contacts.dedupeFailed":
    "The contact dedupe the user started threw before finishing; the payload carries the error. Contacts already merged before the failure stay merged.",
  "contacts.ownerMigrated":
    "One-time move of legacy contact rows into the app owner lane after a seed login; the payload counts the rows that were rewritten and those that failed.",
  "profileShare.tiltOpened":
    "The phone was held with the top of the screen pointing down, so the full-screen contact card opened for the person facing it. It closes on tap or when the phone comes back upright.",
  "profileShare.tiltSettingChanged":
    "The user toggled tilt to show profile in Settings. Enabling waits for motion permission; denial or a failed request leaves it off. The payload records the resulting setting and permission outcome.",
  "lnurlAuth.requested":
    "A scanned LUD-04 login request was recognized and put in front of the user; nothing is signed and no key is derived until they approve it. The challenge link ties it to the approval or failure that follows.",
  "lnurlAuth.approved":
    "The user approved an LNURL-auth request and the domain confirmed the login. Linky signed the challenge with a linking key derived per domain from the active Nostr key; the session itself lives at the domain, not in the app.",
  "lnurlAuth.failed":
    "An approved LNURL-auth request did not end in a confirmed login — the domain rejected it (expired challenge, unknown key), answered with something other than OK, or the callback never completed. The payload carries the reason shown to the user.",
  "nostrConnectLogin.requested":
    "A scanned, pasted or opened nostrconnect:// URI was recognized and put in front of the user; nothing is sent to the site until they approve it. The site's name and URL in the payload are its own unverified claims, and the pubkey link is the site's one-off client key. For a login request, domainDocument says why the origin's /.well-known/linkauth.json could not be loaded, which is what lets the request through.",
  "nostrConnectLogin.refused":
    "A nostrconnect:// login was refused without being offered: its origin publishes a valid /.well-known/linkauth.json, so that site logs in with its own Log in with Linky button, and a relay request naming it may come from any page. Nothing was sent to the site. domainName is the name from the site's document; the pubkey link is the requesting client key.",
  "nostrConnectLogin.approved":
    "The user approved a Nostr Connect login and the NIP-46 exchange finished: Linky acked the connect, answered get_public_key and signed at most one login event (signedKind) with the identity key. No session is kept.",
  "nostrConnectLogin.failed":
    "An approved Nostr Connect login did not finish — the site never answered, asked for a signature other than a login, or no relay accepted the replies. The payload carries the error tag; the URI secret is never logged.",
  "connectedApps.connected":
    "The user connected another Nostr app over NIP-46, by approving its nostrconnect:// link or because the app presented the bunker:// link they made in Settings; from here on every open device of the user answers its requests; only the connecting one logs this. The name and URL are the app's own unverified claims, and the pubkey link is the app's client key. The link's secret is never logged.",
  "connectedApps.permissionsChanged":
    "The user changed what a connected app may do without asking, on its screen in Settings or by always allowing a request. The payload has the permissions changed together and whether they are now allowed; * covers everything except what Linky asks about each time.",
  "connectedApps.disconnected":
    "This device removed a connected app and answers nothing it asks anymore; the user's other devices stop once they sync. The reason is user (Disconnect in Settings or in a request's dialog, or a cancelled connection), logout (the app said so itself) or undelivered (no relay took the answer to its link, so it was never connected).",
  "connectedApps.answered":
    "The user answered, on this device, a connected app's request that no permission covered. A question answered on another device, expired or dropped is not logged here; it shows as a remoteSigner.request with ignored true. The answer is once, always (also what else the same action needs; connectedApps.permissionsChanged follows once it is stored, and requests already waiting for it are answered), reject (also the same app's waiting requests of the same kind) or disconnect. The permission names the NIP-46 method, with the event kind for a signature.",
  "linkauthLogin.resolved":
    "A #linkauth link (opened, scanned or pasted) was checked against the site it names: Linky fetched the origin's /.well-known/linkauth.json directly from the device. The outcome is verified, or the reason the login is not offered: unverified-domain (the document could not be loaded or is invalid; detail says why), callback-not-listed (the link's return address is not one the site published) or malformed-link. Verified carries the site's name, its relay count and the delivery kind (callback or nostr). The nonce link ties the check to the login's outcome.",
  "linkauthLogin.requested":
    "A verified #linkauth login was put in front of the user; nothing is signed until they approve it. The audience is the origin the login is bound to; the name comes from the site's domain document. Delivery says how an approval is answered: callback (the browser goes back to the site) or nostr (an encrypted event is published to the site's relays, for a QR code on another device).",
  "linkauthLogin.approved":
    "The user approved a verified login. Linky signed the canonical login event for the audience and nonce with the identity key. With callback delivery it navigated the browser to the site's callback with the event in the URL fragment. With nostr delivery it published the event, encrypted to the site's key, to the relays from the site's document: the wrap link matches the wire rows, and results lists which relays accepted it. Whether the site accepted the login is not visible from here.",
  "linkauthLogin.denied":
    "The user cancelled a verified login and nothing was signed. With callback delivery the browser was sent back to the site's callback with a denied result; with nostr delivery nothing is sent.",
  "linkauthLogin.failed":
    "An approved verified login did not go out: it could not be signed (for example no unlocked identity), or with nostr delivery no relay of the site accepted the event. The dialog stays open so the user can retry; nothing reached the site.",
  "relayList.publishFailed":
    "Publishing the user's NIP-65 / NIP-17 relay lists after an add or remove failed; the local list was already updated, so the relays are out of sync until the next successful publish.",
  "relayList.syncFailed":
    "Fetching the user's relay lists from the relays at startup failed; the app keeps using its cached list.",
  "session.secretsDegraded":
    "At boot the native secure storage failed (an error or no answer within 5 s) for the listed secrets, and the app runs on their localStorage copies. Keys under unreadable have no copy either, so the app treats them as unknown rather than missing: when the wallet seed would come from one, the wallet stays unconfigured for this launch instead of generating a new seed. The payload names the keys, never the values.",
  "session.secretsUnavailable":
    "At boot the native secure storage failed and localStorage holds no identity, so the app shows the signed-out screen without touching the stored account. The payload names the keys that failed.",
  "secrets.nativeWriteRolledBack":
    "Saving identity secrets (a restore, identity switch or new cashu seed) on a native app: the native secure storage failed or did not read back the new value for the keys under missed. The app removed every key of the set from the native store, so the next boot reads the complete new set from localStorage instead of a mix of old and new secrets; notRemoved lists keys the native store also failed to remove. The payload names the keys, never the values.",
  "boot.storageIssue":
    "Web boot: the browser's device storage (OPFS) is unavailable or did not answer within 3 seconds, so the app asks whether to continue in a temporary session. The payload's issue is unavailable or stalled. A stalled probe that answers later lets boot go on with device storage.",
  "boot.temporarySession":
    "Web boot: this page load keeps the database in memory, because the user chose a temporary session. Synced data loads, nothing is saved on the device, and the choice lasts for the browser tab.",
  "boot.fontsMissing":
    "Web boot: a Manrope weight failed to load, or was still loading three seconds after the app asked for it, so this page load shows the fallback font throughout. The payload has the error. The next start tries again.",
  "boot.evolu7Moving":
    "Web boot: the browser still holds an Evolu 7 database, which Evolu moves into the new storage before the app starts. The boot's watchdogs wait meanwhile, since a reload would roll the move back.",
  "boot.evolu7Moved":
    "Web boot: Evolu finished moving the Evolu 7 database and the database answers.",
  "otaUpdate.checked":
    "The phone app asked the update server for a newer over-the-air update on its channel (when it comes back to the foreground, at most every 15 minutes, or from Settings, Advanced, Over-the-air updates; launch checks are expo-updates' own and not logged). A newer update or a rollback is downloaded next.",
  "otaUpdate.downloaded":
    "The phone app downloaded and verified an over-the-air update. It applies on the next reload: from the update banner, or the next launch.",
  "otaUpdate.pending":
    "A downloaded over-the-air update waits, and the update banner offers it.",
  "otaUpdate.reloadRequested":
    "The user took the downloaded over-the-air update. The app reloads into it once no wallet work runs, and starts no new wallet work meanwhile.",
  "otaUpdate.channelChanged":
    "The user picked the over-the-air update channel the phone follows, under Settings, Advanced, Over-the-air updates. Every later check asks that channel, across restarts; the payload has the channel before and after.",
  "otaUpdate.shareRequested":
    "The user tapped Share report in Over-the-air updates. The event records the selected channel and links to the running update. The user can still cancel the share dialog.",
  "otaUpdate.failed":
    "Checking for, downloading or reloading into an over-the-air update failed (network, signature, storage). The payload's stage says which. A failed reload falls back to reloading the running bundle; the app keeps its current bundle and checks again later.",
  "pwa.updateWaitsForWorker":
    "An accepted app update has not taken over after 1.5 s because the previous service worker still answers a request, such as an image from a slow host. The page stays usable, keeps the update banner and reloads into the update once that worker is idle.",
  "pwa.updateWaitsForWalletWork":
    "Applying an app update waits until no other tab runs wallet work (payments, receives, moves); the update applies once they finish.",
  "evolu.serversChanged":
    "The user changed the Evolu server list. The payload records the saved configured and enabled servers, including an empty selection. A reload applies the new transports.",
  "evolu.linkyRelayMigrated":
    "The one-time upgrade enabled the Linky Evolu relay before database startup, preserving the other configured servers and their disabled states.",
  "recommendedRelays.fetched":
    "The app fetched linky.fit/recommended-relays (at launch and once a day). Nostr relays apply right away; Evolu relays apply on the next launch. The payload lists the recommendation and the Nostr relays it dropped, which leave the relay lists too.",
  "recommendedRelays.fetchFailed":
    "Fetching linky.fit/recommended-relays failed; the app keeps using the last fetched recommendation, or the one bundled with the build.",
  "relayList.reconciled":
    "The fetched Nostr relay lists lacked a recommended relay, still carried a dropped one, or the two lists disagreed, so the app published both with the recommended relays plus the user's own. Event links identify the signed list publications; a failed publish retries after 30 seconds.",
  "evolu.userServersMigrated":
    "The one-time upgrade kept every previously configured Evolu relay that is not recommended as one the user added. It runs before database startup; the payload records the old stored list and whether the old built-in defaults applied.",
  "relayList.linkyRelayMigrated":
    "The one-time upgrade published both Nostr relay lists with the Linky relay added. Event links identify the signed list publications; failed attempts remain pending for retry.",
  "history.labelSaved":
    "The user set, changed (both `set`) or removed their private label on an entry of the payment history. The link names the transaction or on-chain transfer; the text stays out.",
  "pay.selectMint":
    "The user picked a source mint for one payment. A null mint restores automatic selection.",
  "pay.step":
    "One step of paying a contact with a cashu token sent as a chat message (start, mint-selected, swap-ok, plan-send-token, publish-pending, publish-ok, publish-failed, payment-notice-publish, message-ack). The client and message links tie the steps to the gift wraps they produced.",
  "profile.ownAddressCheckFailed":
    "npub.cash did not say whether a linky.fit address typed in the profile editor is for sale, so nothing is offered. The payload names only the failure, the HTTP status, an invalid invoice or no answer, as what was typed can be a pasted secret.",
  "profile.ownAddressClaimResumed":
    "One pass over a linky.fit address purchase the profile does not name yet, never paying again. outcome keep: npub.cash did not set the name yet or did not answer, refused it while the wallet does not show the invoice paid (the refusal is kept and shown), or the profile could not be read or saved, so it runs again with a backoff while the app is open; done: the profile names the address; lost: the wallet shows the invoice paid and npub.cash will never set the name for it (taken meanwhile, another name already set, or the payment token refused). The payload names the username.",
  "profile.ownAddressClaimGivenUp":
    "User confirmed giving up a pending linky.fit address claim, offered once its invoice expired or npub.cash refused it. If the payment did go through, the name stays unclaimed. The payload names the username and npub.cash's refusal, if any.",
  "contacts.addToGroup":
    "User assigned the contacts just saved from a chat message to a group; the payload lists the contact ids and the group name.",
  ChatImageShareFailed:
    "System share of a chat image failed for a reason other than the user cancelling; the app fell back to a file download when triggered from the message menu.",
  "mints.fetchInfo":
    "linkshu loaded a mint's published info and keysets afresh for the mint's cached metadata (fee, icon, MPP) without adding it to the known mints. The payload names the mint; MintUnreachable or MintRejected means the refresh failed and the cached row stays as it was.",
  "mints.addKnownMint":
    "linkshu recorded a mint in its known-mint set without contacting it. The payload names the mint; repeating the operation leaves one entry.",
  "mints.removeKnownMint":
    "linkshu tried to forget a known mint. MintInUse means unspent proofs or pending deferred receives still name it; proofCount and deferredReceiveCount report how many. Success removes the seen entry without contacting the mint.",
  "validation.inspectProofStates":
    "Read-only mint status check for the token list or detail. Reports the mint's answer (unspent, pending, spent, unknown) per stored proof without exposing secrets.",
  "validation.awaitSpent":
    "While the QR of an issued token is in front, its mint is asked over a NUT-17 subscription to say when the token's proofs are spent. Success means it said so, and a validation.checkIssued follows at once unless this wallet spent them itself; a failure is a subscription or socket that broke and is retried with backoff while the 10 s check continues. Leaving the screen emits nothing.",
  "validation.checkTransfer":
    "NUT-07 check of one transfer: a send's handed-out proofs, or the proofs a received token text carries. A send whose proofs are all spent closes as claimed.",
  "tokens.discardBalance":
    "The user confirmed discarding a mint’s available sat proofs offline. A false result means the proofs changed before confirmation and nothing was discarded.",
  MintProofsExported:
    "The user passed a mint’s available proofs to the file export. Only the mint and amount are logged.",
  MintRemoved: "The user removed a mint from this device’s list.",
  "tokens.importProofs":
    "Backup proofs were restored in their recorded state without contacting the mint; secrets already in the inventory were skipped. The result counts what was added.",
  "tokens.importOperation":
    "A backup operation was restored as-is; an existing operation with the same key was replaced.",
  "tokens.ingestLegacyRows":
    "Rows of the legacy cashuToken table were carried into the proof inventory: accepted → available, reserved → held by its pending melt (available when none matches), issued/externalized → a send transfer with handed-out proofs, error → spent only when the recorded error says so. Rows whose proofs are already stored are skipped.",
  "tokens.forget":
    "A transfer was closed by the app because nothing is left to do about it (a delivered messenger send, a dismissed failed receive, a deferred receive the user discarded). Handed-out proofs stay handed out until the mint reports them spent; a discarded deferral's token is gone unless the user kept its text. Discarding a deferral a resume pass already handed to its receive fails with InvalidTransferTransition.",
  "restore.restore":
    "Seed scan for proofs not already in the inventory. Missing-token recovery follows this with tokens.reclaim for only the newly discovered proofs; ordinary restore keeps them as-is.",
  "tokens.reclaim":
    "Selected stored proofs were checked and re-signed at their mints. Reports reclaimed, already spent, and unresolved proof ids; pending and held proofs remain untouched. Fresh proofs are stored before old copies are marked spent.",
  "tokens.reclaimMint":
    "One mint's part of a bulk reclaim. Proof ids identify the selected inputs; a successful result is the net amount returned after mint fees. A failed attempt leaves unconfirmed inputs for retry.",
  ProofsChanged:
    "A batch of stored proofs moved to a new state inside linkshu (e.g. available → spent, (new) → handedOut); the reason names the operation that caused it, the operation link points at the melt or send holding them. Amounts and counts only — the proofs themselves never travel.",
  OperationChanged:
    "A stored operation (melt, topup, autoswap, send, receive, deferredReceive) changed status; the reason names what caused it. Follow the operation link to the proofs it holds and the operation rows around it.",
  CounterAdvanced:
    "linkshu moved a deterministic derivation counter (NUT-13) for one mint/unit/keyset — the audit trail for output derivation and collision recovery.",
  QuoteStateChanged:
    "A mint or melt quote was observed in a new state while a linkshu flow (topup, autoswap, melt) watched it; the quote link ties the sequence together. `via` says which watcher saw it — the poll, or a NUT-17 websocket subscription the mint pushed it over.",
  "topup.cashuRequestCreated":
    "The user requested Cashu without a default mint. Follow the paymentRequest link to match the QR with incoming tokens and see when the requested amount was credited.",
  "topup.paidByCashuRequest":
    "A payment payload naming the request id of the topup QR's cashu request was received, so the invoice screen closed. The paymentRequest link ties it to the receive. If the QR also offered Lightning, the unpaid quote stays pending until the mint retires it.",
  "topup.subscribe":
    "A topup's NUT-17 subscription failed or its socket closed. It will retry with backoff while HTTP polling continues. The quote link connects the retry to settlement; normal cancellation emits no failure.",
  "autoswap.estimate":
    "linkshu priced moving an amount between mints: a mint quote at the target and a melt quote for its invoice at the source, plus the source's input fee allowance. Nothing is paid; both quotes expire unused. A following autoswap.claim with the same mints performs the move.",
  "permissions.openSettings":
    "The user opened system settings after a permission was denied.",
  "settings.privacyPolicy":
    "The user tapped Privacy Policy in Settings to open linky.fit in a browser.",
  "settings.termsOfService":
    "The user tapped Terms of Service in Settings to open linky.fit in a browser.",
  "settings.childSafety":
    "The user tapped Child Safety in Settings to open linky.fit in a browser.",
  "privateContacts.fetch":
    "Linky looked up your own Nostr follows and contact lists so you can choose whom to save.",
  "privateContacts.publish":
    "Linky sent self-encrypted contact sets to its write relays. An empty set withdraws the previous contents.",
  "settings.shareTrustedMints":
    "Sharing trusted mint URLs in the encrypted document for saved contacts was turned on or off.",
  "receive.selectMint":
    "The user opened the destination picker for a payment from a new mint.",
  "mint.discoveryIcon":
    "Linky requested a visible mint’s public NUT-06 icon without opening a wallet or trusting the mint.",
  "settings.mintSwapRules":
    "The user changed whether future payments from this mint swap automatically.",
  "receive.swap":
    "An explicit or remembered swap of a single received payment finished, failed or stayed pending. Only a failed swap allows its reminder to be dismissed.",
  "settings.mintTrust":
    "The user changed which mints count toward the balance and can fund payments.",
  "receive.dismissal":
    "The user dismissed or restored a payment reminder without moving its funds.",
  "receive.review":
    "Linky claimed a token at an untrusted mint and kept its funds separate for review.",
  "settings.acceptedMints":
    "Choose additional mints to offer on new payment requests.",
  "settings.allowTestMints":
    'The user switched the synced "Allow test mints" setting. Off hides test-mint balances, mint lists and chat tokens and refuses new test-mint tokens; stored test-mint proofs stay untouched.',
  "settings.defaultMint":
    "The user chose the default mint, the mint new funds arrive at. It is stored on this device and in the synced setting, so other devices follow it; no funds move.",
  "settings.displayCurrencies":
    "The user enabled or disabled a display currency in Settings. The list is a synced setting, so other devices follow it; which enabled currency is shown stays per device.",
  LightningFeeProbed:
    "linkshu measured a mint's Lightning fee by pricing another mint's unpaid invoice as a melt quote. Nothing is paid; links carry both quote ids.",
  "npubCash.claimsUnsaved":
    "Storage refused to keep tokens Linky's npub.cash server had just handed out, each only once. They are held in memory for this session and received at once; while one is neither saved nor received, the user is asked to copy it.",
  "npubCash.paidPushed":
    "npubcash-server said over its websocket that a payment to the user's lightning address was paid. It only starts the claim sweep early; the npubCash.upstreamQuotesListed row that follows shares the quote link.",
  "npubCash.pushClosed":
    "The websocket that announces payments to the user's lightning address closed or was never accepted; the summary gives the reason and the next attempt. The 30 s claim poll finds the payments meanwhile. Closing it with the app in the background emits nothing.",
  "npubCash.pushOpened":
    "npubcash-server accepted this device on the websocket that announces payments to the user's lightning address. It announces to the device of the account that signed in last; each repeats its sign-in with the 30 s poll, which emits nothing.",
  "npubCash.upstreamQuotesListed":
    "The wallet asked upstream npub.cash which mint quotes for the user's <npub>@npub.cash address were paid; the payload counts what was listed and what was new. Each new quote is then minted by a linkshu topup.adopt operation sharing its quote link.",
  "melt.resume":
    "linkshu asked the mint about one persisted unsettled melt (a payment that stayed PENDING or whose response was lost). The result says what happened: paid (change reclaimed, reserved inputs dropped), unpaid (inputs back in balance), pending (left alone), or a failure when the mint gave no usable answer. Row and quote links tie it to the original melt.melt and its lifecycle rows.",
  "melt.resumePending":
    "One pass over every persisted unsettled melt, run when the wallet runtime comes up and when the browser comes back online; the payload lists each record's outcome.",
  "receive.resume":
    "linkshu retried one token kept because its mint could not be loaded or asked (a deferredReceive). A result with status received means it landed in the balance; status pending means the mint still cannot be used: nothing was written and the token stays kept. TokenAlreadyKnown, a TokenAlreadySpent from the state check, AmountConsumedByFee or TokenParseFailed close the deferral. A MintUnreachable, MintRejected or TokenAlreadySpent from the swap means the receive was already written: the deferral closed and the failed receive carries the token from here, retried quietly on the next pass when the failure was transient.",
  "receive.resumeDeferred":
    "One pass over every kept token whose mint could not be used, run when the wallet runtime comes up, when the browser comes back online, and on a backoff while tokens wait; the payload lists each deferral's outcome (received, closed, failed when its swap failed and a failed receive took it over, pending when the mint still cannot be used).",
  "receive.resumeDeferredRejected":
    "A receive.resumeDeferred pass ended with an error instead of a result, usually because the wallet runtime shut down mid-pass. Nothing about the kept tokens changed beyond what earlier rows show; the next pass retries them.",
  "melt.historyResolved":
    "The app updated a pending Lightning payment in the transaction history after melt.resume settled it — to paid (amount and fee) or failed. The quote link connects it to the melt rows.",
  "recurring.run":
    "One attempt at a recurring payment on this device: it opened the run's envelope (keyed by payment id and runIndex) at the order's mint, asked the mint about it and delivered it. status paid (delivered false: the envelope was already spent, e.g. by another device; a token counts as delivered once a relay accepted its message), waiting (a melt of it is in flight, or its token message is still queued), busy (another tab holds it, or a melt record does; retried after the retry delay), unfunded (the balance covered the amount but not the swap fee; handled like waiting for funds), mixed (part of it spent; needs the user) or failed with the error. The operation link joins it to the linkshu envelope.* rows.",
  "recurring.skipped":
    "A due recurring payment was skipped without paying — the user cancelled it from the in-app countdown, funds stayed insufficient or attempts kept failing until the grace window closed, or the contact can no longer be paid. The payload's reason says which; the schedule moved on to the next due time.",
  "recurring.confirmationShown":
    "A due recurring payment was about to go out while Linky was visible, so the app showed the countdown with pay-now and cancel instead of paying silently. sendAtSec is when it pays on its own.",
  "recurring.waitingForRates":
    "A recurring payment fixed in a fiat currency is due but no exchange rate is available to turn it into sats; the scheduler retries on the next pass. Reported once per due time.",
  "recurring.updated":
    "The user edited a recurring payment: amount, interval, recipient, or next payment date. The payload carries the new values and the previous ones.",
  "recurring.waitingForFunds":
    "A recurring payment is due but the balance at its mint is below its amount and the mint holds no envelope for the run; the scheduler keeps retrying until the grace window closes. Reported once per due time.",
  "recurring.envelopesRecovered":
    "A scheduler pass walked the envelopes of one recurring payment, from its current run up to the first key the mint never signed (a stale write can move the count below an envelope already funded), once per session and again after a wallet restore; deleted payments included. The payload lists each key's status; settled false means the walk is repeated after the retry delay (mint unreachable, a melt in flight, a token not delivered yet).",
  "recurring.deletedTokenDelivered":
    "The Cashu token set aside for a deleted recurring payment was delivered to its contact: it may already have been in their chat, so it is theirs and never returns to the balance. The user is told once.",
  "recurring.deletedTokenKept":
    "A deleted Cashu recurring payment still holds a token that is not delivered here: this device knows no npub for its contact (the token goes out once the contact turns up), or part of the token was spent elsewhere (the rest is neither sent nor released). The token stays set aside, since it may already have been delivered; the user is told once per session.",
  "recurring.envelopeReleased":
    "The envelope of a deleted Lightning recurring payment was swapped back into the balance (or the attempt failed, see error). A Cashu recurring payment's envelope is never released: its token is delivered to the contact instead.",
  "send.rowForgotten":
    "The app dropped a pending send row because its token verifiably reached the recipient (chat message published, or payment request POSTed). Follow the row link back to the send.send operation that produced it.",
  "perf.boot":
    "Installation source and cold boot timings from the start of boot() until the signed-in database opened (or stopped for onboarding). Breaks down logout wipe, file cleanup, storage check, pending identity switch, session load, key derivation, registry creation, pending Evolu wipe and Evolu open in ms.",
  "perf.appState":
    "The app moved between foreground (active) and inactive or background states, with the route on screen and ms since the previous state change.",
  "perf.networkReady":
    "Foreground network readiness flipped (device online and app active). Each transition to ready=true starts or resumes relay, profile, inbox, and wallet catch-up work.",
  "perf.tabSwitch":
    "The user switched bottom tabs. commitMs is time to the first animation frame after navigation and paintMs is time to the second frame after layout and paint settled.",
  "perf.jsStall":
    "The JS thread missed frames for at least 100 ms while the app was active in the foreground. Compare its timestamp with adjacent evolu.sync, nostr.wire, cashu, and app.log rows to see what blocked the thread.",
  "perf.kvSlow":
    "A 500 ms window of uncached synchronous native SQLite KV operations exceeded 40 ms total or 25 calls. Lists read and write counts and timings, never keys or values.",
};

const describeTag = (row: CollectedInspectorRow): string => {
  const known = TAG_DESCRIPTIONS[row.tag];
  if (known) return known;
  return `An inspector event tagged "${row.tag}" on the "${row.channel}" channel. Rows sharing any of its link ids are related.`;
};

const MAX_KIND_SCAN_DEPTH = 4;

// Payload shapes are linkstr's, not ours; a shallow key scan finds kind
// numbers wherever they sit (event.kind, wrap.kind, filter.kinds, …).
const scanForKinds = (
  value: unknown,
  depth: number,
  out: Set<number>,
): void => {
  if (depth > MAX_KIND_SCAN_DEPTH) return;
  if (Array.isArray(value)) {
    for (const entry of value) scanForKinds(entry, depth + 1, out);
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key === "kind" && typeof entry === "number") {
      out.add(entry);
    } else if (key === "kinds" && Array.isArray(entry)) {
      for (const kind of entry) {
        if (typeof kind === "number") out.add(kind);
      }
    } else {
      scanForKinds(entry, depth + 1, out);
    }
  }
};

const collectNostrKinds = (payload: unknown): number[] => {
  const kinds = new Set<number>();
  scanForKinds(payload, 0, kinds);
  return [...kinds].sort((left, right) => left - right);
};

export const describeInspectorRow = (row: CollectedInspectorRow): string => {
  const kindLines = (
    row.channel.startsWith("nostr.") ? collectNostrKinds(row.payload) : []
  )
    .map((kind) => {
      const explanation = NOSTR_KIND_EXPLANATIONS[kind];
      return explanation ? `${nostrKindLabel(kind)}: ${explanation}` : null;
    })
    .filter((line): line is string => line !== null);
  const kindsBlock = kindLines.length > 0 ? `\n\n${kindLines.join("\n")}` : "";
  return `${describeTag(row)}${kindsBlock}`;
};
