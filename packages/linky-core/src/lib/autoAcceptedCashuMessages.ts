import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Schema } from "effect";
import type { LocalNostrMessage } from "../types/appTypes";
import { readKvJson, writeKvJson } from "../utils/storage";
const KEY = "linky.cashu.auto_accepted_message_ids.v1";
const Keys = Schema.Array(Schema.String);
type Keyed = Pick<LocalNostrMessage, "id" | "rumorId">;
export const cashuAutoAcceptKey = (m: Keyed): string =>
  (m.rumorId ?? "").trim() || m.id.trim();
const read = (kv: KeyValueStorage) => readKvJson(kv, KEY, Keys, []);
export const readResolvedCashuAutoAcceptKeys = (
  kv: KeyValueStorage,
): ReadonlySet<string> => new Set(read(kv));
export const markCashuAutoAcceptResolved = (
  kv: KeyValueStorage,
  m: Keyed,
): void => {
  const k = cashuAutoAcceptKey(m);
  const cur = k ? read(kv) : null;
  if (k && cur && !cur.includes(k))
    writeKvJson(kv, KEY, [...cur, k].slice(-1000));
};
