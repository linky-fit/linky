import { asNonEmptyString } from "@linky-fit/linky-core/utils/validation";
import { canUseIndexedDb, inIdbStore } from "./browserStorage.web";

const DB = "linky-push-secrets-v1";
const STORE = "kv";
const KEY = "nostr_nsec";

export const setStoredPushNsec = async (nsec: string): Promise<void> => {
  const normalized = asNonEmptyString(nsec);
  if (!normalized || !canUseIndexedDb()) return;
  await inIdbStore(DB, STORE, "readwrite", (s) => {
    s.put(normalized, KEY);
    return () => undefined;
  });
};

export const getStoredPushNsec = async (): Promise<string | null> => {
  if (!canUseIndexedDb()) return null;
  const val: unknown = await inIdbStore(DB, STORE, "readonly", (s) => {
    const req = s.get(KEY);
    return () => req.result;
  });
  return typeof val === "string" ? asNonEmptyString(val) : null;
};

export const clearStoredPushNsec = async (): Promise<void> => {
  if (!canUseIndexedDb()) return;
  await inIdbStore(DB, STORE, "readwrite", (s) => {
    s.delete(KEY);
    return () => undefined;
  });
};
