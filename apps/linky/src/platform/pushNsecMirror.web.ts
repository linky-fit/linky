import type { IdentitySecrets } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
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

export const mirrorPushNsecBestEffort = async (nsec: string): Promise<void> => {
  let timeoutId: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      setStoredPushNsec(nsec).catch(() => undefined),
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

/** The identity's writes with the service worker's copy of the nsec following each, as in the Vite app. */
export const mirroringPushNsec = (
  secrets: IdentitySecrets,
): IdentitySecrets => ({
  ...secrets,
  persistActiveNsec: async (write) => {
    await secrets.persistActiveNsec(write);
    await mirrorPushNsecBestEffort(write.nsec);
  },
  clearIdentity: async () => {
    await secrets.clearIdentity();
    await clearStoredPushNsec();
  },
});
