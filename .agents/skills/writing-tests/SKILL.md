---
name: writing-tests
description: Picks the test layer and shape for a change. Use whenever you add or change behavior that needs a test, or add, move or delete a test.
---

# Writing tests

Test each behavior at the lowest layer that goes red when it breaks. Each layer up costs roughly a thousand times more run time and flakes more, so the e2e suite holds only what no lower layer can catch.

## Layers

| Layer                | Lives in                                                                   | Catches                                                                                                                                           |
| -------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package unit         | `packages/*/src/**/*.test.ts`                                              | Everything a package owns: domain rules, state transitions, wire shapes, sync and shard logic. Use the package's fakes from `src/testing/`.       |
| App unit / component | `apps/linky/src/**/*.test.ts(x)` (`test/render.tsx`)                       | Hooks and screens that decide what is paid, stored or sent: amounts, recipients, confirmations, scheduling. Time-based behavior uses fake timers. |
| Mint integration     | `packages/linkshu/tests/integration`                                       | Cashu operations against a real mint: fees, collisions, restarts, envelopes.                                                                      |
| E2E                  | `apps/linky/e2e`, `apps/linky-site/tests` (Playwright on the Docker stack) | The wiring between real pieces, listed below.                                                                                                     |

Web-app `.test.tsx` files run in jsdom and `.test.ts` files in node; a `.test.ts` that reads `window`, `document`, storage or other browser globals starts with `// @vitest-environment jsdom`.

An e2e test earns its place only by covering wiring that lives between real pieces:

- two or more devices converging through the Evolu relay
- messages and payments crossing a real Nostr relay or mint from the UI
- boot, storage and recovery in a real browser (OPFS, SQLite WASM, service worker, Web Locks)
- what the served production build sends (headers, CSP)

## What earns a test

The suite was purged three times because it kept growing back. A change needs a test only when a break would cost a user something they can't easily undo or notice, and no existing test would go red:

- money: amounts, fees, recipients, due dates, proof state, leases, double-spend, NUT-18 matching
- data: sync and shard convergence, migrations, wire and storage compatibility, recovery, unsent messages
- secrets and privacy, signatures, auth, SSRF, CSP
- parsers of external input: one case per accepted format and one per kind of rejection
- structural repo guards: ESLint rules, routes, catalog coverage

Everything else ships without a new test. Do not test:

- what TypeScript guarantees, or a restatement of the implementation: pass-through hooks, a mock called with the arguments it was given
- copy, labels, aria, layout, enabled or disabled states, toasts, error wording, which screen shows what
- debounce, polling and backoff timing, cleanup on unmount, inspector or telemetry payloads (except that secrets stay out of them)
- a second input that takes the same branch, or behavior another layer already asserts
- a cosmetic or low-impact bug you just fixed

A fixed bug from the first list gets one case. Extend an existing test or `it.each` table before you add a new one, and delete the tests your change makes redundant.

## Steps

1. If the change earns a test, write it first, at the layer from the table.
2. Add e2e coverage only when the change touches the wiring listed above. Prefer a new `test.step` in an existing spec's flow over a new test, because every new test pays a cold boot of each account it uses. Cover the happy path once.
3. Before you delete or move a test whose behavior is in the first list, open the test that still covers it and confirm it asserts the same behavior. If none does, keep the smallest version. Any other test can go without a replacement.

Done when each risk the change adds from the first list has one direct guard, and any e2e addition traces back to an item in the wiring list.

## E2E shape

- **Observable waits.** Wait on state the app exposes, using `expect`, `expect.poll` or `toPass`. Lint rejects `waitForTimeout`; the one exception is asserting that nothing happens, which keeps an `eslint-disable-next-line` with its reason.
- **No real-time waits.** Make due dates and deadlines arrive through data, using the `EXPO_PUBLIC_E2E` hooks in `apps/linky/src/e2e/`. Keep the browser clock real, because relays reject future Nostr events and Evolu bounds clock drift.
- **Fewest accounts.** Boot only the accounts the flow needs, each with a fresh `createSeedIdentity()`. That keeps tests independent, so the suite runs `fullyParallel`.
- **One variant per code path.** Parametrize over cases that take different branches; a matrix of combinations belongs in a unit test.
