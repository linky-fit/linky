import { isRecord } from "../utils/unknown";

/** Where a device keeps whether the Evolu diagnostics log records: "true", "false" or absent. */
export const EVOLU_DIAGNOSTICS_STORAGE_KEY = "linky.evoluDiagnostics";

/** One log line: ms since the page or app process started, wall time, event name and its fields. */
export interface DiagnosticsEntry {
  readonly t: number;
  readonly at: number;
  readonly ev: string;
  readonly [field: string]: unknown;
}

const MAX_ENTRIES = 200_000;

let enabled = false;
let origin = 0;
let dropped = 0;
const entries: DiagnosticsEntry[] = [];
const onceKeys = new Set<string>();

/**
 * Turns the log on for this JS context; read once at startup, so a change
 * applies after a restart. `startedAt` is the `performance.now()` reading
 * entries count from: the process start on phones, 0 (navigation) on the web.
 */
export const startDiagnostics = (on: boolean, startedAt = origin): void => {
  enabled = on;
  origin = startedAt;
};

export const diagnosticsEnabled = (): boolean => enabled;

export const diag = (
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled) return;
  if (entries.length >= MAX_ENTRIES) dropped += entries.splice(0, 1_000).length;
  entries.push({
    t: Math.round(performance.now() - origin),
    at: Date.now(),
    ev,
    ...fields,
  });
};

/** Logs `ev` only the first time `key` is seen in this JS context. */
export const diagOnce = (
  key: string,
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled || onceKeys.has(key)) return;
  onceKeys.add(key);
  diag(ev, fields);
};

/** The `t` an entry made now would carry. */
export const diagnosticsNow = (): number =>
  Math.round(performance.now() - origin);

/** Milliseconds since a `performance.now()` reading, rounded for the log. */
export const msSince = (startedAt: number): number =>
  Math.round(performance.now() - startedAt);

export const diagnosticsEntries = (): {
  readonly entries: ReadonlyArray<DiagnosticsEntry>;
  readonly dropped: number;
} => ({ entries, dropped });

const SECRET_FIELD = /secret|nsec|mnemonic|seed|priv|key|token|proof/i;
const MAX_STRING = 200;
const MAX_ITEMS = 50;
const MAX_DEPTH = 4;

/**
 * A JSON-safe copy of a value Evolu or linkstr handed over: bytes become their
 * length, errors their name and message, and fields whose name suggests key
 * material are dropped.
 */
export const toDiagnosticValue = (value: unknown, depth = 0): unknown => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string")
    return value.length > MAX_STRING
      ? `${value.slice(0, MAX_STRING)}…(${value.length})`
      : value;
  if (value instanceof Uint8Array) return { bytes: value.byteLength };
  if (value instanceof Error)
    return { name: value.name, message: value.message };
  if (depth >= MAX_DEPTH) return "[depth]";
  if (Array.isArray(value))
    return value
      .slice(0, MAX_ITEMS)
      .map((item) => toDiagnosticValue(item, depth + 1));
  if (!isRecord(value)) return typeof value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([field]) => !SECRET_FIELD.test(field))
      .slice(0, MAX_ITEMS)
      .map(([field, item]) => [field, toDiagnosticValue(item, depth + 1)]),
  );
};
