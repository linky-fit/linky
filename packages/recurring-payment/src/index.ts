import { RecurringPaymentId, type ContactId } from "@linky-fit/domain";
import { Option, Schema as S } from "effect";

const has = <T extends string>(xs: readonly T[], v: unknown): v is T =>
  xs.some((x) => x === v);
const decOpt = S.decodeUnknownOption;
const UNITS = ["hour", "day", "week", "month"] as const;
const FIATS = ["czk", "eur", "chf", "usd", "brl"] as const;
const PARTS = ["year", "month", "day", "hour", "minute", "second"] as const;
const UNIT_SEC = { hour: 3600, day: 86_400, week: 604_800, month: 2_592_000 };
export { UNITS as RECURRING_INTERVAL_UNITS, FIATS as FIAT_RECURRING_UNITS };
export const RECURRING_RUN_STATUSES = ["paid", "failed", "skipped"] as const;
export const RECURRING_RAILS = ["cashu", "lightning"] as const;
export const MIN_RECURRING_INTERVAL_SEC = 3600;
export const MAX_RECURRING_INTERVAL_COUNT = 999;
export const MAX_SYNCED_REMINDERS = 32;
export const RECURRING_REMINDER_GRACE_SEC = 60;
export const RECURRING_RUN_RETRY_DELAY_SEC = 600;
export type RecurringIntervalUnit = (typeof UNITS)[number];
export type RecurringInterval = { unit: RecurringIntervalUnit; count: number };
export type RecurringOccurrence = { occurrence: number; dueAtSec: number };
type SchedBase = {
  anchorAtSec: number;
  timeZone: string | null;
  pausedAtSec: number | null;
};
export type RecurringScheduleState = SchedBase & {
  interval: RecurringInterval;
  nextDueAtSec: number;
  runCount: number;
};
export type RecurringScheduleDecision =
  | { kind: "paused" }
  | { kind: "wait"; untilSec: number }
  | { kind: "due"; dueAtSec: number; missedCount: number };
export type FiatRecurringUnit = (typeof FIATS)[number];
type FiatUnit = FiatRecurringUnit;
export type RecurringAmountUnit = "sat" | FiatUnit;
export type RecurringAmount = { amount: number; unit: RecurringAmountUnit };
export type FiatRatesPerBtc = Readonly<Record<`${FiatUnit}PerBtc`, number>>;
export type RecurringPaymentRunStatus = (typeof RECURRING_RUN_STATUSES)[number];
export type RecurringRail = (typeof RECURRING_RAILS)[number];
export type RecurringProgress = { runCount: number; nextDueAtSec: number };
export type RecurringOrderState = "active" | "paused";
export type RecurringRunRef = {
  recurringPaymentId: RecurringPaymentId;
  dueAtSec: number;
};
export type RecurringSkipReason =
  | "insufficientFunds"
  | "failed"
  | "cancelled"
  | "invalidRecipient";
type Iv = RecurringInterval;
type Sched = RecurringScheduleState;
type Dec = RecurringScheduleDecision;
type Amt = RecurringAmount;
type Status = RecurringPaymentRunStatus;
type RunRef = RecurringRunRef;
type Base = {
  id: RecurringPaymentId;
  createdAtSec: number;
  contactId: ContactId;
  mintUrl: string;
  note: string | null;
  lastRunAtSec: number | null;
};
export type RecurringPaymentOrder = Base & {
  rail: RecurringRail;
  amount: Amt;
  schedule: Sched;
  lastRunStatus: Status | null;
};
export type RecurringPaymentColumns = Base &
  SchedBase & {
    rail: string;
    amount: number;
    unit: string;
    intervalUnit: string;
    intervalCount: number;
    progress: string;
    lastRunStatus: string | null;
  };
type Ord = RecurringPaymentOrder;
type Cols = RecurringPaymentColumns;
type OrdDue = { order: Ord; dueAtSec: number };
export type RecurringRun = OrdDue & { runIndex: number };
export type RecurringRunAction = RecurringRun & {
  kind: "run";
  amountSat: number;
  missedCount: number;
};
type RunAct = RecurringRunAction;
type Unf = OrdDue & { run: RunAct };
export type RecurringTickAction =
  | RunAct
  | (OrdDue & { kind: "skip"; reason: "failed" })
  | (Unf & { kind: "skip"; reason: "insufficientFunds" })
  | (Unf & { kind: "waitFunds" })
  | (OrdDue & { kind: "waitRates" });
