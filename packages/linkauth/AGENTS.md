# @linky-fit/linkauth

`README.md` and `docs/` ship to npm consumers: API, usage, guarantees only.

- Keep `docs/README.md` in sync with exported entrypoints (`src/{,client/,server/,signer/}index.ts`) and `src/core.ts`.
- Plain Promises + `nostr-tools` only: no Effect, no `node:*`, no `linkstr`/`linkshu`; runs in browsers and edge runtimes.
- Wire format (template, kinds, link, domain doc, wrap) is shared with external signers: never break it; add a new kind instead.
- `verifyLinkauth` is the single verifier; relative imports use `.js` specifiers; nothing in `src/index.ts`, `src/core.ts`, or `src/server/index.ts` uses DOM-only APIs.
- Signers trust site metadata only from `fetchDomainDocument`; verify signatures only through `hasValidSignature`; keep `nostrconnect://` pairing secrets out of logs.
