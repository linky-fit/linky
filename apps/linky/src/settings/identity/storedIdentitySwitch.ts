import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type { KeyValuePort } from "@linky-fit/linky-core/platform/ports";
import type { NostrIdentitySource } from "@linky-fit/linky-core/state/session/identity";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";

export interface StoredIdentitySwitch {
  /** The identity the device runs on after the switch. */
  readonly nsec: string;
  readonly source: NostrIdentitySource;
  readonly switchedAtSec: number | null;
  /** The custom identity the device keeps attached afterwards; null keeps the one it has. */
  readonly attach: string | null;
}

const restoreItem = (kv: KeyValuePort, key: string, value: string | null) =>
  value === null ? kv.removeItem(key) : kv.setItem(key, value);

const writeSecret = async (
  store: SecretStore,
  key: string,
  value: string,
): Promise<void> => {
  await store.writeSet({ [key]: value });
  if ((await store.read(key)) !== value) throw new SecretsNotSaved([key]);
};

/**
 * Switches the device's active identity. The account's seed-bound secrets
 * stay as they are, so the account's data does too; only the nsec changes,
 * written last because boot reads it as the identity, and a secure store
 * replaces an item in place. The attached identity and the source markers
 * go first, and each step a store or storage refuses undoes those before it,
 * so the device ends on the old identity or the new one, whole. Rejects
 * with `SecretsNotSaved` when the switch did not happen.
 */
export const switchStoredIdentity = async (
  store: SecretStore,
  kv: KeyValuePort,
  next: StoredIdentitySwitch,
): Promise<void> => {
  const previousNsec = await store.read(NOSTR_NSEC_STORAGE_KEY);
  if (previousNsec === null)
    throw new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]);
  const previousAttached = await store.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
  const previousSource = kv.getItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY);
  const previousSwitchedAt = kv.getItem(
    NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  );
  const undo: Array<() => Promise<void>> = [];
  try {
    if (next.attach !== null && next.attach !== previousAttached) {
      undo.push(() =>
        previousAttached === null
          ? store.remove(NOSTR_ATTACHED_NSEC_STORAGE_KEY)
          : writeSecret(
              store,
              NOSTR_ATTACHED_NSEC_STORAGE_KEY,
              previousAttached,
            ),
      );
      await writeSecret(store, NOSTR_ATTACHED_NSEC_STORAGE_KEY, next.attach);
    }
    undo.push(async () => {
      restoreItem(kv, NOSTR_IDENTITY_SOURCE_STORAGE_KEY, previousSource);
      restoreItem(
        kv,
        NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
        previousSwitchedAt,
      );
    });
    if (!kv.trySetItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY, next.source))
      throw new SecretsNotSaved([NOSTR_IDENTITY_SOURCE_STORAGE_KEY]);
    if (next.switchedAtSec !== null && next.switchedAtSec > 0) {
      if (
        !kv.trySetItem(
          NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
          String(next.switchedAtSec),
        )
      )
        throw new SecretsNotSaved([NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY]);
    } else kv.removeItem(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY);
    await writeSecret(store, NOSTR_NSEC_STORAGE_KEY, next.nsec);
  } catch (error) {
    if ((await store.read(NOSTR_NSEC_STORAGE_KEY)) !== previousNsec)
      await writeSecret(store, NOSTR_NSEC_STORAGE_KEY, previousNsec).catch(
        () => {},
      );
    for (const step of undo.reverse()) await step().catch(() => {});
    throw error instanceof SecretsNotSaved
      ? error
      : new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]);
  }
};