type TickAct = RecurringTickAction;
export type RecurringUnfundedAction = Extract<TickAct, { run: RunAct }>;
type UnfAct = RecurringUnfundedAction;
export type RecurringTickInput = {
  orders: ReadonlyArray<Ord>;
  nowSec: number;
  balanceSatByMint: ReadonlyMap<string, number>;
  fiatRates: FiatRatesPerBtc | null;
  fundedEnvelopeSat: ReadonlyMap<string, number>;
  retryNotBeforeSec: ReadonlyMap<RecurringPaymentId, number>;
};
export type RecurringPaymentPatch = {
  lastRunAtSec?: number | null;
  lastRunStatus?: Status;
  pausedAtSec?: number | null;
  progress?: string;
};
type Patch = RecurringPaymentPatch;
type Grid = Pick<Sched, "anchorAtSec" | "interval" | "timeZone">;

export const isRecurringIntervalUnit = (
  v: unknown,
): v is RecurringIntervalUnit => has(UNITS, v);
export const approximateIntervalSeconds = (iv: Iv) =>
  UNIT_SEC[iv.unit] * iv.count;
export const isValidRecurringInterval = (iv: Iv) =>
  has(UNITS, iv.unit) &&
  Number.isInteger(iv.count) &&
  iv.count >= 1 &&
  iv.count <= MAX_RECURRING_INTERVAL_COUNT &&
  UNIT_SEC[iv.unit] * iv.count >= MIN_RECURRING_INTERVAL_SEC;
export const currentTimeZone = () =>
  Intl.DateTimeFormat().resolvedOptions().timeZone;
export function resolveTimeZone(tz: string | null) {
  try {
    if (tz !== null) {
      new Intl.DateTimeFormat("en-US", { timeZone: tz });
      return tz;
    }
  } catch {
    /* unknown zone */
  }
  return currentTimeZone();
}
const fmts = new Map<string, Intl.DateTimeFormat>();
function wall(sec: number, tz: string): number[] {
  let fmt = fmts.get(tz);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      ...Object.fromEntries(PARTS.map((k) => [k, "numeric"])),
    });
    fmts.set(tz, fmt);
  }
  const p: Record<string, number> = {};
  for (const { type, value } of fmt.formatToParts(new Date(sec * 1000)))
    if (type !== "literal") p[type] = +value;
  return PARTS.map((k) => p[k] ?? 0);
}
const toUtc = ([y = 0, m = 1, d = 1, h = 0, min = 0, s = 0]: number[]) =>
  Date.UTC(y, m - 1, d, h, min, s) / 1000;
// DST gap -> after gap; ambiguous -> post-transition offset.
function fromWall(c: number[], tz: string): number {
  const u = toUtc(c);
  const off = (s: number) => toUtc(wall(s, tz)) - s;
  const a = u - off(u);
  const b = u - off(a);
  const ok = [a, b, u - off(u - 86_400), u - off(u + 86_400)].filter(
    (s) => toUtc(wall(s, tz)) === u,
  );
  return Math.max(...(ok.length ? ok : [a, b]));
}
function dueAt(anchor: number, iv: Iv, n: number, tz: string): number {
  const steps = n * iv.count;
  if (iv.unit === "hour") return anchor + steps * 3600;
  const [y = 0, m = 1, d = 1, ...hms] = wall(anchor, tz);
  if (iv.unit === "month") {
    const i = y * 12 + m - 1 + steps;
    const yr = Math.floor(i / 12);
    const mo = i - yr * 12 + 1;
    const day = Math.min(d, new Date(Date.UTC(yr, mo, 0)).getUTCDate());
    return fromWall([yr, mo, day, ...hms], tz);
  }
  const dt = new Date(
    Date.UTC(y, m - 1, d + (iv.unit === "week" ? 7 : 1) * steps),
  );
  return fromWall(
    [dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), ...hms],
    tz,
  );
}
function nextOcc(anchor: number, iv: Iv, after: number, tz: string) {
  const due = (n: number) => dueAt(anchor, iv, n, tz);
  const step = UNIT_SEC[iv.unit] * iv.count;
  let n = Math.max(0, Math.floor((after - anchor) / step) - 2);
  while (n > 0 && due(n - 1) > after) n -= 1;
  let dueAtSec = due(n);
  while (dueAtSec <= after) dueAtSec = due(++n);
  return { occurrence: n, dueAtSec };
}
export { dueAt as recurringDueAt, nextOcc as nextRecurringOccurrenceAfter };
export const nextDueAfter = (s: Grid, after: number) =>
  nextOcc(s.anchorAtSec, s.interval, after, resolveTimeZone(s.timeZone))
    .dueAtSec;
