---
name: journey-testing
description: Journey tests, where agents click through Linky and Fazole in real browsers and phone simulators on a local stack. Use when asked to run user journeys or to rehearse a release.
---

A journey test is a tester using the apps as a user would, in a real browser or a phone simulator, against a local copy of every backend. A maintainer runs it by hand before a release. CI never runs it, so leave it out of workflows.

You orchestrate. Each tester is a delegate that drives browsers or a phone and reports findings.

## Steps

1. Run `bun run journey up`. It builds this checkout's apps and the last Linky and Fazole releases as production builds, starts every backend and prints the URLs. It needs `docker`, `jq` and `playwright-cli` on the PATH. `bun run journey` lists the other commands.
2. Pick the lanes from the table below that the change under test reaches. Before a release, run all of them.
3. Before a `native` tester starts, install this checkout's Release build on its simulator or emulator: `bun run journey native ios <simulator UDID>` or `bun run journey native android <emulator serial>`. The first build takes about ten minutes. It installs afresh, because the app takes the stack's endpoints only as the defaults of a new install. Android also needs `ANDROID_HOME` set.
4. Start one tester per lane. Give each its lane, its scenarios and [TESTER.md](TESTER.md), which holds the rules, the stack's limits and the finding format. Run about six testers at a time. Memory is the limit, and a swapping host produces timeouts that testers report as app bugs.
5. Merge the testers' findings into `.journey/evidence/FINDINGS.md` as they report. Send back any finding without its "On last release" line: that line decides whether the change under test caused it.
6. Before a release, run the payment benchmark on this checkout and on the last release, as [Benchmark](#benchmark) describes.
7. Write the HTML report to `.journey/evidence/report.html` and present it with a short text summary, as [Report](#report) describes. Then run `bun run journey down`, which also deletes the browser profiles and wallets. The evidence stays in `.journey/`, which git ignores.

## Lanes

| Lane      | Covers                                                                                                                                                                                                                                                    |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core      | One account with data in every feature and a counterpart: profile, contacts, chat, payments in chat, listings, settings, then a seed restore on a new device                                                                                              |
| wallet    | Topups, tokens in and out, Lightning invoices, payment requests both ways, a recurring payment, both mints, moving funds, a payment interrupted by a kill                                                                                                 |
| sessions  | No recovery seed, logout, restore, clearing local data, offline use, two tabs of one account                                                                                                                                                              |
| devices   | One account on two devices, both writing and both spending                                                                                                                                                                                                |
| fazole    | A shop on several terminals, every checkout method, a withdrawal, a cash request and a paid support request, a bank QR payment, the same account in Linky                                                                                                                                  |
| browsers  | The core journeys in WebKit and Firefox                                                                                                                                                                                                                   |
| long tail | On-chain transfers with the operator console                                                                                                                                                                                                              |
| fresh     | A new user's first hour, in Linky and in Fazole                                                                                                                                                                                                           |
| heavy     | A returning account with real history, seeded by `bun run journey seed`: cold boot, Contacts, a 400-message chat, Wallet history, tab switches in dark mode, a Cashu counter collision with a second device, each read against the inspector's stall rows |
| native    | The heavy lane in this checkout's iOS or Android Release build, the only lane that runs Hermes                                                                                                                                                            |
| speed     | Time from tap to "Sent" for a Cashu send and for Lightning invoices below and above the confirmation limit, under added mint latency; a payment the mint leaves pending                                                                                   |

A lane that touches wallets needs the outside world: `bun run journey wallet`, `ln`, `bank` and `bitcoin` play the other party.

## Benchmark

`bun run journey bench` (or `bun run journey bench payments`) measures the time from tap to "Sent" and counts the inspector's stall rows (`evolu.sync WriteSlow` for a write of 250 ms or more, `ReadSlow` for a read of 100 ms or more, `perf.jsStall` for 100 ms or more of missed frames) for a Cashu send and for Lightning invoices below and above the confirmation limit, across `fresh` wallets of 5, 128 and 512 proofs and a `heavy` multi-shard Evolu account (~80 subscribed shards, thousands of spent proofs, messages and transactions) at 128 proofs, with 0, 50 and 150 ms added to every mint request. It takes about ten minutes and prints a table of medians beside the stall counts and the longest slow write. `bun run journey bench release` measures the last release the same way when it is an Expo build. For a Vite release (linky-v26.12.1 and older) it exits with the commands that run that release's own payments benchmark against the stack; run those instead, and compare their table with this checkout's.

`bun run journey bench startup` (or, for an Expo release, `bun run journey bench startup release`) measures cold-boot UI readiness, `AccountHydrated` latency, blocking owner counts, Evolu WebSocket frames before hydration and the same stall counts on a heavy ~120-shard returning account (both `heavy` and `heavy-legacy` with 109 legacy lane pointers) through a local WebSocket latency proxy (`BENCH_RELAY_LATENCY_MS`, default 60 ms one-way / 120 ms RTT; `BENCH_PROFILES`, `BENCH_RUNS`, `BENCH_HEAVY_SCALE`, `BENCH_CPU_THROTTLE`, `BENCH_MAX_HYDRATE_MS`).

Run both once the testers are done and the main mint is in `auto`, because testers load the same mints. Report both tables. A cell varies by 30 to 50 % between runs of one build, so name a latency difference only when it is larger than that and a second run repeats it; report any stall rows on `heavy` that were absent on the other build, or any increase in their count or longest duration. Releases up to linky-v26.12.1 record `WriteSlow` only.

`BENCH_RUNS`, `BENCH_FLOWS`, `BENCH_ACCOUNTS`, `BENCH_PROOFS`, `BENCH_HEAVY_PROOFS`, `BENCH_HEAVY_SCALE`, `BENCH_LATENCY` and `BENCH_CPU_THROTTLE` narrow or widen a run; `apps/linky/bench/payments.bench.ts` has their values.

## Report

Write a self-contained HTML report to `.journey/evidence/report.html`. When `html_preview` and `html_render` are available, check it with `html_preview` and show it inline with `html_render`; otherwise link the saved file. Follow it with a short text summary of what passed, what regressed, and which scenarios nobody ran.

Include four sections:

- **Lanes.** Each lane as passed, partial, or failed, with its passed, failed, and skipped scenario counts.
- **Benchmark.** This checkout beside the last release across `fresh` and `heavy` accounts, proof counts and added mint latencies, as an interactive chart and a table including `WriteSlow` counts and max write durations. Mark deltas larger than the 30 to 50 % run-to-run noise. Skip this section when no benchmark ran.
- **Findings.** Every finding from `FINDINGS.md`, grouped by severity and split by `On last release`, with `different` before `same` and `not tried`.
- **Not run.** Scenarios nobody ran and why.

Style the page with `html_render`'s theme CSS variables so it matches light and dark themes.
