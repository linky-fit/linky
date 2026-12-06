import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import type { LocalNostrMessage } from "../types/appTypes";
import { readKvJson, writeKvJson } from "../utils/storage";

// Rumor ids (row ids in older entries) of messages whose cashu token the
// message-driven auto-accept has already resolved terminally — received,
// already known, or permanently spent. The in-session dedup ref forgets these
// on reload, and linkshu deliberately keeps a failed receive retryable, so
// without a persistent record a permanently spent token is re-attempted (and
// re-fails) on every launch. Only terminal outcomes are recorded; a transient
// mint failure stays retryable.
export const AUTO_ACCEPTED_CASHU_MESSAGES_STORAGE_KEY =
  "linky.cashu.auto_accepted_message_ids.v1";
const MAX_TRACKED_IDS = 1000;

const MessageKeys = Schema.Array(Schema.String);

type KeyedMessage = Pick<LocalNostrMessage, "id" | "rumorId">;

/** The rumor id, the same on every device and for every row of the message; the row id without one. */
export const cashuAutoAcceptKey = (message: KeyedMessage): string =>
  (message.rumorId ?? "").trim() || message.id.trim();

const read = (kv: KeyValueStorage): readonly string[] =>
  readKvJson(kv, AUTO_ACCEPTED_CASHU_MESSAGES_STORAGE_KEY, MessageKeys, []);

export const readResolvedCashuAutoAcceptKeys = (
  kv: KeyValueStorage,
): ReadonlySet<string> => new Set(read(kv));

export const isCashuAutoAcceptResolved = (
  kv: KeyValueStorage,
  message: KeyedMessage,
): boolean => {
  const keys = [cashuAutoAcceptKey(message), message.id.trim()].filter(Boolean);
  const resolved = read(kv);
  return keys.some((key) => resolved.includes(key));
};

export const markCashuAutoAcceptResolved = (
  kv: KeyValueStorage,
  message: KeyedMessage,
): void => {
  const key = cashuAutoAcceptKey(message);
  if (!key) return;
  const current = read(kv);
  if (current.includes(key)) return;
  // Bounded FIFO: newest kept, oldest dropped.
  writeKvJson(
    kv,
    AUTO_ACCEPTED_CASHU_MESSAGES_STORAGE_KEY,
    [...current, key].slice(-MAX_TRACKED_IDS),
  );
};