export function decideRecurringRun(s: Sched, now: number): Dec {
  if (s.pausedAtSec !== null) return { kind: "paused" };
  if (now < s.nextDueAtSec) return { kind: "wait", untilSec: s.nextDueAtSec };
  const tz = resolveTimeZone(s.timeZone);
  const occ = (t: number) =>
    nextOcc(s.anchorAtSec, s.interval, t, tz).occurrence;
  return {
    kind: "due",
    dueAtSec: s.nextDueAtSec,
    missedCount: Math.max(0, occ(now) - occ(s.nextDueAtSec - 1) - 1),
  };
}

export const isRecurringAmountUnit = (v: unknown): v is RecurringAmountUnit =>
  v === "sat" || has(FIATS, v);
export const isFiatRecurringAmount = (a: Amt): a is Amt & { unit: FiatUnit } =>
  a.unit !== "sat";
export const recurringFiatValue = (a: Amt) => a.amount / 100;
export function fiatRecurringAmount(v: number, unit: FiatUnit): Amt | null {
  const amount = Math.round(v * 100);
  return Number.isFinite(amount) && amount > 0 ? { amount, unit } : null;
}
function amtSat(a: Amt, rates: FiatRatesPerBtc | null): number | null {
  if (!isFiatRecurringAmount(a)) return a.amount;
  if (!rates) return null;
  const sat = Math.round((a.amount / 100 / rates[`${a.unit}PerBtc`]) * 1e8);
  return Number.isFinite(sat) && sat > 0 ? sat : null;
}
export const isRecurringPaymentRunStatus = (v: unknown): v is Status =>
  has(RECURRING_RUN_STATUSES, v);
export const isRecurringRail = (v: unknown): v is RecurringRail =>
  has(RECURRING_RAILS, v);
const ProgJson = S.fromJsonString(
  S.Struct({
    runCount: S.Natural,
    nextDueAtSec: S.Int.check(S.isGreaterThan(0)),
  }),
);
const prog = (runCount: number, nextDueAtSec: number) =>
  S.encodeSync(ProgJson)({ runCount, nextDueAtSec });
export const recurringProgressColumn = (p: RecurringProgress) =>
  S.encodeSync(ProgJson)(p);
export function readRecurringPaymentOrder(c: Cols): Ord | null {
  const p = Option.getOrNull(decOpt(ProgJson)(c.progress));
  if (!p || !has(RECURRING_RAILS, c.rail) || !has(UNITS, c.intervalUnit))
    return null;
  const interval = { unit: c.intervalUnit, count: c.intervalCount };
  if (
    !isValidRecurringInterval(interval) ||
    !isRecurringAmountUnit(c.unit) ||
    !(c.amount > 0) ||
    !Number.isFinite(c.amount)
  )
    return null;
  return {
    id: c.id,
    createdAtSec: c.createdAtSec,
    contactId: c.contactId,
    mintUrl: c.mintUrl,
    rail: c.rail,
    amount: { amount: c.amount, unit: c.unit },
    note: c.note?.trim() || null,
    lastRunAtSec: c.lastRunAtSec,
    lastRunStatus: has(RECURRING_RUN_STATUSES, c.lastRunStatus)
      ? c.lastRunStatus
      : null,
    schedule: {
      anchorAtSec: c.anchorAtSec,
      interval,
      timeZone: c.timeZone?.trim() || null,
      ...p,
      pausedAtSec: c.pausedAtSec,
    },
  };
}
export const recurringOrderState = (o: Ord): RecurringOrderState =>
  o.schedule.pausedAtSec !== null ? "paused" : "active";
const envKey = (id: RecurringPaymentId, i: number) => `recurring:${id}:${i}`;
export { amtSat as recurringAmountSat, envKey as recurringEnvelopeKey };
const RunDetails = S.Struct({
  recurringPaymentId: S.String,
  recurringDueAtSec: S.Number,
});
export const recurringRunDetails = (
  r?: RunRef | null,
): Record<string, string | number> =>
  r
    ? {
        recurringPaymentId: r.recurringPaymentId,
        recurringDueAtSec: r.dueAtSec,
      }
    : {};
