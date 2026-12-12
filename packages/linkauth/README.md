# @linky-fit/linkauth

Log in with a Nostr key: signer-approved, origin-bound login assertions for servers, browsers and edge runtimes. Plain Promises, no Node built-ins. `bun add @linky-fit/linkauth`.

| Entry                        | Exports                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------- |
| `@linky-fit/linkauth`        | `createNonce`, `isNonce`, `normalizeAudience`, `authTemplate`, `fetchDomainDocument`, kinds/types |
| `@linky-fit/linkauth/server` | `domainDocument`, `publicKeyOf`, `verifyLinkauth`, `receiveLinkauth`                              |
| `@linky-fit/linkauth/client` | `linkauthLinks`, `readCallback`, `clearCallback`, `connectNip46`, `LinkauthError`                 |
| `@linky-fit/linkauth/signer` | `isLinkauthLink`, `parseLinkauthLink`, `resolveLinkauthLink`, `wrapAssertion`, `buildCallbackUrl` |

1. Serve `/.well-known/linkauth.json` (`domainDocument`) with your name, receiving key, relays and callbacks.
2. Issue a single-use nonce (`createNonce`) server-side, tied to the visitor's session.
3. Render `openUrl` and `qrUrl` (`linkauthLinks`); verify on your server (`verifyLinkauth` / `receiveLinkauth`), consume the nonce once, and start your own session.

Assertions are one-time proofs, never sessions or bearer tokens. See [`docs/`](./docs/README.md).
