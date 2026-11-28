import type { SessionState } from "@linky-fit/linky-core/platform/session";
import {
  clearStoredPushNsec,
  setStoredPushNsec,
} from "../utils/pushNsecStorage";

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
