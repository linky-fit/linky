import { createEvoluDeps, createRun } from "@evolu/web";
import type { StringStorage } from "@linky-fit/linkstr";
import type { EvoluRun } from "@linky-fit/linksync/evolu";
import { evoluDiagnosticsConsole } from "@linky-fit/linky-core/diagnostics";
import * as Insp from "@linky-fit/linky-core/inspector";
import type { SecretStore, SessionState } from "@linky-fit/linky-core/platform";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils";
import * as BS from "./browserStorage.web";
export const bankPaymentOfferStorage = BS.webBankPaymentOfferStorage;
export const { withTabLock } = BS;
export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  void (
    session._tag === "SignedIn"
      ? BS.setStoredPushNsec(session.secrets.nsec)
      : BS.clearStoredPushNsec()
  ).catch(() => {});
};
export const mirrorPushNsecBestEffort = async (nsec: string): Promise<void> => {
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      BS.setStoredPushNsec(nsec).catch(() => {}),
      new Promise<void>((r) => (t = globalThis.setTimeout(r, 1_500))),
    ]);
  } finally {
    if (t !== null) globalThis.clearTimeout(t);
  }
};
export const mirroringActiveNsec = (store: SecretStore): SecretStore => ({
  read: store.read,
  writeSet: async (entries) => {
    if (entries[NOSTR_NSEC_STORAGE_KEY] === undefined)
      return store.writeSet(entries);
    await BS.clearStoredPushNsec();
    await store.writeSet(entries);
    const kept = await store.read(NOSTR_NSEC_STORAGE_KEY).catch(() => null);
    if (kept !== null) await mirrorPushNsecBestEffort(kept);
  },
  remove: store.remove,
});
export const createEvoluRun = (): EvoluRun => {
  const c = evoluDiagnosticsConsole();
  return createRun(createEvoluDeps(c ? { console: c } : {}));
};
const inLogs = <A>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => () => A,
) =>
  BS.inIdbStore("linky.inspector_logs", "rows", mode, run, { keyPath: "id" });
export const inspectorLogStorage: Insp.InspectorLogStorage = {
  async apply({ appendedRows, deletedRows }) {
    if (appendedRows.length === 0 && deletedRows.length === 0) return;
    await inLogs("readwrite", (s) => {
      for (const r of deletedRows) s.delete(r.id);
      for (const r of appendedRows) s.put(r);
      return () => undefined;
    });
  },
  clear: () => inLogs("readwrite", (s) => (s.clear(), () => undefined)),
  load: () =>
    inLogs("readonly", (s) => {
      const rows: Insp.CollectedInspectorRow[] = [];
      const req = s.openCursor();
      req.onsuccess = () => {
        const c = req.result;
        if (!c) return;
        const row = Insp.parseCollectedInspectorRow(c.value);
        if (row) rows.push(row);
        c.continue();
      };
      return () => rows;
    }),
};
export const linkstrStorage: StringStorage = {
  getItem: (key) => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
};
export const deviceSecretStore = mirroringActiveNsec(
  BS.strictBrowserSecretStore,
);
export const requestPersistentStorage = (): (() => void) => {
  const s = navigator.storage;
  if (!s?.persisted || !s.persist) return () => {};
  let cancelled = false;
  void (async () => {
    try {
      if (!(await s.persisted()) && !cancelled) await s.persist();
    } catch {
      // ignore
    }
  })();
  return () => void (cancelled = true);
};
