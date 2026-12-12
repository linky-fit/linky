import * as R from ".";
import * as T from "./testing";

const TZ = "Europe/Prague";
const u = (y: number, m: number, d: number, h = 0, min = 0) =>
  Date.UTC(y, m - 1, d, h, min) / 1000;
const prog = (runCount: number, nextDueAtSec: number) =>
  R.recurringProgressColumn({ runCount, nextDueAtSec });
const eq = (a: unknown, b: unknown) => expect(a).toEqual(b);
const has = (a: unknown, b: Record<string, unknown>) =>
  expect(a).toMatchObject(b);
type Ord = R.RecurringPaymentOrder;
type Rates = R.FiatRatesPerBtc | null;
const ord = (s?: Partial<R.RecurringScheduleState>, o?: Partial<Ord>) => {
  const b = T.recurringOrderFixture();
  return { ...b, ...o, schedule: { ...b.schedule, ...s } };
};
const plan = (
  order: Ord,
  nowSec: number,
  bal = 1e3,
  mint = T.MINT,
  fiatRates: Rates = null,
  env: [string, number][] = [],
) =>
  R.planRecurringPaymentTick({
    orders: [order],
    nowSec,
    balanceSatByMint: new Map([[mint, bal]]),
    fiatRates,
    fundedEnvelopeSat: new Map(env),
    retryNotBeforeSec: new Map(),
  });

// 2026 DST in Prague: starts 03-29 01:00Z (CET -> CEST), ends 10-25 01:00Z.
it("schedule due times (DST, month-end), next occurrence, catch-up", () => {
  const j = u(2026, 1, 31, 8);
  const h0 = u(2026, 3, 28, 23, 15);
  const mo: R.RecurringInterval = { unit: "month", count: 1 };
  const d = (a: number, unit: R.RecurringIntervalUnit, n: number, count = 1) =>
    R.recurringDueAt(a, { unit, count }, n, TZ);
  eq([d(h0, "hour", 0, 6), d(h0, "hour", 1, 6)], [h0, h0 + 6 * 3600]);
  eq(d(u(2026, 10, 20, 16, 30), "week", 1), u(2026, 10, 27, 17, 30));
  eq(d(u(2026, 3, 28, 8), "day", 1), u(2026, 3, 29, 7));
  eq(d(j, "month", 1), u(2026, 2, 28, 8));
  eq(d(j, "month", 2), u(2026, 3, 31, 7));
  eq(d(j, "month", 3), u(2026, 4, 30, 7));
  eq(d(j, "month", 12), u(2027, 1, 31, 8));
  eq(d(u(2026, 3, 28, 1, 30), "day", 1), u(2026, 3, 29, 1, 30));
  eq(d(u(2026, 10, 24, 0, 30), "day", 1), u(2026, 10, 25, 1, 30));
  const nx = R.nextRecurringOccurrenceAfter(j, mo, u(2026, 2, 28, 8), TZ);
  eq(nx, { occurrence: 2, dueAtSec: u(2026, 3, 31, 7) });
  const after = u(2036, 6, 1);
  const f = R.nextRecurringOccurrenceAfter(j, mo, after, TZ);
  eq(f.dueAtSec, u(2036, 6, 30, 7));
  expect(d(j, "month", f.occurrence - 1)).toBeLessThanOrEqual(after);
  const a = u(2026, 1, 1, 8);
  const day = { unit: "day" as const, count: 1 };
  const st = {
    anchorAtSec: a,
    interval: day,
    timeZone: TZ,
    nextDueAtSec: a,
    runCount: 0,
    pausedAtSec: null,
  };
  eq(R.decideRecurringRun(st, a), { kind: "due", dueAtSec: a, missedCount: 0 });
  const miss = R.decideRecurringRun(st, u(2026, 1, 4, 11));
  eq(miss, { kind: "due", dueAtSec: a, missedCount: 3 });
  const ps = { ...st, pausedAtSec: a };
  eq(R.decideRecurringRun(ps, u(2026, 2, 1)), { kind: "paused" });
});

