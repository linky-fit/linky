# Linky

Mobile-first PWA for contacts, Nostr messaging and Lightning/Cashu payments, local-first on Evolu. Bun workspace: `bun` only, never npm/yarn/pnpm.

Before you commit or declare a task done, run `bun run check-changed` and fix what remains until it passes. It checks changed workspaces and their dependents. Changes to workspace manifests, Dockerfiles or shared files outside `apps/` and `packages/` check every workspace. Repository docs and agent instructions are skipped. CI checks every workspace. Don't run it after every edit.

## Where a rule goes

Enforce a new rule in code first: a type, a test, or an ESLint rule (shared pieces in `packages/config/eslint`). A constraint on one file is a comment beside that code. Only what neither can carry goes into the narrowest `AGENTS.md` that covers it, stated as the constraint, not its history.

## Glossary

Read `GLOSSARY.md` before discussing domain concepts. When the user uses a term listed under _Avoid_, or a term in a sense that conflicts with its definition, point it out and propose the glossary term; record newly settled terms there.

## Invariants

- Owner ids, table names and shard indexes belong in `@linky-fit/linksync`, Nostr wire shapes in `@linky-fit/linkstr`, cashu state transitions in `@linky-fit/linkshu`
- UI elements, icons and design tokens belong in `@linky-fit/ui`; a missing element is added there, with an entry in `apps/ui-book`
- Funds move between mints only on an explicit user action; changing the default mint moves nothing, and one payment uses one mint; for a payment request no held mint can pay, the funds first move over Lightning into one of its mints
- A payment matches a payment request only by the request's NUT-18 id, never by amount; a request the user made counts as paid only once the receives naming its id brought in its amount
- Quote ids and proofs go straight from the wallet to the mint, never through Linky infrastructure
- The recovery seed stays out of every HTTP request; secrets stay out of every log
- Inspector rows hold decrypted plaintext and stay on the device in production
- Local Evolu data is cleared only by the user; quota errors are recovered by adding relay capacity, and degraded storage asks the user instead of falling back silently
- Env vars set only fresh-origin defaults; relay and Evolu server lists are user settings
- Nightly (`main`) shares accounts and services with the last release, so whatever it writes to Evolu, Nostr or a mint stays readable by that release
- Linky and Fazole release separately and share accounts, so whatever either writes to Evolu, Nostr or a mint stays readable by the other's last release

## Conventions

- Emit an inspector event for every meaningful operation: user actions, relay/mint/sync/push traffic, notable state transitions
- Ids are the branded types from `@linky-fit/domain`, re-exported by `@linky-fit/linksync` (`ContactId`, `TransactionId`, `RecurringPaymentId`, ...), never plain strings, in packages as in the app; use a library's exported types instead of redefining them
- Validate stored and wire JSON with effect `Schema` (shared pieces in `utils/schema.ts`); take `nowSeconds()` and `sleep()` from `utils/time.ts`
- Evolu inserts omit empty optional fields instead of writing `null`
- New browser storage names use the `linky.` prefix; existing names are frozen, because renaming one needs a page and service-worker migration
- English everywhere except localized UI copy, fixed wire text and test fixtures whose Czech input is the point of the test
- Comments explain unidiomatic code, in one line where possible. A comment that restates the code or justifies an overcomplicated design means the code should be simplified
- Test each behavior at the lowest layer that catches it; Playwright covers only the wiring between real pieces. The `writing-tests` skill picks the layer

## Package docs

`packages/*/docs/` are consumer guides for linkauth, linkshu, linkstr (with linkstr-react), linksync, onchain-transfer, proxy-payment and recurring-payment. Read the guide before using or changing a package. A change to an exported surface or documented behavior rewrites the affected guide in the same commit, so it describes only current behavior. Guides cover what to call, in which order, what it guarantees and how to recover from its errors; exported types and their doc comments are the reference, so guides leave field lists, `src/` paths and change history to the code and git.

## Versions

Linky and Fazole each have their own CalVer `YY.M.MICRO` version (the counter resets monthly) and changelog (`apps/linky/CHANGELOG.md`, `apps/fazole-app/CHANGELOG.md`); `docs/releases.md` covers both releases. Leave `version` fields alone; `@linky-fit/linkshu`, `@linky-fit/linkstr` and `@linky-fit/linkauth` releases follow `docs/npm-releases.md`.

## Debugging the dev app

The web dev server (`bun run dev`, port 5290) records the app's inspector events: `GET /__inspector/events?cursor=0[&channel=nostr.wire]`, SSE `/__inspector/stream`, `POST /__inspector/clear`, or tail `apps/linky/.inspector/rows-<port>.ndjson`; the app shows them under Settings, Advanced, Inspector. Phones keep their rows on the device. Record Evolu diagnostics on the same screen logs boot, query, sync, migration and send timings from the next start, and its download adds a redacted dump of the Evolu database. The dev server listens on localhost only, as the collector answers only loopback hosts: the iOS simulator opens it as is, an Android emulator or phone after `adb reverse tcp:5290 tcp:5290`.
