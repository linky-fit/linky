# Schedule

Due times are `anchor + n * interval` (`recurringDueAt`), never `lastRun + interval`. `hour` adds exact seconds; `day`/`week`/`month` shift the wall clock in `resolveTimeZone(timeZone)`: month-ends clamp without drifting, DST keeps wall-clock time (gaps resolve after the gap, ambiguous times to the post-transition offset). `isValidRecurringInterval` enforces `MIN_RECURRING_INTERVAL_SEC` (1h) and `1..MAX_RECURRING_INTERVAL_COUNT` (999).

`decideRecurringRun(state, nowSec)` returns `paused`, `wait`, or `due` (`dueAtSec`, `missedCount`). Overdue orders pay once and skip missed periods; `runPaidPatch`/`runSkippedPatch` move `nextDueAtSec` past `max(nowSec, dueAtSec)` (see [Runs](./runs.md#transitions)).
