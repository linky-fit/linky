import type { SecretStore } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SessionState } from "@linky-fit/linky-core/platform/session";
import { NOSTR_NSEC_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { clearStoredPushNsec, setStoredPushNsec } from "./pushNsecStorage.web";

export const mirrorPushNsec = (session: SessionState): void => {
  if (session._tag === "SecretsUnavailable") return;
  void (
    session._tag === "SignedIn"
      ? setStoredPushNsec(session.secrets.nsec)
      : clearStoredPushNsec()
  ).catch(() => {});
};

export const mirrorPushNsecBestEffort = async (nsec: string): Promise<void> => {
  let t: ReturnType<typeof globalThis.setTimeout> | null = null;
  try {
    await Promise.race([
      setStoredPushNsec(nsec).catch(() => {}),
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
    await clearStoredPushNsec();
    await store.writeSet(entries);
    const kept = await store.read(NOSTR_NSEC_STORAGE_KEY).catch(() => null);
    if (kept !== null) await mirrorPushNsecBestEffort(kept);
  },
  remove: store.remove,
});