export function readRecurringRunRef(details: unknown): RunRef | null {
  const d = Option.getOrNull(decOpt(RunDetails)(details));
  const id = d ? RecurringPaymentId.fromUnknown(d.recurringPaymentId) : null;
  return d && id?.ok
    ? { recurringPaymentId: id.value, dueAtSec: d.recurringDueAtSec }
    : null;
}
export function reminderNotesFor(orders: ReadonlyArray<Ord>, now: number) {
  const m = new Map<number, Array<string | null>>();
  for (const { note, schedule: s } of orders)
    if (s.pausedAtSec === null && s.nextDueAtSec > now) {
      const at = s.nextDueAtSec + RECURRING_REMINDER_GRACE_SEC;
      m.set(at, [...(m.get(at) ?? []), note]);
    }
  return new Map(
    [...m].sort(([a], [b]) => a - b).slice(0, MAX_SYNCED_REMINDERS),
  );
}
export const reminderTimesFor = (orders: ReadonlyArray<Ord>, now: number) => [
  ...reminderNotesFor(orders, now).keys(),
];

export const isRecurringUnfunded = (a: TickAct): a is UnfAct =>
  a.kind === "waitFunds" ||
  (a.kind === "skip" && a.reason === "insufficientFunds");
export const recurringSkipDeadlineSec = (o: Ord, due: number) =>
  nextDueAfter(o.schedule, due);
export function unfundedAction(run: RunAct, now: number): UnfAct {
  const { order, dueAtSec } = run;
  return now >= nextDueAfter(order.schedule, dueAtSec)
    ? { kind: "skip", order, dueAtSec, reason: "insufficientFunds", run }
    : { kind: "waitFunds", order, dueAtSec, run };
}
export const planRecurringPaymentTick = (inp: RecurringTickInput): TickAct[] =>
  inp.orders
    .flatMap((order): TickAct[] => {
      const dec = decideRecurringRun(order.schedule, inp.nowSec);
      if (dec.kind !== "due") return [];
      const { dueAtSec, missedCount } = dec;
      if (
        order.lastRunStatus === "failed" &&
        order.lastRunAtSec !== null &&
        order.lastRunAtSec >= dueAtSec &&
        inp.nowSec >= nextDueAfter(order.schedule, dueAtSec)
      )
        return [{ kind: "skip", order, dueAtSec, reason: "failed" }];
      const runIndex = order.schedule.runCount;
      const envSat = inp.fundedEnvelopeSat.get(envKey(order.id, runIndex));
      const amountSat = envSat ?? amtSat(order.amount, inp.fiatRates);
      if (amountSat === null) return [{ kind: "waitRates", order, dueAtSec }];
      if (inp.nowSec < (inp.retryNotBeforeSec.get(order.id) ?? 0)) return [];
      const run: RunAct = {
        kind: "run",
        order,
        runIndex,
        amountSat,
        dueAtSec,
        missedCount,
      };
      const ok =
        envSat !== undefined ||
        (inp.balanceSatByMint.get(order.mintUrl) ?? 0) >= amountSat;
      return [ok ? run : unfundedAction(run, inp.nowSec)];
    })
    .sort((a, b) => a.dueAtSec - b.dueAtSec);
export const runNowAction = (order: Ord, amountSat: number): RunAct => ({
  kind: "run",
  order,
  runIndex: order.schedule.runCount,
  amountSat,
  dueAtSec: order.schedule.nextDueAtSec,
  missedCount: 0,
});
const nextAfterRun = (r: OrdDue, now: number) =>
  nextDueAfter(r.order.schedule, Math.max(now, r.dueAtSec));
export const editPatch = (o: Ord, due: number): Patch => ({
  progress: prog(o.schedule.runCount, due),
});
export const runPaidPatch = (r: RecurringRun, now: number): Patch => ({
  lastRunAtSec: now,
  lastRunStatus: "paid",
  progress: prog(r.runIndex + 1, nextAfterRun(r, now)),
});
export const runFailedPatch = (now: number): Patch => ({
  lastRunAtSec: now,
  lastRunStatus: "failed",
});
export const runSkippedPatch = (r: OrdDue, now: number): Patch => ({
  progress: prog(r.order.schedule.runCount, nextAfterRun(r, now)),
  lastRunAtSec: now,
  lastRunStatus: "skipped",
});
export const pausePatch = (now: number): Patch => ({ pausedAtSec: now });
export function resumePatch(o: Ord, now: number): Patch {
  const { runCount, nextDueAtSec: d } = o.schedule;
  return {
    progress: prog(runCount, d > now ? d : nextDueAfter(o.schedule, now)),
    pausedAtSec: null,
  };
}
