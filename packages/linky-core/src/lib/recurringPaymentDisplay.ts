import type * as RP from "@linky-fit/recurring-payment";
import type { I18nKey, Translate } from "../i18n/index";
const KEYS: Record<RP.RecurringIntervalUnit, readonly [I18nKey, I18nKey]> = {
  hour: ["recurringEveryHour", "recurringEveryNHours"],
  day: ["recurringEveryDay", "recurringEveryNDays"],
  week: ["recurringEveryWeek", "recurringEveryNWeeks"],
  month: ["recurringEveryMonth", "recurringEveryNMonths"],
};
const RUN = {
  paid: "recurringRunPaid",
  failed: "recurringRunFailed",
  skipped: "recurringRunSkipped",
} as const;
const p2 = (n: number) => String(n).padStart(2, "0");
export const describeRecurringInterval = (
  i: RP.RecurringInterval,
  t: Translate,
): string =>
  i.count === 1
    ? t(KEYS[i.unit][0])
    : t(KEYS[i.unit][1]).replace("{count}", String(i.count));
export const recurringLastRunLabel = (
  o: RP.RecurringPaymentOrder,
  t: Translate,
): string | null => (o.lastRunStatus ? t(RUN[o.lastRunStatus]) : null);
export const epochToDateTimeLocal = (sec: number): string => {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`;
};
export const dateTimeLocalToEpoch = (v: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(
    v.trim(),
  );
  if (!m) return null;
  const s = Math.floor(
    new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0)).getTime() /
      1000,
  );
  return Number.isFinite(s) ? s : null;
};
export const nextFullHourSec = (s: number): number =>
  (Math.floor(s / 3600) + 1) * 3600;
