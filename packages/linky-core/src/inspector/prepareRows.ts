import type { JsonRecord, JsonValue } from "../types/json";
import { getUnknownErrorMessage } from "../utils/unknown";
import type { InspectorRow } from "./inspector";

const MAX_PAYLOAD_STRING_LENGTH = 10_000;
const MAX_PAYLOAD_ARRAY_LENGTH = 500;
const MAX_PAYLOAD_DEPTH = 10;

// Payloads come from arbitrary linkstr events; collapse whatever
// JSON.stringify would choke on (or bloat on) before buffering.
const toJsonSafe = (value: unknown, depth: number): JsonValue => {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "string") {
    if (value.length <= MAX_PAYLOAD_STRING_LENGTH) return value;
    return `${value.slice(0, MAX_PAYLOAD_STRING_LENGTH)}…(+${value.length - MAX_PAYLOAD_STRING_LENGTH} chars)`;
  }
  if (value instanceof Uint8Array) return `Uint8Array(${value.length})`;
  if (value instanceof Error) {
    return { name: value.name, message: getUnknownErrorMessage(value, "") };
  }
  if (depth >= MAX_PAYLOAD_DEPTH) return "…(max depth)";
  if (Array.isArray(value)) {
    const items = value
      .slice(0, MAX_PAYLOAD_ARRAY_LENGTH)
      .map((entry) => toJsonSafe(entry, depth + 1));
    if (value.length > MAX_PAYLOAD_ARRAY_LENGTH) {
      items.push(`…(+${value.length - MAX_PAYLOAD_ARRAY_LENGTH} more)`);
    }
    return items;
  }
  if (typeof value === "object") {
    const out: JsonRecord = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) continue;
      out[key] = toJsonSafe(entry, depth + 1);
    }
    return out;
  }
  return String(value);
};

/** The rows with payloads made JSON-safe once, before any sink keeps them. */
export const prepareInspectorRows = (
  rows: ReadonlyArray<InspectorRow>,
): InspectorRow[] =>
  rows.map((row) => ({ ...row, payload: toJsonSafe(row.payload, 0) }));
