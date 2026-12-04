import type { SecretStore } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { clearStoredPushNsec, setStoredPushNsec } from "./pushNsecStorage.web";

/** Keeps the push service's copy of the nsec in step with the session; best effort. */
export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  void (async () => {
    try {
      if (session._tag === "SignedIn")
        await setStoredPushNsec(session.secrets.nsec);
      else await clearStoredPushNsec();
    } catch {
      // The mirror is auxiliary; the next boot retries.
    }
  })();
};

const PUSH_SECRET_MIRROR_TIMEOUT_MS = 1_500;

// IndexedDB can stay blocked by a suspended tab or the worker, so no mirror write holds the caller longer than this.
const untilMirrorDeadline = async (work: Promise<void>): Promise<void> => {
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      work.catch(() => undefined),
      new Promise<void>((resolve) => {
        timeoutId = globalThis.setTimeout(
          resolve,
          PUSH_SECRET_MIRROR_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    if (timeoutId !== null) globalThis.clearTimeout(timeoutId);
  }
};

export const mirrorPushNsecBestEffort = (nsec: string): Promise<void> =>
  untilMirrorDeadline(setStoredPushNsec(nsec));

/**
 * The Expo web app's secret store. The service worker's nsec copy is removed,
 * and the removal committed, before the active nsec is written or removed; a
 * removal that fails stops the change. Once written, the copy is the nsec the
 * store actually kept, which a refused write leaves the old one.
 */
export const mirroringActiveNsec = (store: SecretStore): SecretStore => ({
  read: store.read,
  writeSet: async (entries) => {
    if (entries[NOSTR_NSEC_STORAGE_KEY] === undefined)
      return store.writeSet(entries);
    await clearStoredPushNsec();
    await store.writeSet(entries);
    const kept = await store.read(NOSTR_NSEC_STORAGE_KEY);
    if (kept !== null) await mirrorPushNsecBestEffort(kept);
  },
  remove: async (key) => {
    if (key === NOSTR_NSEC_STORAGE_KEY) await clearStoredPushNsec();
    await store.remove(key);
  },
});
