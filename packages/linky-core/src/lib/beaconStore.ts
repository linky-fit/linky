import type { Pubkey } from "@linky-fit/linkstr";
import type { ContactId } from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { reportAppLog } from "../inspector/appLog";
import type { BeaconState } from "./beaconCodec";
import type {
  BeaconPermissionState,
  BeaconPort,
  NativeBeaconKey,
  NativeBeaconSighting,
  NativeBeaconStatus,
} from "./beaconPort";
import {
  readBeaconEnabled,
  readBeaconIntroSeen,
  readBeaconTrade,
  writeBeaconEnabled,
  writeBeaconIntroSeen,
  writeBeaconTrade,
  type BeaconTrade,
} from "./beaconSettings";

export interface NearbyContact {
  readonly pubkey: Pubkey;
  readonly contactId: ContactId;
  readonly state: BeaconState;
}

interface Sighting {
  readonly pubkey: Pubkey;
  readonly state: BeaconState;
  readonly lastSeenMs: number;
}

interface BeaconPeers {
  readonly contactIdByPubkey: ReadonlyMap<Pubkey, ContactId>;
  readonly hidden: ReadonlySet<Pubkey>;
}

export interface BeaconSnapshot {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly trade: BeaconTrade;
  readonly introSeen: boolean;
  readonly permission: BeaconPermissionState;
  readonly status: NativeBeaconStatus;
  readonly keyCount: number;
  readonly nearbyContacts: ReadonlyArray<NearbyContact>;
  readonly nearbyIdentities: ReadonlyArray<Pubkey>;
  readonly pendingOpen: {
    readonly pubkey: Pubkey;
    readonly atMs: number;
  } | null;
}

const TRADE_RANK: Record<BeaconState, number> = { buy: 0, sell: 0, nearby: 1 };
const TIMEOUT_MS = 60_000;

export const NO_BEACON_PEERS: BeaconPeers = {
  contactIdByPubkey: new Map(),
  hidden: new Set(),
};

const NOTHING_PUSHED = {
  identity: null,
  keys: null,
  trade: null,
  started: false,
} as const;

const nearbyContactsFrom = (
  sightings: ReadonlyArray<Sighting>,
  peers: BeaconPeers,
): ReadonlyArray<NearbyContact> => {
  const byPubkey = new Map<Pubkey, Sighting>();
  for (const s of sightings) {
    const prev = byPubkey.get(s.pubkey);
    byPubkey.set(s.pubkey, {
      pubkey: s.pubkey,
      state: prev && prev.state !== "nearby" ? prev.state : s.state,
      lastSeenMs: Math.max(prev?.lastSeenMs ?? 0, s.lastSeenMs),
    });
  }
  return [...byPubkey.values()]
    .flatMap((s) => {
      const contactId = peers.contactIdByPubkey.get(s.pubkey);
      return contactId && !peers.hidden.has(s.pubkey)
        ? [{ ...s, contactId }]
        : [];
    })
    .sort(
      (a, b) =>
        TRADE_RANK[a.state] - TRADE_RANK[b.state] ||
        b.lastSeenMs - a.lastSeenMs,
    )
    .map(({ pubkey, contactId, state }) => ({ pubkey, contactId, state }));
};

const unlessEqual = <A>(prev: A, next: A): A =>
  JSON.stringify(prev) === JSON.stringify(next) ? prev : next;

export interface BeaconStore {
  readonly getBeaconSnapshot: () => BeaconSnapshot;
  readonly subscribeBeacon: (listener: () => void) => () => void;
  readonly stopBeaconForIdentityChange: () => void;
  readonly abandonIdentityChange: () => void;
  readonly setBeaconEnabled: (enabled: boolean) => void;
  readonly setBeaconTrade: (trade: BeaconTrade) => void;
  readonly markBeaconIntroSeen: () => void;
  readonly setBeaconPeers: (context: {
    readonly supported: boolean;
    readonly peers: BeaconPeers;
    readonly ownPubkey: Pubkey | null;
  }) => void;
  readonly setBeaconKeyTable: (
    next: ReadonlyArray<NativeBeaconKey> | null,
  ) => void;
  readonly refreshBeaconPermission: () => void;
  readonly requestBeaconPermissions: () => Promise<BeaconPermissionState>;
  readonly clearBeaconIdentities: () => void;
  readonly takeBeaconPendingOpen: () => Pubkey | null;
  readonly startIdentityScan: () => void;
  readonly stopIdentityScan: () => void;
}

