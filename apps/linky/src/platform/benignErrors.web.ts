import {
  getUnknownErrorMessage,
  isRecord,
} from "@linky-fit/linky-core/utils/unknown";

export const getErrorName = (v: unknown): string | null =>
  v instanceof DOMException || v instanceof Error
    ? v.name
    : isRecord(v) && typeof v.name === "string"
      ? v.name
      : null;

export const isClipboardReadPermissionError = (v: unknown): boolean => {
  const msg = getUnknownErrorMessage(v, "").toLowerCase();
  return (
    getErrorName(v) === "NotAllowedError" &&
    msg.includes("readtext") &&
    msg.includes("permission denied")
  );
};

export const isBenignFetchAbortError = (v: unknown): boolean => {
  const name = getErrorName(v);
  const msg = getUnknownErrorMessage(v, "").toLowerCase();
  return (
    name === "AbortError" ||
    msg.includes("fetch is aborted") ||
    (name === "TypeError" && msg === "load failed")
  );
};
