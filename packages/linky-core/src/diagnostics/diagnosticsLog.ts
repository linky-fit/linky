import { isRecord } from "../utils/unknown";

export const EVOLU_DIAGNOSTICS_STORAGE_KEY = "linky.evoluDiagnostics";

export interface DiagnosticsEntry {
  readonly t: number;
  readonly at: number;
  readonly ev: string;
  readonly [field: string]: unknown;
}

const MAX_ENTRIES = 200_000;
const SECRET_FIELD = /secret|nsec|mnemonic|seed|priv|key|token|proof/i;

let enabled = false;
let origin = 0;
let dropped = 0;
const entries: DiagnosticsEntry[] = [];
const onceKeys = new Set<string>();

export const startDiagnostics = (on: boolean, startedAt = origin): void => {
  enabled = on;
  origin = startedAt;
};

export const diagnosticsEnabled = (): boolean => enabled;

export const diagnosticsNow = (): number =>
  Math.round(performance.now() - origin);

export const msSince = (startedAt: number): number =>
  Math.round(performance.now() - startedAt);

export const diag = (
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled) return;
  if (entries.length >= MAX_ENTRIES) dropped += entries.splice(0, 1_000).length;
  entries.push({ t: diagnosticsNow(), at: Date.now(), ev, ...fields });
};

export const diagOnce = (
  key: string,
  ev: string,
  fields: Readonly<Record<string, unknown>> = {},
): void => {
  if (!enabled || onceKeys.has(key)) return;
  onceKeys.add(key);
  diag(ev, fields);
};

export const diagnosticsEntries = (): {
  readonly entries: ReadonlyArray<DiagnosticsEntry>;
  readonly dropped: number;
} => ({ entries, dropped });

export const toDiagnosticValue = (value: unknown, depth = 0): unknown => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    return value.length > 200
      ? `${value.slice(0, 200)}…(${value.length})`
      : value;
  }
  if (value instanceof Uint8Array) return { bytes: value.byteLength };
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  if (depth >= 4) return "[depth]";
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => toDiagnosticValue(item, depth + 1));
  }
  if (!isRecord(value)) return typeof value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([field]) => !SECRET_FIELD.test(field))
      .slice(0, 50)
      .map(([field, item]) => [field, toDiagnosticValue(item, depth + 1)]),
  );
};
