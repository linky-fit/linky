# @linky-fit/linkstr

`README.md` and `docs/` ship to npm consumers: API, usage, guarantees. App policy, monorepo paths, issue numbers and change history stay out of them.

## Docs in sync

A change to the public surface (`src/index.ts`, `src/testing/index.ts` and their `../linkstr-react/src/` counterparts) or to behavior a guide describes updates the matching `docs/*.md` in the same commit. In sync means every snippet typechecks, every table row names a real field, event tag, error tag or drop reason, and `docs/README.md`'s kind index and `docs/concepts.md`'s error table match `src/`. A new vertical gets a guide, or a section in `docs/payment-kinds.md` / `docs/plain-events.md`, linked from `docs/README.md`.

## Adding a vertical

Copy the closest template: `reactions/` (peer copy plus own echo), `paymentNotices/` (single copy with an inbox fact), `muteList/` (plain event). Send through the shared skeletons (`internal/wrapSend.ts`, `deliverPlainEvent` / `fetchPlainEvents`); they handle delivery, receipts and inspector emission.

- Add the kind to `routeRumor` (`src/inbox/decodeWrapEvent.ts`) and a `WrapInbox.test.ts` case routing a real wrap: an unrouted kind is silently dropped as `unsupported-kind`.
- Register the service in `linkstrServices` (`src/composition.ts`); a durable send also extends `OutboxOperation`.
- Receipts name the delivered rumor `rumorId`; codecs build rumors with `rumorWithHash`.
- A Linky-invented rumor kind takes the next free number above 24136, a Linky-invented addressable kind the next free number above 34133 (a rumor may use the ephemeral range because only its wrap is stored; a plain event may not); each carries a `["linky", <value>]` tag.
- Linky's relays (nostr.linky.fit, nostr.eu.freedomrelay.dev) normally prune replaceable and addressable events after 24 h. They retain events by authors with an `@linky.fit` Lightning address and events on the keep list (kinds 0, 10000, 10002, 10019 and 10050, 30315 `d=general`, 34133 `d=listings*`, 30078 `d=linky.*`). App data takes a `linky.` `d` tag. Before shipping a reader for another replaceable kind or `d` tag, ask Dave to add it to the keep list.
- Each relay reserves a separate 25 MiB budget for Cashu recommendations (38000 with `k=38172` and a nonempty `d`) and mint announcements (38172) beyond 24 h. Older discovery events can be evicted when the budget fills.
- linkstr-react gets one command per direct operation in `makeLinkstrCommands`; outbox operations go through `enqueueOutbox` instead.

## Inspector events

No key material in any field: nsec, seed words, `NostrSecretKey`, an attachment's AES-GCM `key` / `nonce`, cashu token text. Decrypted message content is fine. The shared skeletons redact through `redactInspectorSecrets`; a hand-built emission passes its drafts, receipts, ids and errors through it, never the identity service or a config object, and adds a case to `src/inspector/inspectorEmission.test.ts`.
