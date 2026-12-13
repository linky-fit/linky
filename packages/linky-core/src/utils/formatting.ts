import type { Translate } from "../i18n/index";
import { normalizeProfileName } from "./profileName";
import { nowSeconds } from "./time";

export const firstName = (name: string): string =>
  name.trim().split(/\s+/)[0] ?? name;

export const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KiB", "MiB", "GiB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  const digits = i === 0 ? 0 : value < 10 ? 2 : value < 100 ? 1 : 0;
  return `${value.toFixed(digits)} ${units[i]}`;
};

export const formatShortNpub = (npub: string): string => {
  const trimmed = npub.trim();
  return trimmed.length <= 18
    ? trimmed
    : `${trimmed.slice(0, 10)}…${trimmed.slice(-6)}`;
};

export const formatShortLightningAddress = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const at = trimmed.indexOf("@");
  if (at <= 0 || at === trimmed.length - 1) {
    return trimmed.length <= 20 ? trimmed : `${trimmed.slice(0, 10)}...`;
  }
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at);
  if (/^npub1/i.test(local)) return `${formatShortNpub(local)}${domain}`;
  return local.length <= 10 ? trimmed : `${local.slice(0, 10)}...${domain}`;
};

export const groupAddress = (address: string): string =>
  address.match(/.{1,4}/gu)?.join(" ") ?? address;

export const formatMiddleDots = (value: string, maxLen: number): string => {
  const trimmed = value.trim();
  if (
    !trimmed ||
    !Number.isFinite(maxLen) ||
    maxLen <= 0 ||
    trimmed.length <= maxLen
  ) {
    return trimmed;
  }
  if (maxLen <= 6) return trimmed.slice(0, maxLen);
  const remaining = maxLen - 3;
  return `${trimmed.slice(0, Math.ceil(remaining / 2))}...${trimmed.slice(-Math.floor(remaining / 2))}`;
};

export const getBestNostrName = (metadata: {
  displayName?: string | undefined;
  name?: string | undefined;
}): string | null =>
  normalizeProfileName(metadata.displayName ?? "") ||
  normalizeProfileName(metadata.name ?? "") ||
  null;

let fallbackLanguage = (): string => "";

export const installFallbackLanguage = (read: () => string): void => {
  fallbackLanguage = read;
};

const LOCALE_TAGS: Readonly<Record<string, string>> = {
  cs: "cs-CZ",
  de: "de-DE",
  en: "en-US",
  pt: "pt-BR",
  sk: "sk-SK",
};

export const normalizeLocale = (lang?: string): string => {
  const raw = (lang ?? "").trim() || fallbackLanguage().trim();
  return raw ? (LOCALE_TAGS[raw] ?? raw) : "en-US";
};

const DATE_TIME_OPTIONS: Readonly<
  Record<
    "clock" | "dateTime" | "dayMonth" | "pastDate" | "time" | "weekday",
    Intl.DateTimeFormatOptions
  >
> = {
  clock: { hour: "numeric", minute: "2-digit" },
  dateTime: { dateStyle: "medium", timeStyle: "short" },
  dayMonth: { day: "2-digit", month: "2-digit" },
  pastDate: { dateStyle: "medium" },
  time: { hour: "2-digit", minute: "2-digit" },
  weekday: { weekday: "short" },
};

const numberFormatters = new Map<string, Intl.NumberFormat>();
const dateTimeFormatters = new Map<string, Intl.DateTimeFormat>();
const relativeTimeFormatters = new Map<string, Intl.RelativeTimeFormat>();

const getDateTimeFormatter = (
  locale: string,
  format: keyof typeof DATE_TIME_OPTIONS,
): Intl.DateTimeFormat => {
  const key = `${locale}:${format}`;
  let fmt = dateTimeFormatters.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, DATE_TIME_OPTIONS[format]);
    dateTimeFormatters.set(key, fmt);
  }
  return fmt;
};

export const formatClockTime = (unixSeconds: number, lang?: string): string =>
  getDateTimeFormatter(normalizeLocale(lang), "clock").format(
    unixSeconds * 1000,
  );

export const formatDateTime = (ms: number, lang?: string): string =>
  getDateTimeFormatter(normalizeLocale(lang), "dateTime").format(ms);

export const formatInteger = (value: number, lang?: string): string => {
  const locale = normalizeLocale(lang);
  let fmt = numberFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.NumberFormat(locale);
    numberFormatters.set(locale, fmt);
  }
  return fmt.format(Number.isFinite(value) ? Math.trunc(value) : 0);
};

export const formatTimeAgo = (unixSeconds: number, lang?: string): string => {
  if (!Number.isFinite(unixSeconds) || unixSeconds <= 0) return "";
  const locale = normalizeLocale(lang);
  const ageSec = Math.max(0, nowSeconds() - unixSeconds);
  if (ageSec >= 7 * 86_400) {
    return getDateTimeFormatter(locale, "pastDate").format(unixSeconds * 1000);
  }
  let fmt = relativeTimeFormatters.get(locale);
  if (!fmt) {
    fmt = new Intl.RelativeTimeFormat(locale, {
      numeric: "auto",
      style: "narrow",
    });
    relativeTimeFormatters.set(locale, fmt);
  }
  if (ageSec < 60) return fmt.format(0, "second");
  if (ageSec < 3_600) return fmt.format(-Math.floor(ageSec / 60), "minute");
  if (ageSec < 86_400) return fmt.format(-Math.floor(ageSec / 3_600), "hour");
  return fmt.format(-Math.floor(ageSec / 86_400), "day");
};

export const formatContactMessageTimestamp = (
  createdAtSec: number,
  lang?: string,
): string => {
  const ms = createdAtSec * 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  return getDateTimeFormatter(
    normalizeLocale(lang),
    sameDay ? "time" : "dayMonth",
  ).format(d);
};

export const previewTokenText = (token: string | null): string | null => {
  const trimmed = token?.trim() ?? "";
  if (!trimmed) return null;
  return trimmed.length > 16 ? `${trimmed.slice(0, 16)}…` : trimmed;
};

export const formatChatDayLabel = (
  ms: number,
  lang: string | undefined,
  t: Translate,
): string => {
  const d = new Date(ms);
  const now = new Date();
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diffDays === 0) return t("today");
  if (diffDays === 1) return t("yesterday");
  if (diffDays === -1) return t("tomorrow");

  const locale = normalizeLocale(lang);
  const weekday = getDateTimeFormatter(locale, "weekday").format(d);
  const day = d.getDate();
  const month = d.getMonth() + 1;
  return locale.startsWith("cs") || locale.startsWith("sk")
    ? `${weekday} ${day}. ${month}.`
    : `${weekday} ${month}/${day}`;
};
