import type { JsonRecord, JsonValue } from "../types/json";
import { getUnknownErrorMessage } from "../utils/unknown";
import type { InspectorRow } from "./inspector";

const toJsonSafe = (value: unknown, depth: number): JsonValue => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "string") {
    return value.length <= 10_000
      ? value
      : `${value.slice(0, 10_000)}…(+${value.length - 10_000} chars)`;
  }
  if (value instanceof Uint8Array) return `Uint8Array(${value.length})`;
  if (value instanceof Error) {
    return { name: value.name, message: getUnknownErrorMessage(value, "") };
  }
  if (depth >= 10) return "…(max depth)";
  if (Array.isArray(value)) {
    const items = value.slice(0, 500).map((e) => toJsonSafe(e, depth + 1));
    if (value.length > 500) items.push(`…(+${value.length - 500} more)`);
    return items;
  }
  if (typeof value === "object") {
    const out: JsonRecord = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) out[k] = toJsonSafe(v, depth + 1);
    }
    return out;
  }
  return String(value);
};

export const prepareInspectorRows = (
  rows: ReadonlyArray<InspectorRow>,
): InspectorRow[] =>
  rows.map((row) => ({ ...row, payload: toJsonSafe(row.payload, 0) }));
