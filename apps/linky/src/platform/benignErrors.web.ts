import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";

export const getErrorName = (value: unknown): string | null => {
  if (value instanceof DOMException) {
    return value.name;
  }
  if (value instanceof Error) {
    return value.name;
  }
  if (!isRecord(value)) {
    return null;
  }
  const name = value.name;
  return typeof name === "string" ? name : null;
};

/** A clipboard read the browser refused, which the app already handles. */
export const isClipboardReadPermissionError = (value: unknown): boolean => {
  const name = getErrorName(value);
  const message = getUnknownErrorMessage(value, "").toLowerCase();

  if (name !== "NotAllowedError") {
    return false;
  }

  return message.includes("readtext") && message.includes("permission denied");
};

export const isBenignFetchAbortError = (value: unknown): boolean => {
  const name = getErrorName(value);
  const message = getUnknownErrorMessage(value, "").toLowerCase();

  if (name === "AbortError") return true;
  // Safari surfaces aborted/cancelled fetches as plain `TypeError: Load failed`
  // or `Fetch is aborted` — both are benign during navigation / tab suspension.
  if (message.includes("fetch is aborted")) return true;
  if (name === "TypeError" && message === "load failed") return true;

  return false;
};
