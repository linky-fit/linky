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

/** Who the app may show: contacts by pubkey, and pubkeys never shown (blocked, own). */
export interface BeaconPeers {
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

/** Contact-set and identity-set sightings of contacts, merged per pubkey; trades first, then the most recently seen. */
export const nearbyContactsFrom = (
  sightings: ReadonlyArray<Sighting>,
  peers: BeaconPeers,
): ReadonlyArray<NearbyContact> => {
  const byPubkey = new Map<Pubkey, Sighting>();
  for (const sighting of sightings) {
    const known = byPubkey.get(sighting.pubkey);
    byPubkey.set(sighting.pubkey, {
      pubkey: sighting.pubkey,
      state: known && known.state !== "nearby" ? known.state : sighting.state,
      lastSeenMs: Math.max(known?.lastSeenMs ?? 0, sighting.lastSeenMs),
    });
  }
  return [...byPubkey.values()]
    .flatMap((sighting) => {
      const contactId = peers.contactIdByPubkey.get(sighting.pubkey);
      return contactId && !peers.hidden.has(sighting.pubkey)
        ? [{ ...sighting, contactId }]
        : [];
    })
    .sort(
      (a, b) =>
        TRADE_RANK[a.state] - TRADE_RANK[b.state] ||
        b.lastSeenMs - a.lastSeenMs,
    )
    .map(({ pubkey, contactId, state }) => ({ pubkey, contactId, state }));
};

export const nearbyIdentitiesFrom = (
  identities: ReadonlyArray<Pubkey>,
  peers: BeaconPeers,
): ReadonlyArray<Pubkey> =>
  identities.filter(
    (pubkey) =>
      !peers.contactIdByPubkey.has(pubkey) && !peers.hidden.has(pubkey),
  );

const PENDING_OPEN_TTL_MS = 60_000;
const PERMISSION_TIMEOUT_MS = 60_000;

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

const reportNearbyChanges = (
  before: ReadonlyArray<NearbyContact>,
  after: ReadonlyArray<NearbyContact>,
): void => {
  const ids = (list: ReadonlyArray<NearbyContact>) =>
    list.map((contact) => contact.contactId);
  const [was, is] = [ids(before), ids(after)];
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
};

/** Keeps the previous list when equal, so selectors do not re-render on unrelated updates. */
const unlessEqual = <A>(previous: A, next: A): A =>
  JSON.stringify(previous) === JSON.stringify(next) ? previous : next;

export interface BeaconStore {
  readonly getBeaconSnapshot: () => BeaconSnapshot;
  readonly subscribeBeacon: (listener: () => void) => () => void;
  /** Before a restart that logs out or switches the identity: native outlives the page and would keep advertising this identity's keys. */
  readonly stopBeaconForIdentityChange: () => void;
  /** The identity change did not happen: the beacon stays off until the user switches it on again. */
  readonly abandonIdentityChange: () => void;
  readonly setBeaconEnabled: (enabled: boolean) => void;
  readonly setBeaconTrade: (trade: BeaconTrade) => void;
  readonly markBeaconIntroSeen: () => void;
  /** Set by the controller while the account is open. */
  readonly setBeaconPeers: (context: {
    readonly supported: boolean;
    readonly peers: BeaconPeers;
    readonly ownPubkey: Pubkey | null;
  }) => void;
  /** `null` until contacts were read, which keeps the service from starting with an empty table. */
  readonly setBeaconKeyTable: (
    next: ReadonlyArray<NativeBeaconKey> | null,
  ) => void;
  readonly refreshBeaconPermission: () => void;
  /** Resolves with the permission native reports after asking the user. */
  readonly requestBeaconPermissions: () => Promise<BeaconPermissionState>;
  readonly clearBeaconIdentities: () => void;
  /** The pubkey of a tapped trade notification, if it is recent enough to still open. */
  readonly takeBeaconPendingOpen: () => Pubkey | null;
  readonly startIdentityScan: () => void;
  readonly stopIdentityScan: () => void;
}

/**
 * The beacon's state for one app: the switch, the trade and the intro from
 * `kv`, and the native service reached through `port`, which it starts and
 * stops to match the switch, the permission and the key table.
 */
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
  /** What native last received from this store; reset when the service stops. */
  let pushed: {
    identity: Pubkey | null;
    keys: string | null;
    trade: BeaconTrade | null;
    started: boolean;
  } = { ...NOTHING_PUSHED };

  // The notification's Stop action ran while no page was listening.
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

  const getBeaconSnapshot = (): BeaconSnapshot => snapshot;

