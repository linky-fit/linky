# Plain events

Public, signature-verified signed events. Every publish fails with `NoRelayAcceptedEvent` if no write relay accepts; every fetch fails with `AllRelaysUnreachable` if no relay answers (or `NoReadRelaysConfigured`).

## Profiles and status

`Profiles`: `publishProfile(ProfileMetadata)` (kind 0, preserves unmodeled fields via `extraFields`), `republishOwnProfile()`, `publishStatus(StatusDraft)` (kind 30315 `d=general`, optional NIP-40 `expiration`), `fetchProfile(pubkey, { requireStatusAnswer? })`, `fetchProfiles(pubkeys)`, `discoverActiveProfiles(opts?)`, `searchProfiles(query, opts?)` (NIP-50 search ranked via `createProfileSearchCollector`, `prefixSearchQuery`, `profileMatchesSearchQuery`).

### Watching

`ProfileWatch.watch(pubkeys, { resubscribeDelay?, knownUpdatedAt? })` is a scoped stream of `ProfileUpdated | StatusUpdated` (newest-wins per `(pubkey, kind)`). Drops (`ProfileDropReason`: `malformed-event`, `invalid-signature`, `unwatched-author`, `unsupported-kind`, `malformed-profile`, `other-d-tag`, `expired`, `stale`) emit to inspector as `ProfileEventDropped`.

## Relay lists

`RelayLists`: `publishRelayLists(RelayListsDraft)` publishes kind 10002 (`["r", url, marker?]`) and kind 10050 (`["relay", url]`) together; `fetchOwnRelayLists()` returns newest per kind with tolerant entry decoding.

## Mute list

`MuteList`: `publishMuteList(pubkeys, { changes?, replaces? })` publishes kind 10000 (`p` tags + NIP-44 self-encrypted `MuteListChange` array); `fetchOwnMuteList()` fails with `SomeRelaysUnanswered` if no list was found while any relay failed to answer; `watchOwnMuteList()` streams newer lists across read+write relays.

## App data (NIP-78)

`AppData`: `publish(AppDataDraft)` publishes kind 30078 (`["d", identifier]` + extra tags, serialized per identifier so replacement timestamps advance); `fetch(AppDataQuery)` returns newest event per `(author, d)`; `watch(AppDataQuery)` streams newer matching events.