export const makeBeaconStore = (
  port: BeaconPort,
  kv: KeyValueStorage,
): BeaconStore => {
  let peers = NO_BEACON_PEERS;
  let contactSightings: ReadonlyArray<NativeBeaconSighting> = [];
  let identitySightings: ReadonlyArray<Sighting> = [];
  let keyTable: ReadonlyArray<NativeBeaconKey> | null = null;
  let identityChanging = false;
  let ownPubkey: Pubkey | null = null;
  let pushed: {
    identity: Pubkey | null;
    keys: string | null;
    trade: BeaconTrade | null;
    started: boolean;
  } = { ...NOTHING_PUSHED };

  if (port.takeStoppedByUser()) writeBeaconEnabled(kv, false);

  let snapshot: BeaconSnapshot = {
    supported: false,
    enabled: readBeaconEnabled(kv),
    trade: readBeaconTrade(kv),
    introSeen: readBeaconIntroSeen(kv),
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

  const stopNative = (payload: Record<string, unknown>): void => {
    port.stop();
    pushed = { ...NOTHING_PUSHED };
    reportAppLog({ tag: "beacon.stopped", summary: "Beacon stopped", payload });
  };

  const reconcileNative = (): void => {
    const { supported, enabled, permission, trade } = snapshot;
    if (
      identityChanging ||
      !supported ||
      !enabled ||
      permission !== "granted" ||
      !keyTable ||
      !ownPubkey
    ) {
      if (pushed.started) stopNative({ enabled, permission, supported });
      return;
    }
    if (ownPubkey !== pushed.identity) {
      port.setIdentity(ownPubkey);
      pushed.identity = ownPubkey;
    }
    const keys = JSON.stringify(keyTable);
    if (keys !== pushed.keys) {
      port.setKeys(keyTable);
      pushed.keys = keys;
      reportAppLog({
        tag: "beacon.keysPushed",
        summary: `Beacon key table pushed for ${keyTable.length} contacts`,
        payload: { count: keyTable.length },
      });
    }
    if (trade !== pushed.trade) {
      port.setTrade(trade);
      pushed.trade = trade;
    }
    if (!pushed.started) {
      port.start();
      pushed.started = true;
      reportAppLog({
        tag: "beacon.started",
        summary: "Beacon started",
        payload: { count: keyTable.length, trade },
      });
    }
  };

  const update = (patch: Partial<BeaconSnapshot>): void => {
    const nearbyContacts = nearbyContactsFrom(
      [...contactSightings, ...identitySightings],
      peers,
    );
    const was = snapshot.nearbyContacts.map((c) => c.contactId);
    const is = nearbyContacts.map((c) => c.contactId);
    for (const contactId of is.filter((id) => !was.includes(id)))
      reportAppLog({
        tag: "beacon.nearbySeen",
        summary: "A contact's beacon came into range",
        links: { contact: contactId },
        payload: { contactId },
      });
    for (const contactId of was.filter((id) => !is.includes(id)))
      reportAppLog({
        tag: "beacon.nearbyExpired",
        summary: "A contact's beacon was not received for two minutes",
        links: { contact: contactId },
        payload: { contactId },
      });
    snapshot = {
      ...snapshot,
      keyCount: keyTable?.length ?? 0,
      nearbyContacts: unlessEqual(snapshot.nearbyContacts, nearbyContacts),
      nearbyIdentities: unlessEqual(
        snapshot.nearbyIdentities,
        identitySightings
          .map((s) => s.pubkey)
          .filter(
            (p) => !peers.contactIdByPubkey.has(p) && !peers.hidden.has(p),
          ),
      ),
      ...patch,
    };
    reconcileNative();
    for (const listener of listeners) listener();
  };

  const setPermission = (permission: BeaconPermissionState): void => {
    if (permission === snapshot.permission) return;
    reportAppLog({
      tag: "beacon.permissionChanged",
      summary: `Beacon permission is ${permission}`,
      payload: { from: snapshot.permission, to: permission },
    });
    update({ permission });
  };

  const refreshBeaconPermission = (): void =>
    setPermission(port.permissionState());

  port.onPermission(setPermission);
  port.onStatus((status) => {
    if (JSON.stringify(status) !== JSON.stringify(snapshot.status))
      reportAppLog({
        tag: "beacon.statusChanged",
        summary: status.running
          ? `Beacon running, Bluetooth ${status.bluetoothOn ? "on" : "off"}`
          : "Beacon service not running",
        payload: status,
      });
    if (
      !status.running &&
      status.error === null &&
      (port.takeStoppedByUser() || pushed.started)
    ) {
      pushed = { ...NOTHING_PUSHED };
      writeBeaconEnabled(kv, false);
      update({ status, enabled: false });
      return;
    }
    update({ status });
    if (!status.running && status.error !== null)
      pushed = { ...NOTHING_PUSHED };
  });
  port.onNearby((contacts) => {
    contactSightings = contacts;
    update({});
  });
  port.onIdentities((pubkeys) => {
    const lastSeenMs = Date.now();
    identitySightings = pubkeys.map((pubkey) => ({
      pubkey,
      state: "nearby",
      lastSeenMs,
    }));
    update({});
  });
  port.onOpenConversation((pubkey) =>
    update({ pendingOpen: { pubkey, atMs: Date.now() } }),
  );
  port.onForeground(() => {
    refreshBeaconPermission();
    reconcileNative();
  });

  return {
    getBeaconSnapshot: () => snapshot,
    subscribeBeacon: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    stopBeaconForIdentityChange: () => {
      identityChanging = true;
      stopNative({ reason: "identityChange" });
    },
    abandonIdentityChange: () => {
      identityChanging = false;
      writeBeaconEnabled(kv, false);
      update({ enabled: false });
    },
    setBeaconEnabled: (enabled) => {
      writeBeaconEnabled(kv, enabled);
      update({ enabled });
    },
    setBeaconTrade: (trade) => {
      writeBeaconTrade(kv, trade);
      reportAppLog({
        tag: "beacon.tradeSet",
        summary: `Beacon trade set to ${trade}`,
        payload: { trade },
      });
      update({ trade });
    },
    markBeaconIntroSeen: () => {
      writeBeaconIntroSeen(kv);
      update({ introSeen: true });
    },
    setBeaconPeers: (context) => {
      peers = context.peers;
      ownPubkey = context.ownPubkey;
      update({ supported: context.supported });
    },
    setBeaconKeyTable: (next) => {
      if (JSON.stringify(next) === JSON.stringify(keyTable)) return;
      keyTable = next;
      update({});
    },
    refreshBeaconPermission,
    requestBeaconPermissions: () =>
      new Promise((resolve) => {
        const finish = (permission: BeaconPermissionState) => {
          clearTimeout(timeout);
          stopListening();
          resolve(permission);
        };
        const timeout = setTimeout(
          () => finish(snapshot.permission),
          TIMEOUT_MS,
        );
        const stopListening = port.onPermission(finish);
        if (!port.requestPermissions()) finish(snapshot.permission);
      }),
    clearBeaconIdentities: () => {
      identitySightings = [];
      update({});
    },
    takeBeaconPendingOpen: () => {
      const pending = snapshot.pendingOpen;
      if (!pending) return null;
      update({ pendingOpen: null });
      return Date.now() - pending.atMs <= TIMEOUT_MS ? pending.pubkey : null;
    },
    startIdentityScan: port.startIdentityScan,
    stopIdentityScan: port.stopIdentityScan,
  };
};
