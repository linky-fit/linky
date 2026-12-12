import type { Pubkey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { reportAppLog } from "../inspector/appLog";
import type { BeaconState } from "./beaconCodec";
import type * as BP from "./beaconPort";
import * as BS from "./beaconSettings";
export interface NearbyContact {
  readonly pubkey: Pubkey;
  readonly contactId: ContactId;
  readonly state: BeaconState;
}
type Sight = {
  readonly pubkey: Pubkey;
  readonly state: BeaconState;
  readonly lastSeenMs: number;
};
type Peers = {
  readonly contactIdByPubkey: ReadonlyMap<Pubkey, ContactId>;
  readonly hidden: ReadonlySet<Pubkey>;
};
type Pending = { readonly pubkey: Pubkey; readonly atMs: number } | null;
const RANK: Record<BeaconState, number> = { buy: 0, sell: 0, nearby: 1 };
const TIMEOUT = 60_000;
export const NO_BEACON_PEERS: Peers = {
  contactIdByPubkey: new Map(),
  hidden: new Set(),
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keep = <A>(a: A, b: A): A => (eq(a, b) ? a : b);
const log = (
  tag: string,
  summary: string,
  payload: unknown,
  contact?: ContactId,
) =>
  reportAppLog({
    tag,
    summary,
    ...(contact ? { links: { contact } } : {}),
    payload,
  });
const nearbyFrom = (
  list: readonly Sight[],
  peers: Peers,
): readonly NearbyContact[] => {
  const byPk = new Map<Pubkey, Sight>();
  for (const s of list) {
    const p = byPk.get(s.pubkey);
    const state = p && p.state !== "nearby" ? p.state : s.state;
    const lastSeenMs = Math.max(p?.lastSeenMs ?? 0, s.lastSeenMs);
    byPk.set(s.pubkey, { pubkey: s.pubkey, state, lastSeenMs });
  }
  return [...byPk.values()]
    .flatMap((s) => {
      const contactId = peers.contactIdByPubkey.get(s.pubkey);
      return contactId && !peers.hidden.has(s.pubkey)
        ? [{ ...s, contactId }]
        : [];
    })
    .sort(
      (a, b) => RANK[a.state] - RANK[b.state] || b.lastSeenMs - a.lastSeenMs,
    )
    .map(({ pubkey, contactId, state }) => ({ pubkey, contactId, state }));
};
type Pushed = {
  identity: Pubkey | null;
  keys: string | null;
  trade: BS.BeaconTrade | null;
  started: boolean;
};
const emptyPushed = (): Pushed => ({
  identity: null,
  keys: null,
  trade: null,
  started: false,
});
export interface BeaconSnapshot {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly trade: BS.BeaconTrade;
  readonly introSeen: boolean;
  readonly permission: BP.BeaconPermissionState;
  readonly status: BP.NativeBeaconStatus;
  readonly keyCount: number;
  readonly nearbyContacts: readonly NearbyContact[];
  readonly nearbyIdentities: readonly Pubkey[];
  readonly pendingOpen: Pending;
}
export const makeBeaconStore = (port: BP.BeaconPort, kv: KeyValueStorage) => {
  let peers = NO_BEACON_PEERS;
  let cSight: readonly BP.NativeBeaconSighting[] = [];
  let iSight: readonly Sight[] = [];
  let keyTable: readonly BP.NativeBeaconKey[] | null = null;
  let idChanging = false;
  let ownPk: Pubkey | null = null;
  let pushed = emptyPushed();
  if (port.takeStoppedByUser()) BS.writeBeaconEnabled(kv, false);
  let snap: BeaconSnapshot = {
    supported: false,
    enabled: BS.readBeaconEnabled(kv),
    trade: BS.readBeaconTrade(kv),
    introSeen: BS.readBeaconIntroSeen(kv),
    permission: port.permissionState(),
    status: {
      running: false,
      bluetoothOn: true,
      advertising: false,
      error: null,
    },
    keyCount: 0,
    nearbyContacts: [],
    nearbyIdentities: [],
    pendingOpen: null,
  };
  const listeners = new Set<() => void>();
  const stopNative = (payload: Record<string, unknown>) => {
    port.stop();
    pushed = emptyPushed();
    log("beacon.stopped", "Beacon stopped", payload);
  };
  const reconcile = () => {
    const { supported, enabled, permission, trade } = snap;
    if (
      idChanging ||
      !supported ||
      !enabled ||
      permission !== "granted" ||
      !keyTable ||
      !ownPk
    ) {
      if (pushed.started) stopNative({ enabled, permission, supported });
      return;
    }
    if (ownPk !== pushed.identity) port.setIdentity((pushed.identity = ownPk));
    const keys = JSON.stringify(keyTable);
    const n = keyTable.length;
    if (keys !== pushed.keys) {
      port.setKeys(keyTable);
      pushed.keys = keys;
      log("beacon.keysPushed", `Beacon key table pushed for ${n} contacts`, {
        count: n,
      });
    }
    if (trade !== pushed.trade) port.setTrade((pushed.trade = trade));
    if (!pushed.started) {
      port.start();
      pushed.started = true;
      log("beacon.started", "Beacon started", { count: n, trade });
    }
  };
  const update = (patch: Partial<typeof snap> = {}) => {
    const nearby = nearbyFrom([...cSight, ...iSight], peers);
    const was = snap.nearbyContacts.map((c) => c.contactId);
    const is = nearby.map((c) => c.contactId);
    for (const id of is)
      if (!was.includes(id))
        log(
          "beacon.nearbySeen",
          "A contact's beacon came into range",
          { contactId: id },
          id,
        );
    for (const id of was)
      if (!is.includes(id))
        log(
          "beacon.nearbyExpired",
          "A contact's beacon was not received for two minutes",
          { contactId: id },
          id,
        );
    const ids = iSight
      .map((s) => s.pubkey)
      .filter((p) => !peers.contactIdByPubkey.has(p) && !peers.hidden.has(p));
    snap = {
      ...snap,
      keyCount: keyTable?.length ?? 0,
      nearbyContacts: keep(snap.nearbyContacts, nearby),
      nearbyIdentities: keep(snap.nearbyIdentities, ids),
      ...patch,
    };
    reconcile();
    for (const l of listeners) l();
  };
  const setPerm = (permission: BP.BeaconPermissionState) => {
    if (permission === snap.permission) return;
    log("beacon.permissionChanged", `Beacon permission is ${permission}`, {
      from: snap.permission,
      to: permission,
    });
    update({ permission });
  };
  const refreshBeaconPermission = () => setPerm(port.permissionState());
  port.onPermission(setPerm);
  port.onStatus((status) => {
    if (!eq(status, snap.status)) {
      const bt = status.bluetoothOn ? "on" : "off";
      const msg = status.running
        ? `Beacon running, Bluetooth ${bt}`
        : "Beacon service not running";
      log("beacon.statusChanged", msg, status);
    }
    if (
      !status.running &&
      status.error === null &&
      (port.takeStoppedByUser() || pushed.started)
    ) {
      pushed = emptyPushed();
      BS.writeBeaconEnabled(kv, false);
      return update({ status, enabled: false });
    }
    update({ status });
    if (!status.running && status.error !== null) pushed = emptyPushed();
  });
  port.onNearby((c) => {
    cSight = c;
    update();
  });
  port.onIdentities((pks) => {
    const lastSeenMs = Date.now();
    iSight = pks.map((pubkey) => ({ pubkey, state: "nearby", lastSeenMs }));
    update();
  });
  port.onOpenConversation((pubkey) =>
    update({ pendingOpen: { pubkey, atMs: Date.now() } }),
  );
  port.onForeground(() => {
    refreshBeaconPermission();
    reconcile();
  });
  return {
    getBeaconSnapshot: () => snap,
    subscribeBeacon: (l: () => void) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    stopBeaconForIdentityChange: () => {
      idChanging = true;
      stopNative({ reason: "identityChange" });
    },
    abandonIdentityChange: () => {
      idChanging = false;
      BS.writeBeaconEnabled(kv, false);
      update({ enabled: false });
    },
    setBeaconEnabled: (enabled: boolean) => {
      BS.writeBeaconEnabled(kv, enabled);
      update({ enabled });
    },
    setBeaconTrade: (trade: BS.BeaconTrade) => {
      BS.writeBeaconTrade(kv, trade);
      log("beacon.tradeSet", `Beacon trade set to ${trade}`, { trade });
      update({ trade });
    },
    markBeaconIntroSeen: () => {
      BS.writeBeaconIntroSeen(kv);
      update({ introSeen: true });
    },
    setBeaconPeers: (c: {
      readonly supported: boolean;
      readonly peers: Peers;
      readonly ownPubkey: Pubkey | null;
    }) => {
      peers = c.peers;
      ownPk = c.ownPubkey;
      update({ supported: c.supported });
    },
    setBeaconKeyTable: (next: readonly BP.NativeBeaconKey[] | null) => {
      if (!eq(next, keyTable)) {
        keyTable = next;
        update();
      }
    },
    refreshBeaconPermission,
    requestBeaconPermissions: (): Promise<BP.BeaconPermissionState> =>
      new Promise((resolve) => {
        const done = (p: BP.BeaconPermissionState) => {
          clearTimeout(t);
          stop();
          resolve(p);
        };
        const t = setTimeout(() => done(snap.permission), TIMEOUT);
        const stop = port.onPermission(done);
        if (!port.requestPermissions()) done(snap.permission);
      }),
    clearBeaconIdentities: () => {
      iSight = [];
      update();
    },
    takeBeaconPendingOpen: (): Pubkey | null => {
      const p = snap.pendingOpen;
      if (!p) return null;
      update({ pendingOpen: null });
      return Date.now() - p.atMs <= TIMEOUT ? p.pubkey : null;
    },
    startIdentityScan: port.startIdentityScan,
    stopIdentityScan: port.stopIdentityScan,
  };
};
export type BeaconStore = ReturnType<typeof makeBeaconStore>;
