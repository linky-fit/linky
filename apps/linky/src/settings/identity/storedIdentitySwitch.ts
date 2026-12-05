import { decodeNsec, derivePubkey, encodeNpub } from "@linky-fit/linkstr";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  SecretsNotSaved,
  type SecretStore,
} from "@linky-fit/linky-core/platform/identitySecrets";
import type {
  KeyValuePort,
  SecretRead,
} from "@linky-fit/linky-core/platform/ports";
import type { NostrIdentitySource } from "@linky-fit/linky-core/state/session/identity";
import {
  NOSTR_ATTACHED_NSEC_STORAGE_KEY,
  NOSTR_IDENTITY_SOURCE_STORAGE_KEY,
  NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
  NOSTR_NSEC_STORAGE_KEY,
} from "@linky-fit/linky-core/utils/constants";
import { Schema } from "effect";

/** The switch underway until all of it is written; it names keys, so it lives in the secure store. */
export const IDENTITY_SWITCH_PENDING_STORAGE_KEY =
  "linky.nostr_identity_switch_pending";

export interface StoredIdentitySwitch {
  /** The identity the device runs on after the switch. */
  readonly nsec: string;
  readonly source: NostrIdentitySource;
  readonly switchedAtSec: number | null;
  /** The custom identity the device keeps attached afterwards; null keeps the one it has. */
  readonly attach: string | null;
}

/** The synced identity row a switch writes, so the user's other devices follow it. */
export interface SyncedIdentityWrite {
  readonly nsec: string;
  readonly npub: string;
  readonly source: NostrIdentitySource;
  readonly switchedAtSec: number | null;
}

/** One side of a switch as the device stores it: the keys and the markers, as stored. */
const DeviceIdentity = Schema.Struct({
  nsec: Schema.String,
  attached: Schema.NullOr(Schema.String),
  source: Schema.NullOr(Schema.String),
  switchedAt: Schema.NullOr(Schema.String),
});
type DeviceIdentity = typeof DeviceIdentity.Type;

const PendingSwitch = Schema.Struct({
  from: DeviceIdentity,
  to: DeviceIdentity,
});
type PendingSwitch = typeof PendingSwitch.Type;

const decodePendingSwitch = Schema.decodeUnknownOption(
  Schema.fromJsonString(PendingSwitch),
);

const writeSecret = async (
  store: SecretStore,
  key: string,
  value: string,
): Promise<void> => {
  await store.writeSet({ [key]: value });
  if ((await store.read(key)) !== value) throw new SecretsNotSaved([key]);
};

const writeAttached = async (store: SecretStore, attached: string | null) => {
  if ((await store.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY)) === attached) return;
  if (attached === null) await store.remove(NOSTR_ATTACHED_NSEC_STORAGE_KEY);
  else await writeSecret(store, NOSTR_ATTACHED_NSEC_STORAGE_KEY, attached);
};

const writeMarker = (kv: KeyValuePort, key: string, value: string | null) => {
  if (kv.getItem(key) === value) return;
  if (value === null) kv.removeItem(key);
  else if (!kv.trySetItem(key, value)) throw new SecretsNotSaved([key]);
};

const writeMarkers = (kv: KeyValuePort, identity: DeviceIdentity) => {
  writeMarker(kv, NOSTR_IDENTITY_SOURCE_STORAGE_KEY, identity.source);
  writeMarker(
    kv,
    NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY,
    identity.switchedAt,
  );
};

/** Puts the device back on `identity`, the nsec first, which boot reads as the identity. */
const writeDeviceIdentity = async (
  store: SecretStore,
  kv: KeyValuePort,
  identity: DeviceIdentity,
) => {
  if ((await store.read(NOSTR_NSEC_STORAGE_KEY)) !== identity.nsec)
    await writeSecret(store, NOSTR_NSEC_STORAGE_KEY, identity.nsec);
  await writeAttached(store, identity.attached);
  writeMarkers(kv, identity);
};

const syncedWriteOf = (
  identity: DeviceIdentity,
): SyncedIdentityWrite | null => {
  const secretKey = decodeNsec(identity.nsec);
  if (secretKey === null) return null;
  const switchedAtSec = Number(identity.switchedAt);
  return {
    nsec: identity.nsec,
    npub: encodeNpub(derivePubkey(secretKey)),
    source: identity.source === "custom" ? "custom" : "derived",
    switchedAtSec:
      Number.isFinite(switchedAtSec) && switchedAtSec > 0
        ? switchedAtSec
        : null,
  };
};

/**
 * Switches the device's active identity. The account's seed-bound secrets
 * stay as they are, so the account's data does too. The switch is recorded
 * first; then the attached identity and the source markers are written, the
 * nsec, which boot reads as the identity and a secure store replaces in
 * place, and the synced row through `sync`; the record goes last. A step a
 * store refuses before the nsec undoes those before it and rejects with
 * `SecretsNotSaved`; a stop anywhere is settled at the next start by
 * `resolvePendingIdentitySwitch`. `pause` is an e2e build's wait on either
 * side of the nsec write.
 */