  const subscribeBeacon = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  const update = (patch: Partial<BeaconSnapshot>): void => {
    const nearbyContacts = nearbyContactsFrom(
      [...contactSightings, ...identitySightings],
      peers,
    );
    reportNearbyChanges(snapshot.nearbyContacts, nearbyContacts);
    snapshot = {
      ...snapshot,
      keyCount: keyTable?.length ?? 0,
      nearbyContacts: unlessEqual(snapshot.nearbyContacts, nearbyContacts),
      nearbyIdentities: unlessEqual(
        snapshot.nearbyIdentities,
        nearbyIdentitiesFrom(
          identitySightings.map((sighting) => sighting.pubkey),
          peers,
        ),
      ),
      ...patch,
    };
    reconcileNative();
    for (const listener of listeners) listener();
  };

  const stopNative = (payload: Record<string, unknown>): void => {
    port.stop();
    pushed = { ...NOTHING_PUSHED };
    reportAppLog({ tag: "beacon.stopped", summary: "Beacon stopped", payload });
  };

  const stopBeaconForIdentityChange = (): void => {
    identityChanging = true;
    stopNative({ reason: "identityChange" });
  };

  // Native may still report the stop it was asked for, which a restart here would read as the user's Stop.
  const abandonIdentityChange = (): void => {
    identityChanging = false;
    writeBeaconEnabled(kv, false);
    update({ enabled: false });
  };

  /** Brings the native service in line with the switch, the permission and the latest key table. */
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

  const setBeaconEnabled = (enabled: boolean): void => {
    writeBeaconEnabled(kv, enabled);
    update({ enabled });
  };

  const setBeaconTrade = (trade: BeaconTrade): void => {
    writeBeaconTrade(kv, trade);
    reportAppLog({
      tag: "beacon.tradeSet",
      summary: `Beacon trade set to ${trade}`,
      payload: { trade },
    });
    update({ trade });
  };

  const markBeaconIntroSeen = (): void => {
    writeBeaconIntroSeen(kv);
    update({ introSeen: true });
  };

  const setBeaconPeers: BeaconStore["setBeaconPeers"] = (context) => {
    peers = context.peers;
    ownPubkey = context.ownPubkey;
    update({ supported: context.supported });
  };

  const setBeaconKeyTable: BeaconStore["setBeaconKeyTable"] = (next) => {
    if (JSON.stringify(next) === JSON.stringify(keyTable)) return;
    keyTable = next;
    update({});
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

  const requestBeaconPermissions = (): Promise<BeaconPermissionState> =>
    new Promise((resolve) => {
      const finish = (permission: BeaconPermissionState) => {
        clearTimeout(timeout);
        stopListening();
        resolve(permission);
      };
      const timeout = setTimeout(
        () => finish(snapshot.permission),
        PERMISSION_TIMEOUT_MS,
      );
      const stopListening = port.onPermission(finish);
      if (!port.requestPermissions()) finish(snapshot.permission);
    });

  const clearBeaconIdentities = (): void => {
    identitySightings = [];
    update({});
  };

  const takeBeaconPendingOpen = (): Pubkey | null => {
    const pending = snapshot.pendingOpen;
    if (!pending) return null;
    update({ pendingOpen: null });
    return Date.now() - pending.atMs <= PENDING_OPEN_TTL_MS
      ? pending.pubkey
      : null;
  };

  const onStatus = (status: NativeBeaconStatus): void => {
    if (JSON.stringify(status) !== JSON.stringify(snapshot.status))
      reportAppLog({
        tag: "beacon.statusChanged",
        summary: status.running
          ? `Beacon running, Bluetooth ${status.bluetoothOn ? "on" : "off"}`
          : "Beacon service not running",
        payload: status,
      });
    // The notification's Stop action: off until the user turns the switch on again.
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
    // A failed start is retried on the next store change or return to the app rather than in a loop.
    if (!status.running && status.error !== null)
      pushed = { ...NOTHING_PUSHED };
  };

  port.onPermission(setPermission);
  port.onStatus(onStatus);
  port.onNearby((contacts) => {
    contactSightings = contacts;
    update({});
  });
  port.onIdentities((pubkeys) => {
    const atMs = Date.now();
    identitySightings = pubkeys.map((pubkey) => ({
      pubkey,
      state: "nearby",
      lastSeenMs: atMs,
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
    getBeaconSnapshot,
    subscribeBeacon,
    stopBeaconForIdentityChange,
    abandonIdentityChange,
    setBeaconEnabled,
    setBeaconTrade,
    markBeaconIntroSeen,
    setBeaconPeers,
    setBeaconKeyTable,
    refreshBeaconPermission,
    requestBeaconPermissions,
    clearBeaconIdentities,
    takeBeaconPendingOpen,
    startIdentityScan: port.startIdentityScan,
    stopIdentityScan: port.stopIdentityScan,
  };
};
