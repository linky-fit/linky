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
 * The Expo web app's secret store: the service worker loses its nsec copy
 * before the active nsec is written or removed, so no push decrypts under an
 * identity the page is leaving, and gets the new one once it is stored.
 */
export const mirroringActiveNsec = (store: SecretStore): SecretStore => ({
  read: store.read,
  writeSet: async (entries) => {
    const nsec = entries[NOSTR_NSEC_STORAGE_KEY];
    if (nsec === undefined) return store.writeSet(entries);
    await untilMirrorDeadline(clearStoredPushNsec());
    await store.writeSet(entries);
    await mirrorPushNsecBestEffort(nsec);
  },
  remove: async (key) => {
    if (key === NOSTR_NSEC_STORAGE_KEY)
      await untilMirrorDeadline(clearStoredPushNsec());
    await store.remove(key);
  },
});