export const switchStoredIdentity = async (
  store: SecretStore,
  kv: KeyValuePort,
  next: StoredIdentitySwitch,
  sync: (identity: SyncedIdentityWrite) => Promise<boolean>,
  pause: () => Promise<void> = async () => {},
): Promise<void> => {
  const previousNsec = await store.read(NOSTR_NSEC_STORAGE_KEY);
  if (previousNsec === null)
    throw new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]);
  const from: DeviceIdentity = {
    nsec: previousNsec,
    attached: await store.read(NOSTR_ATTACHED_NSEC_STORAGE_KEY),
    source: kv.getItem(NOSTR_IDENTITY_SOURCE_STORAGE_KEY),
    switchedAt: kv.getItem(NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY),
  };
  const to: DeviceIdentity = {
    nsec: next.nsec,
    attached: next.attach ?? from.attached,
    source: next.source,
    switchedAt:
      next.switchedAtSec !== null && next.switchedAtSec > 0
        ? String(next.switchedAtSec)
        : null,
  };
  const synced = syncedWriteOf(to);
  if (synced === null) throw new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]);
  await writeSecret(
    store,
    IDENTITY_SWITCH_PENDING_STORAGE_KEY,
    JSON.stringify(PendingSwitch.make({ from, to })),
  );
  try {
    await writeAttached(store, to.attached);
    writeMarkers(kv, to);
    await pause();
    await writeSecret(store, NOSTR_NSEC_STORAGE_KEY, to.nsec);
  } catch (error) {
    await writeDeviceIdentity(store, kv, from)
      .then(() => store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY))
      .catch(() => {});
    throw error instanceof SecretsNotSaved
      ? error
      : new SecretsNotSaved([NOSTR_NSEC_STORAGE_KEY]);
  }
  await pause();
  if (await sync(synced))
    await store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
};

/** What settling a switch an earlier start left unfinished came to. */
export type PendingIdentitySwitch =
  /** Nothing left to settle. */
  | { readonly _tag: "Settled" }
  /** The device runs on the new identity; its synced row is still to write. */
  | { readonly _tag: "Finished"; readonly identity: SyncedIdentityWrite }
  /** The secure store could not say which identity the device runs on; the record stays. */
  | { readonly _tag: "Unavailable"; readonly cause: string };

const SETTLED: PendingIdentitySwitch = { _tag: "Settled" };

/**
 * Settles a switch an earlier start left unfinished, before the session is
 * read. While the device still runs on the old nsec the switch is undone;
 * once the new nsec is stored it is the one boot reads, so the switch is
 * finished: its attached key and markers now, and the synced row, returned
 * here, once the database is open. A record that matches neither nsec is
 * forgotten and changes nothing. Nothing is settled while `read` cannot
 * reach the record or the nsec, and a write a store refuses rejects with the
 * record kept.
 */
export const resolvePendingIdentitySwitch = async (
  read: (key: string) => Promise<SecretRead>,
  store: SecretStore,
  kv: KeyValuePort,
  stopBeacon: () => Promise<boolean>,
): Promise<PendingIdentitySwitch> => {
  const stored = await read(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
  if (stored._tag === "Unavailable") return stored;
  if (stored._tag === "Missing") return SETTLED;
  const pending = decodePendingSwitch(stored.value);
  if (pending._tag === "None") {
    await store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
    return SETTLED;
  }
  if (!(await stopBeacon()))
    return { _tag: "Unavailable", cause: "the beacon did not stop" };
  const active = await read(NOSTR_NSEC_STORAGE_KEY);
  if (active._tag === "Unavailable") return active;
  const nsec = active._tag === "Found" ? active.value : null;
  const { from, to } = pending.value;
  if (nsec === to.nsec) {
    await writeDeviceIdentity(store, kv, to);
    reportAppLog({
      tag: "identitySwitch.pendingFinished",
      summary:
        "A switch stopped after the new identity was stored; the device finishes it",
      payload: {},
    });
    const identity = syncedWriteOf(to);
    return identity === null ? SETTLED : { _tag: "Finished", identity };
  }
  if (nsec === from.nsec) {
    await writeDeviceIdentity(store, kv, from);
    await store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
    reportAppLog({
      tag: "identitySwitch.pendingUndone",
      summary:
        "A switch stopped before the new identity was stored; the device stays on the old one",
      payload: {},
    });
    return SETTLED;
  }
  await store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
  reportAppLog({
    tag: "identitySwitch.pendingStale",
    summary:
      "A switch record names neither identity the device runs on; it is forgotten and no key changes",
    payload: {},
  });
  return SETTLED;
};

/** Writes the synced row of a switch `resolvePendingIdentitySwitch` finished, then forgets the switch. */
export const syncPendingIdentitySwitch = async (
  store: SecretStore,
  identity: SyncedIdentityWrite,
  sync: (identity: SyncedIdentityWrite) => Promise<boolean>,
): Promise<boolean> => {
  if (!(await sync(identity))) return false;
  await store.remove(IDENTITY_SWITCH_PENDING_STORAGE_KEY);
  return true;
};
