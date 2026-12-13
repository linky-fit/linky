import * as Linkstr from "@linky-fit/linkstr";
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
import * as K from "@linky-fit/linky-core/utils/constants";
import { Schema } from "effect";

export const IDENTITY_SWITCH_PENDING_STORAGE_KEY =
  "linky.nostr_identity_switch_pending";
const PEND = IDENTITY_SWITCH_PENDING_STORAGE_KEY;
const NSEC = K.NOSTR_NSEC_STORAGE_KEY;
const ATT = K.NOSTR_ATTACHED_NSEC_STORAGE_KEY;
const SRC = K.NOSTR_IDENTITY_SOURCE_STORAGE_KEY;
const TS = K.NOSTR_IDENTITY_SWITCHED_AT_SEC_STORAGE_KEY;

export interface StoredIdentitySwitch {
  readonly nsec: string;
  readonly source: NostrIdentitySource;
  readonly switchedAtSec: number | null;
  readonly attach: string | null;
}
export interface SyncedIdentityWrite {
  readonly nsec: string;
  readonly npub: string;
  readonly source: NostrIdentitySource;
  readonly switchedAtSec: number | null;
}
export type PendingIdentitySwitch =
  | { readonly _tag: "Settled" }
  | { readonly _tag: "Finished"; readonly identity: SyncedIdentityWrite }
  | { readonly _tag: "Unavailable"; readonly cause: string };

const DeviceId = Schema.Struct({
  nsec: Schema.String,
  attached: Schema.NullOr(Schema.String),
  source: Schema.NullOr(Schema.String),
  switchedAt: Schema.NullOr(Schema.String),
});
type DeviceId = typeof DeviceId.Type;
const PendingSwitch = Schema.Struct({ from: DeviceId, to: DeviceId });
const decodePending = Schema.decodeUnknownOption(
  Schema.fromJsonString(PendingSwitch),
);
const SETTLED: PendingIdentitySwitch = { _tag: "Settled" };
const log = (tag: string, summary: string) =>
  reportAppLog({ tag, summary, payload: {} });

const writeSecret = async (store: SecretStore, key: string, v: string) => {
  await store.writeSet({ [key]: v });
  if ((await store.read(key)) !== v) throw new SecretsNotSaved([key]);
};
const writeAttached = async (store: SecretStore, v: string | null) => {
  if ((await store.read(ATT)) === v) return;
  if (v === null) await store.remove(ATT);
  else await writeSecret(store, ATT, v);
};
const writeKv = (kv: KeyValuePort, key: string, v: string | null) => {
  if (kv.getItem(key) === v) return;
  if (v === null) kv.removeItem(key);
  else if (!kv.trySetItem(key, v)) throw new SecretsNotSaved([key]);
};
const writeDevice = async (
  store: SecretStore,
  kv: KeyValuePort,
  id: DeviceId,
) => {
  if ((await store.read(NSEC)) !== id.nsec)
    await writeSecret(store, NSEC, id.nsec);
  await writeAttached(store, id.attached);
  writeKv(kv, SRC, id.source);
  writeKv(kv, TS, id.switchedAt);
};

const syncedOf = (id: DeviceId): SyncedIdentityWrite | null => {
  const sk = Linkstr.decodeNsec(id.nsec);
  if (sk === null) return null;
  const ts = Number(id.switchedAt);
  return {
    nsec: id.nsec,
    npub: Linkstr.encodeNpub(Linkstr.derivePubkey(sk)),
    source: id.source === "custom" ? "custom" : "derived",
    switchedAtSec: Number.isFinite(ts) && ts > 0 ? ts : null,
  };
};

export const switchStoredIdentity = async (
  store: SecretStore,
  kv: KeyValuePort,
  next: StoredIdentitySwitch,
  sync: (id: SyncedIdentityWrite) => Promise<boolean>,
  pause: () => Promise<void> = async () => {},
): Promise<void> => {
  const prev = await store.read(NSEC);
  if (prev === null) throw new SecretsNotSaved([NSEC]);
  const from: DeviceId = {
    nsec: prev,
    attached: await store.read(ATT),
    source: kv.getItem(SRC),
    switchedAt: kv.getItem(TS),
  };
  const to: DeviceId = {
    nsec: next.nsec,
    attached: next.attach ?? from.attached,
    source: next.source,
    switchedAt:
      next.switchedAtSec !== null && next.switchedAtSec > 0
        ? String(next.switchedAtSec)
        : null,
  };
  const synced = syncedOf(to);
  if (synced === null) throw new SecretsNotSaved([NSEC]);
  await writeSecret(
    store,
    PEND,
    JSON.stringify(PendingSwitch.make({ from, to })),
  );
  try {
    await writeAttached(store, to.attached);
    writeKv(kv, SRC, to.source);
    writeKv(kv, TS, to.switchedAt);
    await pause();
    await writeSecret(store, NSEC, to.nsec);
  } catch (err) {
    await writeDevice(store, kv, from)
      .then(() => store.remove(PEND))
      .catch(() => {});
    throw err instanceof SecretsNotSaved ? err : new SecretsNotSaved([NSEC]);
  }
  await pause();
  if (await sync(synced)) await store.remove(PEND);
};

export const resolvePendingIdentitySwitch = async (
  read: (key: string) => Promise<SecretRead>,
  store: SecretStore,
  kv: KeyValuePort,
  stopBeacon: () => Promise<boolean>,
): Promise<PendingIdentitySwitch> => {
  const stored = await read(PEND);
  if (stored._tag === "Unavailable") return stored;
  if (stored._tag === "Missing") return SETTLED;
  const pending = decodePending(stored.value);
  if (pending._tag === "None") {
    await store.remove(PEND);
    return SETTLED;
  }
  if (!(await stopBeacon()))
    return { _tag: "Unavailable", cause: "the beacon did not stop" };
  const active = await read(NSEC);
  if (active._tag === "Unavailable") return active;
  const nsec = active._tag === "Found" ? active.value : null;
  const { from, to } = pending.value;
  if (nsec === to.nsec) {
    await writeDevice(store, kv, to);
    log(
      "identitySwitch.pendingFinished",
      "A switch stopped after the new identity was stored; the device finishes it",
    );
    const identity = syncedOf(to);
    return identity === null ? SETTLED : { _tag: "Finished", identity };
  }
  if (nsec === from.nsec) {
    await writeDevice(store, kv, from);
    await store.remove(PEND);
    log(
      "identitySwitch.pendingUndone",
      "A switch stopped before the new identity was stored; the device stays on the old one",
    );
    return SETTLED;
  }
  await store.remove(PEND);
  log(
    "identitySwitch.pendingStale",
    "A switch record names neither identity the device runs on; it is forgotten and no key changes",
  );
  return SETTLED;
};

export const syncPendingIdentitySwitch = async (
  store: SecretStore,
  identity: SyncedIdentityWrite,
  sync: (id: SyncedIdentityWrite) => Promise<boolean>,
): Promise<boolean> => {
  if (!(await sync(identity))) return false;
  await store.remove(PEND);
  return true;
};