it("plans ticks across due, funds, rates, envelopes, failures", () => {
  const { DUE: D, HOUR: H, MINT: M } = T;
  const o = ord();
  const fiat = ord(undefined, { amount: { amount: 15_000, unit: "czk" } });
  const rates: R.FiatRatesPerBtc = {
    brlPerBtc: 6e5,
    chfPerBtc: 9e4,
    czkPerBtc: 2e6,
    eurPerBtc: 1e5,
    usdPerBtc: 11e4,
  };
  const env: [string, number][] = [[R.recurringEnvelopeKey(fiat.id, 0), 7_400]];
  const fail = ord(undefined, {
    lastRunStatus: "failed",
    lastRunAtSec: D + 60,
  });
  eq(plan(o, D - 1)[0], undefined);
  const r0 = plan(o, D)[0];
  has(r0, { kind: "run", runIndex: 0, amountSat: 100 });
  has(r0, { dueAtSec: D, missedCount: 0 });
  has(plan(o, D + H, 50)[0], { kind: "waitFunds", dueAtSec: D });
  has(plan(o, D + 6 * H - 1, 50)[0], { kind: "waitFunds", dueAtSec: D });
  const sk = plan(o, D + 6 * H, 50)[0];
  has(sk, { kind: "skip", reason: "insufficientFunds", dueAtSec: D });
  has(plan(o, D, 1e3, "https://other.example")[0], { kind: "waitFunds" });
  has(plan(fiat, D + H)[0], { kind: "waitRates", dueAtSec: D });
  has(plan(fiat, D + H, 1e4, M, rates)[0], { kind: "run", amountSat: 7_500 });
  const er = plan(fiat, D + H, 0, M, null, env)[0];
  has(er, { kind: "run", runIndex: 0, amountSat: 7_400 });
  has(plan(fail, D + 6 * H)[0], { kind: "skip", reason: "failed" });
});

it("transitions and atomic progress under column-wise LWW sync", () => {
  const { DUE: D, HOUR: H } = T;
  const run = { order: ord({ runCount: 2 }), runIndex: 2, dueAtSec: D };
  const p2 = R.runPaidPatch(run, D + 7 * H);
  eq([p2.lastRunAtSec, p2.lastRunStatus], [D + 7 * H, "paid"]);
  eq(p2.progress, prog(3, D + 12 * H));
  const o1 = ord({ nextDueAtSec: D + 6 * H, runCount: 1 });
  eq(
    R.runPaidPatch(R.runNowAction(o1, 100), D + H).progress,
    prog(2, D + 12 * H),
  );
  const dup = { ...run, order: ord({ runCount: 3 }) };
  eq(R.runPaidPatch(dup, D + H).progress, prog(3, D + 6 * H));
  const sk = R.runSkippedPatch(run, D + 6 * H);
  eq([sk.lastRunAtSec, sk.lastRunStatus], [D + 6 * H, "skipped"]);
  eq(sk.progress, prog(2, D + 12 * H));
  const paused = ord({ runCount: 2, pausedAtSec: D - 1 });
  eq(R.resumePatch(paused, D - H), { pausedAtSec: null, progress: prog(2, D) });
  const r2 = R.resumePatch(paused, D + H);
  eq(r2, { pausedAtSec: null, progress: prog(2, D + 6 * H) });
  type Cols = R.RecurringPaymentColumns;
  const merge = (b: Cols, ps: R.RecurringPaymentPatch[]) =>
    ps
      .flatMap((x) => Object.entries(x))
      .reduce<
        Cols[]
      >((rs, [k, v]) => rs.flatMap((r) => [r, { ...r, [k]: v }]), [b]);
  const read = (r: Cols) => {
    const o = R.readRecurringPaymentOrder(r);
    if (!o) throw new Error("unreadable");
    return o;
  };
  const pOf = (r: Cols) =>
    `${read(r).schedule.runCount}:${read(r).schedule.nextDueAtSec}`;
  const base = T.recurringColumnsFixture();
  const stale = ord();
  const paid = R.runPaidPatch({ order: stale, runIndex: 0, dueAtSec: D }, D);
  for (const row of merge(base, [paid]))
    for (const a of plan(read(row), D + 120).filter((x) => x.kind === "run"))
      eq([a.runIndex, a.dueAtSec], [0, D]);
  const ws = [
    paid,
    R.runSkippedPatch({ order: stale, dueAtSec: D }, D + 6 * H),
    R.editPatch(stale, D + 3 * H),
    R.resumePatch(stale, D + 7 * H),
  ];
  const valid = [base, ...ws.map((x) => ({ ...base, ...x }))].map(pOf);
  for (const [i, a] of ws.entries())
    for (const b of ws.slice(i + 1))
      for (const row of merge(base, [a, b])) expect(valid).toContain(pOf(row));
});
