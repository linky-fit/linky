import { SchemaIssue } from "effect";
import { describeTaggedCashuError } from "../lib/cashuStoredError";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const readField = (value: unknown, field: string): unknown =>
  isRecord(value) ? value[field] : undefined;

const describeTagged = (value: Record<string, unknown>): string | null => {
  const tag = value["_tag"];
  if (typeof tag !== "string") return null;
  const cashuText = describeTaggedCashuError(value);
  if (cashuText !== null) return cashuText;
  const fields = JSON.stringify(value, (key: string, field: unknown) =>
    key === "_tag" ? undefined : field,
  );
  return fields === undefined || fields === "{}" ? tag : `${tag} ${fields}`;
};

export const getUnknownErrorMessage = (
  value: unknown,
  fallback: string,
): string => {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "string") return value || fallback;
  if (value instanceof Error) {
    const issue = SchemaIssue.isIssue(value.cause)
      ? SchemaIssue.makeFormatterDefault()(value.cause)
      : "";
    const msg = value.message || (describeTagged({ ...value }) ?? "");
    return [msg, issue].filter(Boolean).join(": ") || fallback;
  }
  if (isRecord(value)) {
    if (typeof value.message === "string" && value.message)
      return value.message;
    const tagged = describeTagged(value);
    if (tagged !== null) return tagged;
    if (typeof value.message === "string") return fallback;
  }
  if (typeof value === "object") {
    try {
      const json = JSON.stringify(value);
      if (json && json !== "{}") return json;
    } catch {
      // Fall through to String() for circular values.
    }
  }
  return String(value) || fallback;
};
