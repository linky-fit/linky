import { isLightningAddress } from "@linky-fit/linkshu";
import * as LSTR from "@linky-fit/linkstr";
import * as LS from "@linky-fit/linksync";
import type { ContactId, ListingRecord } from "@linky-fit/linksync";
import type { KeyValueStorage as KV } from "@linky-fit/linksync/evolu";
import { parseProfileGeneralStatus } from "@linky-fit/proxy-payment";
import { hkdf } from "@noble/hashes/hkdf.js";
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";
import { Exit, Option as O, Schema as S, Struct } from "effect";
import type { I18nKey, Lang, Translate } from "../i18n/index";
import { reportAppLog } from "../inspector";
import type { KeyValuePort as KVP } from "../platform";
import type * as ID from "../state/session";
import type { ContactsGuideState } from "../state/shell";
import * as U from "../utils";
import * as Chat from "./chat";
type Arr<T> = readonly T[];
type Pk = LSTR.Pubkey;
type OptStr = string | null | undefined;
const {
  readKvJson,
  writeKvJson,
  isDeletedContact,
  normalizeNpubIdentifier: normNpub,
  formatShortNpub,
  trimString: tr,
  isHttpUrl,
} = U;
export const BEACON_STATES = ["nearby", "buy", "sell"] as const;
export type BeaconState = (typeof BEACON_STATES)[number];
export const beaconEntry = (
  key: Uint8Array,
  slot: number,
  nonce: number,
  state: BeaconState,
) => {
  const msg = new Uint8Array(5);
  new DataView(msg.buffer).setUint32(0, slot);
  msg[4] = nonce;
  const h = hmac(sha256, key, msg);
  return Uint8Array.of(h[0], h[1], BEACON_STATES.indexOf(state) ^ h[2]);
};
export const encodeBeaconPacket = ({
  nonce,
  entries,
}: {
  readonly nonce: number;
  readonly entries: Arr<Uint8Array>;
}) => Uint8Array.of(1, nonce, ...entries.flatMap((e) => [...e]));
export const decodeBeaconPacket = (b: Uint8Array) => {
  if (b.length < 2 || b[0] !== 1 || (b.length - 2) % 3 !== 0) return null;
  const entries: Uint8Array[] = [];
  for (let i = 2; i < b.length; i += 3) entries.push(b.slice(i, i + 3));
  return { nonce: b[1], entries };
};
export const BEACON_KEYS_STORAGE_KEY = "linky.beacon.keys.v1";
const H64 = S.String.check(S.isPattern(/^[0-9a-f]{64}$/));
const KeyCache = S.NullOr(S.Struct({ owner: H64, keys: S.Record(H64, H64) }));
export const deriveBeaconKeyHex = (sk: LSTR.NostrSecretKey, peer: Pk) =>
  bytesToHex(
    hkdf(
      sha256,
      LSTR.deriveConversationKey(sk, peer),
      new Uint8Array(0),
      utf8ToBytes("linky-beacon-v1"),
      32,
    ),
  );
export const beaconKeysFor = (
  kv: KV,
  sk: LSTR.NostrSecretKey,
  peers: Arr<Pk>,
): ReadonlyMap<Pk, string> => {
  const owner = LSTR.derivePubkey(sk);
  const cached = readKvJson(kv, BEACON_KEYS_STORAGE_KEY, KeyCache, null);
  const known = new Map(
    cached?.owner === owner ? Object.entries(cached.keys) : [],
  );
  const keys = new Map(
    peers.map((p) => [p, known.get(p) ?? deriveBeaconKeyHex(sk, p)]),
  );
  const next = { owner, keys: Object.fromEntries(keys) };
  if (JSON.stringify(next) !== JSON.stringify(cached))
    writeKvJson(kv, BEACON_KEYS_STORAGE_KEY, next);
  return keys;
};
export interface BeaconContact {
  readonly id: ContactId;
  readonly pubkey: Pk;
  readonly name: string;
}
export const beaconContactsFrom = (
  rows: Arr<Pick<LS.ContactRecord, "id" | "npub" | "name" | "archivedAtSec">>,
  blocked: Arr<Pk>,
  own: Pk | null,
): Arr<BeaconContact> => {
  const hide = new Set(own ? [...blocked, own] : blocked);
  return rows.flatMap((r) => {
    if (isDeletedContact(r)) return [];
    const npub = normNpub(r.npub ?? "");
    const pubkey = npub ? LSTR.parsePubkey(npub) : null;
    return npub && pubkey && !hide.has(pubkey)
      ? [{ id: r.id, pubkey, name: r.name ?? formatShortNpub(npub) }]
      : [];
  });
};
export const beaconKeyTableFor = (
  kv: KV,
  sk: LSTR.NostrSecretKey,
  contacts: Arr<BeaconContact>,
  convs: Arr<LS.ConversationRecord>,
  msgs: Arr<Pick<LS.MessageRecord, "conversationId" | "createdAtSec">>,
): Arr<NativeBeaconKey> => {
  const byC = Chat.contactIdByConversationId(convs, contacts);
  const last = new Map<string, number>();
  for (const m of msgs) {
    const cid = m.conversationId ? byC.get(m.conversationId) : undefined;
    if (cid && m.createdAtSec)
      last.set(cid, Math.max(last.get(cid) ?? 0, m.createdAtSec));
  }
  const ord = [...contacts].sort(
    (a, b) => (last.get(b.id) ?? 0) - (last.get(a.id) ?? 0),
  );
  const keys = beaconKeysFor(
    kv,
    sk,
    ord.map((c) => c.pubkey),
  );
  return ord.flatMap((c, priority) => {
    const beaconKeyHex = keys.get(c.pubkey);
    return beaconKeyHex
      ? [{ pubkey: c.pubkey, beaconKeyHex, priority, name: c.name }]
      : [];
  });
};
export const BeaconPermissionState = S.Literals([
  "granted",
  "denied",
  "prompt",
  "unsupported",
]);
export type BeaconPermissionState = typeof BeaconPermissionState.Type;
export const NativeBeaconStatus = S.Struct({
  running: S.Boolean,
  bluetoothOn: S.Boolean,
  advertising: S.Boolean,
  error: S.NullOr(S.String),
});
export type NativeBeaconStatus = typeof NativeBeaconStatus.Type;
const NativeBeaconSighting = S.Struct({
  pubkey: LSTR.Pubkey,
  state: S.Literals(["nearby", "buy", "sell"]),
  lastSeenMs: S.Number,
});
export type NativeBeaconSighting = typeof NativeBeaconSighting.Type;
export interface NativeBeaconKey {
  readonly pubkey: Pk;
  readonly beaconKeyHex: string;
  readonly priority: number;
  readonly name: string;
}
export const BeaconPermissionEvent = S.Struct({ state: BeaconPermissionState });
export const BeaconNearbyEvent = S.Struct({
  contacts: S.Array(NativeBeaconSighting),
});
export const BeaconIdentitiesEvent = S.Struct({ pubkeys: S.Array(S.String) });
export const BeaconOpenConversationEvent = S.Struct({ pubkey: LSTR.Pubkey });
export const beaconIdentitiesOf = (pks: Arr<string>): Arr<Pk> =>
  [...new Set(pks.map((p) => p.toLowerCase()))].filter(LSTR.isPubkey);
type Unsub = () => void;
type On<T> = (l: (v: T) => void) => Unsub;
type BTrade = "buy" | "sell" | "none";
export interface BeaconPort {
  readonly permissionState: () => BeaconPermissionState;
  readonly takeStoppedByUser: () => boolean;
  readonly requestPermissions: () => boolean;
  readonly setIdentity: (pk: Pk) => void;
  readonly setKeys: (ks: Arr<NativeBeaconKey>) => void;
  readonly setTrade: (t: BTrade) => void;
  readonly start: () => void;
  readonly stop: () => void;
  readonly startIdentityScan: () => void;
  readonly stopIdentityScan: () => void;
  readonly onPermission: On<BeaconPermissionState>;
  readonly onStatus: On<NativeBeaconStatus>;
  readonly onNearby: On<Arr<NativeBeaconSighting>>;
  readonly onIdentities: On<Arr<Pk>>;
  readonly onOpenConversation: On<Pk>;
  readonly onForeground: (l: () => void) => Unsub;
}
const noop = () => {};
const unsub = () => noop;
export const noBeaconPort: BeaconPort = {
  permissionState: () => "unsupported",
  takeStoppedByUser: () => false,
  requestPermissions: () => false,
  setIdentity: noop,
  setKeys: noop,
  setTrade: noop,
  start: noop,
  stop: noop,
  startIdentityScan: noop,
  stopIdentityScan: noop,
  onPermission: unsub,
  onStatus: unsub,
  onNearby: unsub,
  onIdentities: unsub,
  onOpenConversation: unsub,
  onForeground: unsub,
};
const EN_KEY = "linky.beacon.enabled.v1";
const TR_KEY = "linky.beacon.trade.v1";
const IN_KEY = "linky.beacon.introSeen.v1";
const decTrade = S.decodeUnknownOption(S.Literals(["buy", "sell"]));
const setFlag = (kv: KV, k: string, on: boolean) =>
  on ? kv.setItem(k, "true") : kv.removeItem(k);
export const beaconTradeOfCashIntent = (c: LSTR.CashIntent | null): BTrade =>
  c === "offer" ? "buy" : c === "want" ? "sell" : "none";
type Nearby = {
  readonly pubkey: Pk;
  readonly contactId: ContactId;
  readonly state: BeaconState;
};
type Sight = {
  readonly pubkey: Pk;
  readonly state: BeaconState;
  readonly lastSeenMs: number;
};
type Peers = {
  readonly contactIdByPubkey: ReadonlyMap<Pk, ContactId>;
  readonly hidden: ReadonlySet<Pk>;
};
type Pending = { readonly pubkey: Pk; readonly atMs: number } | null;
const RANK: Record<BeaconState, number> = { buy: 0, sell: 0, nearby: 1 };
const TIMEOUT = 60_000;
export const NO_BEACON_PEERS: Peers = {
  contactIdByPubkey: new Map(),
  hidden: new Set(),
};
const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const keep = <A>(a: A, b: A) => (eq(a, b) ? a : b);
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
const nearbyFrom = (list: Arr<Sight>, peers: Peers): Arr<Nearby> => {
  const byPk = new Map<Pk, Sight>();
  for (const s of list) {
    const p = byPk.get(s.pubkey);
    byPk.set(s.pubkey, {
      pubkey: s.pubkey,
      state: p && p.state !== "nearby" ? p.state : s.state,
      lastSeenMs: Math.max(p?.lastSeenMs ?? 0, s.lastSeenMs),
    });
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
  identity: Pk | null;
  keys: string | null;
  trade: BTrade | null;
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
  readonly trade: BTrade;
  readonly introSeen: boolean;
  readonly permission: BeaconPermissionState;
  readonly status: NativeBeaconStatus;
  readonly keyCount: number;
  readonly nearbyContacts: Arr<Nearby>;
  readonly nearbyIdentities: Arr<Pk>;
  readonly pendingOpen: Pending;
}
export const makeBeaconStore = (port: BeaconPort, kv: KV) => {
  let peers = NO_BEACON_PEERS;
  let cSight: Arr<NativeBeaconSighting> = [];
  let iSight: Arr<Sight> = [];
  let keyTable: Arr<NativeBeaconKey> | null = null;
  let idChanging = false;
  let ownPk: Pk | null = null;
  let pushed = emptyPushed();
  if (port.takeStoppedByUser()) setFlag(kv, EN_KEY, false);
  let snap: BeaconSnapshot = {
    supported: false,
    enabled: kv.getItem(EN_KEY) === "true",
    trade: O.getOrElse(decTrade(kv.getItem(TR_KEY)), (): BTrade => "none"),
    introSeen: kv.getItem(IN_KEY) === "true",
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
  const setEn = (enabled: boolean) => {
    setFlag(kv, EN_KEY, enabled);
    update({ enabled });
  };
  const setPerm = (permission: BeaconPermissionState) => {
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
    if (!eq(status, snap.status))
      log(
        "beacon.statusChanged",
        status.running
          ? `Beacon running, Bluetooth ${status.bluetoothOn ? "on" : "off"}`
          : "Beacon service not running",
        status,
      );
    if (
      !status.running &&
      status.error === null &&
      (port.takeStoppedByUser() || pushed.started)
    ) {
      pushed = emptyPushed();
      setFlag(kv, EN_KEY, false);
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
      setEn(false);
    },
    setBeaconEnabled: setEn,
    setBeaconTrade: (trade: BTrade) => {
      if (trade === "none") kv.removeItem(TR_KEY);
      else kv.setItem(TR_KEY, trade);
      log("beacon.tradeSet", `Beacon trade set to ${trade}`, { trade });
      update({ trade });
    },
    markBeaconIntroSeen: () => {
      setFlag(kv, IN_KEY, true);
      update({ introSeen: true });
    },
    setBeaconPeers: (c: {
      readonly supported: boolean;
      readonly peers: Peers;
      readonly ownPubkey: Pk | null;
    }) => {
      peers = c.peers;
      ownPk = c.ownPubkey;
      update({ supported: c.supported });
    },
    setBeaconKeyTable: (next: Arr<NativeBeaconKey> | null) => {
      if (!eq(next, keyTable)) {
        keyTable = next;
        update();
      }
    },
    refreshBeaconPermission,
    requestBeaconPermissions: () =>
      new Promise<BeaconPermissionState>((resolve) => {
        const done = (p: BeaconPermissionState) => {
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
    takeBeaconPendingOpen: (): Pk | null => {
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
const mkey = (pk: string) => `linky.mute_list_merged.v1:${pk}`;
export const hasMergedMuteList = (kv: KVP, pk: string) =>
  kv.getItem(mkey(pk)) === "1";
export const recordMuteListMerged = (kv: KVP, pk: string) =>
  kv.setItem(mkey(pk), "1");
const toPk = (v: string): Pk | null => {
  const n = v.trim().toLowerCase();
  return LSTR.isPubkey(n) ? n : null;
};
const BLK_KEY = U.BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY;
export const readBlockList = (kv: KVP): Arr<Pk> => [
  ...new Set(
    readKvJson(kv, BLK_KEY, S.Array(S.String), []).flatMap(
      (e) => toPk(e) ?? [],
    ),
  ),
];
export const isBlockedPubkey = (kv: KVP, pk: string) => {
  const n = toPk(pk);
  return n !== null && readBlockList(kv).includes(n);
};
const blkListeners = new Set<() => void>();
export const subscribeBlockList = (kv: KVP, fn: () => void) => {
  blkListeners.add(fn);
  const stop = kv.onChangedElsewhere?.(BLK_KEY, fn) ?? noop;
  return () => {
    blkListeners.delete(fn);
    stop();
  };
};
export interface BlockChange {
  readonly blocked: boolean;
  readonly at: number;
  readonly pending?: boolean | undefined;
}
type Changes = ReadonlyMap<Pk, BlockChange>;
const CKEY = "linky.block_list_changes.v1";
const StoredCh = S.Record(
  S.String,
  S.Struct({
    blocked: S.Boolean,
    at: S.Number,
    pending: S.optional(S.Boolean),
  }),
);
export const readBlockChanges = (kv: KVP): Changes => {
  const m = new Map<Pk, BlockChange>();
  for (const [k, c] of Object.entries(readKvJson(kv, CKEY, StoredCh, {}))) {
    const pk = toPk(k);
    if (pk) m.set(pk, c);
  }
  for (const pk of readBlockList(kv))
    if (!m.has(pk)) m.set(pk, { blocked: true, at: 0 });
  return m;
};
const isBlk = (m: Changes, pk: Pk) => m.get(pk)?.blocked ?? false;
const writeBlk = (kv: KVP, m: Changes) => {
  writeKvJson(kv, CKEY, Object.fromEntries(m));
  const prev = kv.getItem(BLK_KEY);
  writeKvJson(
    kv,
    BLK_KEY,
    [...m.keys()].filter((pk) => isBlk(m, pk)),
  );
  if (kv.getItem(BLK_KEY) !== prev) for (const l of blkListeners) l();
};
const setBlk = (kv: KVP, pk: Pk, blocked: boolean) => {
  const m = new Map(readBlockChanges(kv));
  const prev = m.get(pk);
  if ((prev?.blocked ?? false) === blocked) return;
  m.set(pk, {
    blocked,
    at: Math.max(U.nowSeconds(), (prev?.at ?? 0) + 1),
    pending: true,
  });
  writeBlk(kv, m);
};
export const blockPubkey = (kv: KVP, pk: Pk) => setBlk(kv, pk, true);
export const unblockPubkey = (kv: KVP, pk: Pk) => setBlk(kv, pk, false);
const pubChanges = (rem: LSTR.FetchedMuteList): Changes => {
  const untimed = rem.changes.length === 0 ? rem.createdAt : 0;
  const m = new Map<Pk, BlockChange>();
  for (const c of rem.changes) {
    const listed = rem.pubkeys.includes(c.pubkey);
    m.set(
      c.pubkey,
      c.muted === listed
        ? { blocked: c.muted, at: c.at }
        : { blocked: listed, at: rem.createdAt },
    );
  }
  for (const pk of rem.pubkeys)
    if (!m.has(pk)) m.set(pk, { blocked: true, at: untimed });
  return m;
};
export const mergeMuteList = (
  local: Changes,
  remote: LSTR.FetchedMuteList | null,
) => {
  const pub: Changes = remote === null ? new Map() : pubChanges(remote);
  const changes = new Map(local);
  for (const [pk, c] of pub) {
    const mine = changes.get(pk);
    if (mine?.pending && mine.blocked && !c.blocked) {
      if (c.at >= mine.at) changes.set(pk, { ...mine, at: c.at + 1 });
      continue;
    }
    if (!mine || c.at > mine.at || (c.at === mine.at && c.blocked))
      changes.set(pk, c);
  }
  const blockList = [...changes.keys()].filter((pk) => isBlk(changes, pk));
  return {
    changes,
    blockList,
    added: blockList.filter((pk) => !isBlk(local, pk)),
    removed: [...local.keys()].filter(
      (pk) => isBlk(local, pk) && !isBlk(changes, pk),
    ),
    publish:
      remote === null
        ? changes.size > 0
        : [...changes].some(([pk, c]) => {
            const p = pub.get(pk);
            return !p || p.blocked !== c.blocked || p.at !== c.at;
          }),
  };
};
export const toMuteListChanges = (cs: Changes): Arr<LSTR.MuteListChange> =>
  [...cs].flatMap(([pubkey, c]) =>
    c.at > 0
      ? [
          new LSTR.MuteListChange({
            pubkey,
            muted: c.blocked,
            at: LSTR.UnixSeconds.make(c.at),
          }),
        ]
      : [],
  );
export const adoptMuteList = (kv: KVP, rem: LSTR.FetchedMuteList | null) => {
  const m = mergeMuteList(readBlockChanges(kv), rem);
  writeBlk(
    kv,
    m.publish
      ? m.changes
      : new Map(
          [...m.changes].map(([pk, { blocked, at }]) => [pk, { blocked, at }]),
        ),
  );
  return m;
};
export const toContactText = (v: OptStr) => {
  const t = (v ?? "").trim();
  return t.length > 0 && t.length <= 1000 ? t : null;
};
export const toContactTextFields = (c: {
  name?: OptStr;
  npub?: OptStr;
  lnAddress?: OptStr;
  groupName?: OptStr;
  groupNamesJson?: OptStr;
}) => ({
  name: toContactText(c.name),
  npub: toContactText(c.npub),
  lnAddress: toContactText(c.lnAddress),
  groupName: toContactText(c.groupName),
  groupNamesJson: toContactText(c.groupNamesJson),
});
const parsePk = U.boundedMemo(LSTR.parsePubkey, 2_000);
export const decodeNpubOnce = U.boundedMemo(LSTR.decodeNpub, 2_000);
export const normalizePubkeyHex = (v: OptStr) =>
  parsePk((v ?? "").trim().toLowerCase());
export const buildUnknownContactId = (pk: OptStr) => {
  const n = normalizePubkeyHex(pk);
  return n ? `${U.UNKNOWN_CONTACT_ID_PREFIX}${n}` : null;
};
export const isUnknownContactId = (id: OptStr) =>
  (id ?? "").trim().toLowerCase().startsWith(U.UNKNOWN_CONTACT_ID_PREFIX);
export const readUnknownContactIdPubkey = (id: OptStr) => {
  const n = (id ?? "").trim().toLowerCase();
  return n.startsWith(U.UNKNOWN_CONTACT_ID_PREFIX)
    ? normalizePubkeyHex(n.slice(U.UNKNOWN_CONTACT_ID_PREFIX.length))
    : null;
};
export const resolveNostrChatIdentity = async (
  nsec: string,
  c: U.ContactIdentityRowLike,
) => {
  const id = LSTR.identityFromNsec(nsec);
  if (!id) throw new Error("invalid nsec");
  const npub = normNpub(c.npub ?? "");
  const contactPubHex =
    normalizePubkeyHex(c.unknownPubkeyHex) ??
    (npub ? LSTR.parsePubkey(npub) : null);
  return contactPubHex
    ? { contactPubHex, myPubHex: id.pubkey, privBytes: id.secretKey }
    : null;
};
export const getContactPublicProfile = (
  npub: OptStr,
  meta: LSTR.ProfileMetadata | null | undefined,
) =>
  !normNpub(npub ?? "") || !meta
    ? { lnAddress: "", name: "" }
    : {
        lnAddress: (meta.lud16 ?? "").trim() || (meta.lud06 ?? "").trim(),
        name: U.getBestNostrName(meta) ?? "",
      };
export const resolveContactProfile = (
  c: U.ContactRowLike,
  meta: LSTR.ProfileMetadata | null | undefined,
) => {
  const npub = normNpub(c.npub ?? "");
  const sName = U.getContactName(c);
  const sLn = tr(c.lnAddress);
  if (!npub)
    return {
      hasLocalLnAddress: Boolean(sLn),
      hasLocalName: Boolean(sName),
      localLnAddress: sLn,
      localName: sName,
      lnAddress: "",
      name: "",
    };
  const hasLocalName = c.nameSetByUser === true;
  const hasLocalLnAddress = c.lnAddressSetByUser === true;
  const pub = getContactPublicProfile(npub, meta);
  return {
    hasLocalLnAddress,
    hasLocalName,
    localLnAddress: hasLocalLnAddress ? sLn : "",
    localName: hasLocalName ? sName : "",
    lnAddress: hasLocalLnAddress ? pub.lnAddress : pub.lnAddress || sLn,
    name: hasLocalName ? pub.name : pub.name || sName,
  };
};
export const getContactQueryPrefill = (q: string) => {
  const n = q.trim();
  return isLightningAddress(n)
    ? { lnAddress: U.stripLightningPrefix(n), name: "" }
    : { lnAddress: "", name: n };
};
export interface ContactsGuideVisit {
  readonly contactId: ContactId | null;
  readonly kind: string;
}
const ADVANCE = new Map(
  (
    "add_contact_1:contacts>profile=1 add_contact_2:profile>contacts=2 add_contact_3:contacts>contactNew=3 " +
    "topup_1:contacts>wallet=1 topup_2:wallet>topup=2 topup_3:topup>topupInvoice=3 " +
    "pay_1:contacts>chat=1 pay_2:chat>contactPay=2 message_1:contacts>chat=1 " +
    "linky_name_1:contacts>profile=1 linky_name_2:profile>profileEdit=2 " +
    "groups_1:contacts>chat=1 groups_2:chat>contactEdit=2 " +
    "proxy_payment_1:contacts>collaboration=1 beacon_1:contacts>collaboration=1 listings_1:contacts>collaboration=1 " +
    "proxy_payment_2:collaboration>proxyPayments=2 listings_2:collaboration>listings=2 listings_3:listings>listingNew=3 " +
    "beacon_2:collaboration>cash=2 backup_keys_1:contacts>settings=1 support_1:contacts>settings=1 " +
    "support_2:settings>settingsSupport=2 backup_keys_2:settings>settingsMasterKeys=2"
  )
    .split(" ")
    .map((e) => {
      const [id, rest] = e.split(":");
      const [pair, n] = rest!.split("=");
      const [from, to] = pair!.split(">");
      return [id!, [from!, to!, Number(n)] as const] as const;
    }),
);
const CONTACT_TASKS = new Set<U.ContactsGuideKey>(["groups", "message", "pay"]);
export const followContactsGuide = (i: {
  readonly beaconEnabled: boolean;
  readonly current: ContactsGuideVisit;
  readonly guide: ContactsGuideState;
  readonly prev: ContactsGuideVisit | null;
  readonly stepId: string;
  readonly taskDone: boolean;
}): { readonly step?: number | null; readonly targetContactId?: ContactId } => {
  const opened =
    CONTACT_TASKS.has(i.guide.task) &&
    i.prev?.kind === "contacts" &&
    i.current.kind === "chat"
      ? i.current.contactId
      : null;
  const adv = ADVANCE.get(i.stepId);
  const left = (k: string) => i.prev?.kind === k && i.current.kind !== k;
  const step =
    !i.guide.doneAtStart && i.taskDone
      ? null
      : adv
        ? i.prev?.kind === adv[0] && i.current.kind === adv[1]
          ? adv[2]
          : undefined
        : i.stepId === "add_contact_4" && left("contactNew")
          ? null
          : i.stepId === "groups_3" && left("contactEdit")
            ? 3
            : i.stepId === "beacon_3" && i.beaconEnabled && !i.guide.doneAtStart
              ? 3
              : undefined;
  return {
    ...(step === undefined ? {} : { step }),
    ...(opened ? { targetContactId: opened } : {}),
  };
};
export const contactsGuideDoneByTask = (f: {
  readonly cashuBalance: number;
  readonly hasBackedUpKeys: boolean;
  readonly hasLinkyName: boolean;
  readonly hasListings: boolean;
  readonly hasPaid: boolean;
  readonly hasSentMessage: boolean;
  readonly hasSupported: boolean;
}): Partial<Record<U.ContactsGuideKey, boolean>> => ({
  backup_keys: f.hasBackedUpKeys,
  linky_name: f.hasLinkyName,
  listings: f.hasListings,
  message: f.hasSentMessage,
  pay: f.hasPaid,
  support: f.hasSupported,
  topup: f.cashuBalance > 0,
});
type Base = {
  [K in I18nKey]: K extends `guide${infer R}Title`
    ? `guide${R}Body` extends I18nKey
      ? `guide${R}`
      : never
    : never;
}[I18nKey];
const s = <R extends string>(
  task: U.ContactsGuideKey,
  defs: Arr<readonly [string, Base, R, boolean?]>,
): Arr<{
  readonly bodyKey: I18nKey;
  readonly id: string;
  readonly route: R;
  readonly showsTarget: boolean;
  readonly target: string;
  readonly titleKey: I18nKey;
}> =>
  defs.map(([target, b, route, showsTarget = false], i) => ({
    id: `${task}_${i + 1}`,
    target,
    titleKey: `${b}Title`,
    bodyKey: `${b}Body`,
    route,
    showsTarget,
  }));
export const CONTACTS_GUIDE_STEPS = {
  add_contact: s("add_contact", [
    ["profile-qr-button", "guideAddContactStep1", "contacts"],
    ["profile-qr", "guideAddContactStep2", "profile"],
    ["contact-add-button", "guideAddContactStep3", "contacts"],
    ["scan-contact-button", "guideAddContactStep4", "contactNew"],
  ] as const),
  topup: s("topup", [
    ["open-wallet", "guideTopupStep1", "contacts"],
    ["wallet-topup", "guideTopupStep2", "wallet"],
    ["topup-show-invoice", "guideTopupStep3", "topup"],
    ["topup-invoice-qr", "guideTopupStep4", "topupInvoice"],
    ["chat-request", "guideTopupStep5", "chat", true],
  ] as const),
  pay: s("pay", [
    ["contact-card", "guidePayStep1", "contacts"],
    ["chat-pay", "guidePayStep2", "chat", true],
    ["pay-step3", "guidePayStep3", "contactPay", true],
    ["wallet-send", "guidePayStep4", "wallet"],
  ] as const),
  message: s("message", [
    ["contact-card", "guideMessageStep1", "contacts"],
    ["chat-input", "guideMessageStep2", "chat", true],
  ] as const),
  backup_keys: s("backup_keys", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-master-keys", "guideBackupKeysStep2", "settings"],
    ["copy-seed", "guideBackupKeysStep3", "settingsMasterKeys"],
  ] as const),
  linky_name: s("linky_name", [
    ["profile-qr-button", "guideLinkyNameStep1", "contacts"],
    ["profile-edit", "guideLinkyNameStep2", "profile"],
    ["profile-ln-address", "guideLinkyNameStep3", "profileEdit"],
  ] as const),
  groups: s("groups", [
    ["contact-card", "guideGroupsStep1", "contacts"],
    ["contact-edit", "guideGroupsStep2", "chat", true],
    ["contact-group", "guideGroupsStep3", "contactEdit", true],
    ["chat-input", "guideGroupsStep4", "chat", true],
  ] as const),
  proxy_payment: s("proxy_payment", [
    ["open-collaboration", "guideProxyPaymentStep1", "contacts"],
    ["collaboration-proxy", "guideProxyPaymentStep2", "collaboration"],
    ["proxy-scan", "guideProxyPaymentStep3", "proxyPayments"],
    ["proxy-earn", "guideProxyPaymentStep4", "proxyPayments"],
  ] as const),
  listings: s("listings", [
    ["open-collaboration", "guideListingsStep1", "contacts"],
    ["collaboration-listings", "guideListingsStep2", "collaboration"],
    ["listing-add", "guideListingsStep3", "listings"],
    ["listing-side", "guideListingsStep4", "listingNew"],
    ["listing-audience", "guideListingsStep5", "listingNew"],
  ] as const),
  beacon: s("beacon", [
    ["open-collaboration", "guideBeaconStep1", "contacts"],
    ["collaboration-cash", "guideBeaconStep2", "collaboration"],
    ["beacon-switch", "guideBeaconStep3", "cash"],
    ["cash-intent", "guideBeaconStep4", "cash"],
  ] as const),
  support: s("support", [
    ["open-menu", "guideBackupKeysStep1", "contacts"],
    ["open-support-linky", "guideSupportStep2", "settings"],
    ["support-submit", "guideSupportStep3", "settingsSupport"],
  ] as const),
};
export type ContactsGuideScreen =
  (typeof CONTACTS_GUIDE_STEPS)[U.ContactsGuideKey][number]["route"];
export const activeContactsGuideStep = (
  g: { readonly step: number; readonly task: U.ContactsGuideKey } | null,
) => {
  if (!g) return null;
  const list = CONTACTS_GUIDE_STEPS[g.task];
  const idx = Math.min(Math.max(g.step, 0), Math.max(list.length - 1, 0));
  return { idx, step: list[idx] ?? null, total: list.length };
};
const DOMAIN = U.DEFAULT_NIP05_DOMAIN;
const CS =
  "Alžběta Adéla Adriana Anežka Aneta Anna Barbora Beáta Bohdana Bohumila Břetislava Daniela Darina Denisa Diana Dominika Dorota Eliška Emma Eva Františka Gabriela Hana Helena Ilona Irena Ivana Jana Jarmila Jaroslava Jitka Johanka Julie Justýna Karolína Kateřina Klára Kristýna Laura Lenka Ludmila Lucie Magdaléna Markéta Martina Michaela Monika Natálie Nela Nikola Olga Pavla Petra Radka Renata Romana Růžena Sabina Simona Soňa Šárka Tereza Veronika Viktorie Vlasta Zdeňka Zuzana Adam Adrian Albert Aleš Alex Andrej Antonín Bohumír Daniel David Dominik Filip František Hynek Jakub Jan Jaroslav Jindřich Jirí Jonáš Josef Karel Kristián Lukáš Martin Matěj Mikuláš Milan Ondřej Patrik Pavel Petr Radek Robert Roman Stanislav Šimon Tomáš Václav Viktor Vojtěch Zdeněk".split(
    " ",
  );
const EN =
  "Alice Amelia Ava Bella Charlotte Chloe Daisy Ella Emily Emma Grace Hannah Isabella Isla Ivy Layla Lily Lucy Mia Nora Olivia Ruby Sophia Violet Willow Zoe Aaron Alexander Benjamin Callum Charlie Daniel Ethan Felix Finn George Harry Henry Isaac Jack James Leo Liam Lucas Max Michael Noah Oliver Oscar Samuel Theodore Thomas William".split(
    " ",
  );
const hash32 = (s: string) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1)
    h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
};
export const buildLoreleiAvatarUrl = (seed: string) =>
  `https://api.dicebear.com/9.x/lorelei/svg?${new URLSearchParams({ seed: seed.trim() || "linky", backgroundColor: "b6e3f4,c0aede,d1d4f9,ffd5dc,ffdfbf" })}`;
export const deriveDefaultLightningAddress = (npub: string) =>
  npub.trim() ? `${npub.trim()}@${DOMAIN}` : "";
export const parseDefaultLightningAddressNpub = (addr: string) => {
  const n = addr.trim();
  const sfx = `@${DOMAIN}`;
  return n.toLowerCase().endsWith(sfx)
    ? n.slice(0, -sfx.length).trim() || null
    : null;
};
export const omitSyntheticContactLightningAddress = (
  addr: string,
  npub: string,
) => {
  const n = addr.trim();
  const k = npub.trim().toLowerCase();
  return n && k && parseDefaultLightningAddressNpub(n)?.toLowerCase() === k
    ? ""
    : n;
};
export const deriveDefaultProfile = (npub: string, lang: Lang = "en") => {
  const n = npub.trim();
  const list = lang === "cs" ? CS : EN;
  return {
    name: (n ? list[hash32(n) % list.length] : list[0]) ?? "Linky",
    lnAddress: deriveDefaultLightningAddress(n),
    pictureUrl: buildLoreleiAvatarUrl(n),
  };
};
export const contactPictureUrl = (
  npub: OptStr,
  byNpub: Readonly<Record<string, OptStr>>,
) => (npub ? byNpub[npub] || buildLoreleiAvatarUrl(npub) : null);
export const isLinkyContact = (c: { readonly npub?: OptStr }) =>
  (c.npub ?? "").trim() === U.FEEDBACK_CONTACT_NPUB;
export type IdentityChangeMessageSource = "custom" | "derived";
const clampSec = (s: number) => Math.max(1, Math.trunc(s || 0));
export const buildIdentityChangeMessageContent = (a: {
  changedAtSec: number;
  source: IdentityChangeMessageSource;
}) => `[[linky:identity-change:${a.source}:${clampSec(a.changedAtSec)}]]`;
export const buildIdentityChangeMessageWrapId = (a: {
  changedAtSec: number;
  contactId: string;
  source: IdentityChangeMessageSource;
}) =>
  `system:identity-change:${a.source}:${clampSec(a.changedAtSec)}:${a.contactId.trim()}`;
export const parseIdentityChangeMessageContent = (
  c: string,
): { changedAtSec: number; source: IdentityChangeMessageSource } | null => {
  const m = /^\[\[linky:identity-change:(custom|derived):(\d+)\]\]$/.exec(
    c.trim(),
  );
  const sec = m ? Number(m[2]) : 0;
  return m && Number.isFinite(sec) && sec > 0
    ? {
        changedAtSec: Math.trunc(sec),
        source: m[1] === "custom" ? "custom" : "derived",
      }
    : null;
};
export const isIdentityChangeMessageContent = (c: string) =>
  parseIdentityChangeMessageContent(c) !== null;
export const checkIdentityForSwitch = async (p: {
  fetchProfile: (
    pk: Pk,
  ) => Promise<Exit.Exit<LSTR.ProfileFetchResult, unknown>>;
  lookupOwnedAddress: () => Promise<string | null>;
  npub: string;
  pubkey: Pk;
  target: ID.IdentitySwitchTarget;
}) => {
  const [exit, owned] = await Promise.all([
    p.fetchProfile(p.pubkey),
    p.lookupOwnedAddress().then(
      (address) => ({ address, failed: false }),
      () => ({ address: null, failed: true }),
    ),
  ]);
  const prof = Exit.isSuccess(exit) ? exit.value.profile : null;
  const check: ID.IdentityProfileCheck = Exit.isFailure(exit)
    ? { kind: "unchecked" }
    : prof
      ? { kind: "found", metadata: prof.metadata }
      : { kind: "none" };
  const boughtName = owned.failed
    ? "lookup-failed"
    : owned.address === null
      ? "none"
      : "found";
  reportAppLog({
    tag: "identitySwitch.profileChecked",
    summary: `Identity to switch to: profile ${check.kind}, bought name ${boughtName}`,
    links: { pubkey: p.pubkey },
    payload: { boughtName, profile: check.kind, target: p.target },
  });
  return {
    check,
    lightningAddress: owned.address ?? deriveDefaultLightningAddress(p.npub),
  };
};
export const profileForIdentitySwitch = (p: {
  lightningAddress: string;
  linkyProfile: LSTR.ProfileMetadata;
  nostrProfile: LSTR.ProfileMetadata | null;
  source: ID.IdentityProfileSource;
}) => {
  const np = p.nostrProfile;
  const shown = p.source === "nostr" && np ? np : p.linkyProfile;
  const extra = (np ?? p.linkyProfile).extraFields;
  const nip05 = U.getProfileNip05(p.lightningAddress, np?.nip05);
  const picture = np?.picture ?? shown.picture;
  const ownLud16 = np?.lud16?.trim();
  return new LSTR.ProfileMetadata({
    ...Struct.omit(shown, [
      "extraFields",
      "lud06",
      "lud16",
      "nip05",
      "picture",
    ]),
    ...(picture ? { picture } : {}),
    lud16: ownLud16 || p.lightningAddress,
    ...(ownLud16 && np?.lud06 ? { lud06: np.lud06 } : {}),
    ...(nip05 ? { nip05 } : {}),
    ...(extra ? { extraFields: extra } : {}),
  });
};
export const isLinkyAddress = (addr: OptStr) =>
  (addr ?? "").trim().toLowerCase().endsWith(`@${DOMAIN}`);
export const isLinkyProfile = (m: LSTR.ProfileMetadata) =>
  isLinkyAddress(m.lud16) || isLinkyAddress(m.lud06) || isLinkyAddress(m.nip05);
export const LISTING_SIDES = [
  "offer",
  "want",
] as const satisfies Arr<LSTR.ListingSide>;
const SAT = LSTR.LISTING_SAT_CURRENCY;
const BTC = "BTC";
const decL = S.decodeUnknownOption(LSTR.Listing);
const decJ = S.decodeUnknownOption(S.fromJsonString(S.Unknown));
export const encodeListingImage = S.encodeSync(
  S.fromJsonString(LSTR.PrivateImage),
);
export const listingOfRecord = (r: ListingRecord) => {
  const img = r.image === null ? O.none() : decJ(r.image);
  return O.getOrNull(
    decL({
      id: r.id,
      side: r.side,
      title: r.title,
      amount: r.amount,
      currency: r.currency,
      unit: r.unit,
      ...(r.priceByAgreement === true ? { priceByAgreement: true } : {}),
      ...(r.description === null ? {} : { description: r.description }),
      ...(O.isSome(img) ? { image: img.value } : {}),
    }),
  );
};
const byKey = (a: LSTR.SharedListing, b: LSTR.SharedListing) =>
  `${a.author}:${a.listing.id}`.localeCompare(`${b.author}:${b.listing.id}`);
export const listingsPublishFingerprint = (p: {
  readonly draft: LSTR.ListingsDraft;
  readonly relays: Arr<LSTR.RelayUrl>;
  readonly refreshPeriod: number;
}) => {
  const doc = p.draft.document;
  const draft = new LSTR.ListingsDraft({
    ...p.draft,
    recipients: [...p.draft.recipients].sort(),
    document: new LSTR.ListingsDocument({
      ...doc,
      ...(doc.passedOn ? { passedOn: [...doc.passedOn].sort(byKey) } : {}),
    }),
  });
  return JSON.stringify({
    draft: S.encodeSync(LSTR.ListingsDraft)(draft),
    relays: [...p.relays].sort(),
    refreshPeriod: p.refreshPeriod,
  });
};
const unitOf = (c: U.DisplayCurrency) =>
  c === "hidden"
    ? null
    : c === "btc"
      ? BTC
      : c === "sat"
        ? SAT
        : c.toUpperCase();
export const listingWireCurrency = (u: string) => (u === BTC ? SAT : u);
export const listingPriceUnits = (al: Arr<U.DisplayCurrency>): Arr<string> => {
  const us = U.DISPLAY_CURRENCIES.flatMap((c) => {
    const u = unitOf(c);
    return al.includes(c) && u !== null ? [u] : [];
  });
  return us.length ? us : [SAT];
};
export const defaultListingUnit = (c: U.DisplayCurrency, us: Arr<string>) => {
  const u = unitOf(c);
  return u !== null && us.includes(u) ? u : (us[0] ?? SAT);
};
const satsToBtc = (s: string) => {
  const d = s.padStart(9, "0");
  const f = d.slice(-8).replace(/0+$/, "");
  return f ? `${d.slice(0, -8)}.${f}` : d.slice(0, -8);
};
export const listingPriceInput = (
  amount: string,
  cur: string,
  us: Arr<string>,
) =>
  cur === SAT && !us.includes(SAT) && us.includes(BTC)
    ? { amount: satsToBtc(amount), unit: BTC }
    : { amount, unit: cur };
export const listingCurrencyLabel = (cur: string, lang: string) => {
  if (cur === SAT) return U.getDisplayUnitLabel("sat", lang);
  if (cur === BTC) return U.getDisplayUnitLabel("btc", lang);
  const d = U.parseDisplayCurrency(cur);
  return d !== null && U.isFiatDisplayCurrency(d)
    ? U.getDisplayUnitLabel(d, lang)
    : cur;
};
export const listingFractionDigits = (c: string) =>
  c === SAT ? 0 : c === BTC ? 8 : 2;
export const filterListingAmountInput = (inp: string, cur: string) => {
  const max = listingFractionDigits(cur);
  let out = "";
  let frac: number | null = null;
  for (const ch of inp) {
    if (/\d/.test(ch)) {
      if (frac === null || frac < max) {
        out += ch;
        if (frac !== null) frac += 1;
      }
    } else if (ch === "." || ch === ",") {
      if (frac !== null || max === 0) break;
      out += ch;
      frac = 0;
    }
  }
  return out;
};
export const normalizeListingAmount = (inp: string, cur: string) => {
  const t = inp
    .trim()
    .replace(",", ".")
    .replace(/\s+/g, "")
    .replace(/^0+(?=\d)/, "");
  if (cur === BTC) {
    const m = /^(\d{1,4})(?:\.(\d{1,8}))?$/.exec(t);
    return m
      ? String(Number(m[1]) * 1e8 + Number((m[2] ?? "").padEnd(8, "0")))
      : null;
  }
  return (cur === SAT ? /^\d{1,12}$/ : /^\d{1,12}(\.\d{1,2})?$/).test(t)
    ? t
    : null;
};
const fmts = new Map<string, Intl.NumberFormat>();
const fmtCur = (amt: string, cur: string, lang: string) => {
  const d = amt.includes(".") ? 2 : 0;
  const k = `${lang}:${d}`;
  let f = fmts.get(k);
  if (!f)
    fmts.set(
      k,
      (f = new Intl.NumberFormat(lang, {
        minimumFractionDigits: d,
        maximumFractionDigits: d,
      })),
    );
  return `${f.format(Number(amt))} ${listingCurrencyLabel(cur, lang)}`;
};
export const listingPriceFollowsDisplayUnit = (
  l: Pick<LSTR.Listing, "amount" | "currency" | "priceByAgreement">,
) => {
  if (LSTR.listingPriceKind(l) !== "amount") return false;
  if (l.currency === SAT) return true;
  const c = U.parseDisplayCurrency(l.currency);
  return c !== null && U.isFiatDisplayCurrency(c);
};
export const formatListingPrice = (
  l: Pick<LSTR.Listing, "amount" | "currency" | "priceByAgreement">,
  opts: U.DisplayAmountOptions,
  t: Translate,
) => {
  const kind = LSTR.listingPriceKind(l);
  if (kind === "free") return t("listingPriceFree");
  if (kind === "by-agreement") return t("listingPriceByAgreement");
  const c = l.currency === SAT ? "sat" : U.parseDisplayCurrency(l.currency);
  if (c === "sat") return U.formatDisplayAmountText(Number(l.amount), opts);
  if (
    !c ||
    !U.isFiatDisplayCurrency(c) ||
    c === opts.displayCurrency ||
    !opts.fiatRates
  )
    return fmtCur(l.amount, l.currency, opts.lang ?? "en");
  const txt = U.formatDisplayAmountText(
    U.convertFiatToSat(Number(l.amount), c, opts.fiatRates),
    opts,
  );
  return txt.startsWith("~") || opts.displayCurrency === "hidden"
    ? txt
    : `~${txt}`;
};
export type ListingAudience =
  | { readonly kind: "contacts" }
  | { readonly kind: "network" }
  | { readonly kind: "group"; readonly group: string };
export const LISTING_AUDIENCE_KINDS = ["network", "contacts", "group"] as const;
const StoredAud = S.fromJsonString(
  S.Union([
    S.Struct({ kind: S.Literal("network") }),
    S.Struct({
      kind: S.Literal("group"),
      group: S.Trimmed.check(S.isNonEmpty()),
    }),
  ]),
);
const decAud = S.decodeUnknownOption(StoredAud);
const encAud = S.encodeSync(StoredAud);
export const listingAudienceOfRecord = (
  r: Pick<LS.ListingRecord, "audience">,
): ListingAudience | null =>
  r.audience === null ? { kind: "contacts" } : O.getOrNull(decAud(r.audience));
export const listingAudienceColumn = (a: ListingAudience) =>
  a.kind === "contacts" ? null : encAud(a);
export const contactGroupLabel = (
  g: string,
  counts: ReadonlyMap<string, number>,
) => `${g} (${counts.get(g) ?? 0})`;
export const listingAudienceLabel = (
  a: ListingAudience | null,
  t: Translate,
  counts: ReadonlyMap<string, number>,
) =>
  a === null
    ? t("listingAudienceNobody")
    : a.kind === "group"
      ? contactGroupLabel(a.group, counts)
      : t(
          a.kind === "network"
            ? "listingAudienceNetwork"
            : "listingAudienceContacts",
        );
export interface ListingsRecipient {
  readonly pubkey: Pk;
  readonly groups: Arr<string>;
}
export const listingsRecipients = (
  rows: Arr<
    Pick<
      LS.ContactRecord,
      "npub" | "groupName" | "groupNamesJson" | "archivedAtSec"
    >
  >,
  blocked: Arr<string>,
  own: Pk | null,
): Arr<ListingsRecipient> => {
  const excl = new Set<string>(own ? [...blocked, own] : blocked);
  const byPk = new Map<Pk, Set<string>>();
  for (const r of rows) {
    if (isDeletedContact(r)) continue;
    const npub = normNpub(r.npub ?? "");
    const pk = npub ? LSTR.parsePubkey(npub) : null;
    if (!pk || excl.has(pk)) continue;
    const gs = byPk.get(pk) ?? new Set<string>();
    for (const g of U.getContactGroups(r)) gs.add(g);
    byPk.set(pk, gs);
  }
  return [...byPk.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([pubkey, gs]) => ({ pubkey, groups: [...gs].sort() }));
};
export const buildListingsDraft = (p: {
  readonly records: Arr<LS.ListingRecord>;
  readonly cash: LSTR.CashIntent | null;
  readonly proxyPaymentCurrencies: Arr<LSTR.ProxyPaymentCurrency> | null;
  readonly recipients: Arr<ListingsRecipient>;
  readonly peerDocuments: Readonly<
    Record<Pk, { document: LSTR.ListingsDocument; updatedAt: number }>
  >;
  readonly passOn: boolean;
  readonly hidden: ReadonlySet<string>;
}) => {
  const everyone: LSTR.Listing[] = [];
  const byGroup = new Map<string, LSTR.Listing[]>();
  for (const r of [...p.records].sort(
    (a, b) => a.createdAtSec - b.createdAtSec,
  )) {
    if (r.pausedAtSec !== null) continue;
    const l = listingOfRecord(r);
    const a = listingAudienceOfRecord(r);
    if (!l || !a) continue;
    if (a.kind === "group")
      byGroup.set(a.group, [...(byGroup.get(a.group) ?? []), l]);
    else
      everyone.push(
        a.kind === "network" ? new LSTR.Listing({ ...l, reach: "network" }) : l,
      );
  }
  const queues = p.passOn
    ? p.recipients
        .flatMap(({ pubkey }) =>
          p.peerDocuments[pubkey]
            ? [{ pubkey, ...p.peerDocuments[pubkey] }]
            : [],
        )
        .sort(
          (a, b) =>
            b.updatedAt - a.updatedAt || a.pubkey.localeCompare(b.pubkey),
        )
        .map(({ pubkey, document }) =>
          document.listings
            .filter(
              (l) =>
                l.reach === "network" &&
                !p.hidden.has(LS.listingKey(pubkey, l.id)),
            )
            .reverse()
            .map(
              (listing) => new LSTR.SharedListing({ author: pubkey, listing }),
            ),
        )
    : [];
  const passedOn = Array.from(
    { length: Math.max(0, ...queues.map((q) => q.length)) },
    (_, i) => queues.flatMap((q) => q[i] ?? []),
  ).flat();
  const audiences = [...byGroup.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([g, listings]) => {
      const mem = p.recipients
        .filter((r) => r.groups.includes(g))
        .map((r) => r.pubkey);
      return mem.length
        ? [new LSTR.ListingsAudience({ listings, recipients: mem })]
        : [];
    });
  return new LSTR.ListingsDraft({
    document: new LSTR.ListingsDocument({
      cash: p.cash,
      listings: everyone,
      ...(passedOn.length ? { passedOn } : {}),
      ...(p.proxyPaymentCurrencies === null
        ? {}
        : { proxyPaymentCurrencies: p.proxyPaymentCurrencies }),
    }),
    recipients: p.recipients.map((r) => r.pubkey),
    audiences,
  });
};
export interface ListingSource {
  readonly pubkey: Pk;
  readonly name: string;
  readonly pictureUrl: string | null;
  readonly updatedAt: number;
  readonly document: LSTR.ListingsDocument;
  readonly reachesReader: boolean;
}
type PeerEntry = {
  readonly author: Pk;
  readonly listing: LSTR.Listing;
  readonly via: Arr<ListingSource>;
};
export const peerListingEntries = (
  sources: Arr<ListingSource>,
  own: Pk | null,
  blocked: ReadonlySet<string>,
): Arr<PeerEntry> => {
  const direct: PeerEntry[] = [];
  const authors = new Set<Pk>();
  for (const s of sources) {
    if (s.reachesReader) authors.add(s.pubkey);
    for (const listing of s.document.listings)
      direct.push({ author: s.pubkey, listing, via: [] });
  }
  const passed = new Map<
    string,
    { listing: LSTR.Listing; author: Pk; via: ListingSource[] }
  >();
  for (const s of [...sources].sort((a, b) => b.updatedAt - a.updatedAt))
    for (const { author, listing } of s.document.passedOn ?? []) {
      if (author === own || blocked.has(author) || authors.has(author))
        continue;
      const k = `${author}:${listing.id}`;
      const e = passed.get(k);
      if (e) {
        if (!e.via.includes(s)) e.via.push(s);
      } else passed.set(k, { author, listing, via: [s] });
    }
  return [...direct, ...passed.values()];
};
export const partitionPeerListings = <E extends PeerEntry>(
  entries: Arr<E>,
  hidden: ReadonlySet<string>,
  pinned: ReadonlySet<string>,
) => {
  const out: { pinned: E[]; offered: E[]; wanted: E[]; hidden: E[] } = {
    pinned: [],
    offered: [],
    wanted: [],
    hidden: [],
  };
  for (const e of entries) {
    const k = LS.listingKey(e.author, e.listing.id);
    (hidden.has(k)
      ? out.hidden
      : pinned.has(k)
        ? out.pinned
        : e.listing.side === "offer"
          ? out.offered
          : out.wanted
    ).push(e);
  }
  return out;
};
export {
  buildProfileGeneralStatus,
  parseProfileGeneralStatus,
  PROFILE_STATUS_CURRENCIES,
  type ProfileStatusCurrency,
} from "@linky-fit/proxy-payment";
const PREFIX = "status:";
export const formatDisplayGeneralStatus = ({
  status,
  currencies,
  providesLabel,
}: {
  status: OptStr;
  currencies: Arr<string>;
  providesLabel: string;
}) => {
  const { text } = parseProfileGeneralStatus(status);
  const prov = currencies.length
    ? `${providesLabel} ${currencies.join(", ")}`
    : "";
  return text && prov ? `${text} - ${prov}` : text || prov || null;
};
export const buildStatusFilterValue = (c: string) =>
  `${PREFIX}${c.trim().toUpperCase()}`;
export const isStatusFilterValue = (v: OptStr) => (v ?? "").startsWith(PREFIX);
export const parseStatusFilterValue = (v: OptStr) =>
  isStatusFilterValue(v) ? (v ?? "").slice(PREFIX.length).trim() || null : null;
const PFX_P = "linky_nostr_profile_v2:";
const PFX_S = "linky_nostr_status_v2:";
const CP = S.NullOr(
  S.Struct({ metadata: LSTR.ProfileMetadata, updatedAt: S.Number }),
);
const CS_CACHE = S.NullOr(S.Struct({ content: S.String, updatedAt: S.Number }));
export const loadCachedProfile = (kv: KV, npub: string) =>
  readKvJson(kv, PFX_P + npub, CP, null);
export const saveCachedProfile = (
  kv: KV,
  npub: string,
  metadata: LSTR.ProfileMetadata,
  updatedAt: number,
) => writeKvJson(kv, PFX_P + npub, { metadata, updatedAt });
export const loadCachedStatus = (kv: KV, npub: string) =>
  readKvJson(kv, PFX_S + npub, CS_CACHE, null);
export const saveCachedStatus = (
  kv: KV,
  npub: string,
  content: string,
  updatedAt: number,
) => writeKvJson(kv, PFX_S + npub, { content, updatedAt });
const isDataImg = (v: string) => {
  try {
    const u = new URL(v);
    return (
      u.protocol === "data:" &&
      /^image\/(?:jpeg|jpg|png|webp|gif);base64,/i.test(u.pathname)
    );
  } catch {
    return false;
  }
};
export const isDisplayableProfilePictureUrl = (v: unknown): v is string =>
  typeof v === "string" &&
  Boolean(v.trim()) &&
  (isHttpUrl(v.trim()) || isDataImg(v.trim()));
export const getProfilePictureUrl = (
  m: LSTR.ProfileMetadata | null | undefined,
) => (isDisplayableProfilePictureUrl(m?.picture) ? m.picture.trim() : null);
export interface AvatarCache {
  readonly cache: (npub: string, url: string) => Promise<string | null>;
  readonly load: (npub: string) => Promise<string | null>;
  readonly delete: (npub: string) => Promise<void>;
}
export const makeProfilePictureUpload =
  (blossom: Chat.BlossomServer) =>
  async (picture: string, nsec: string): Promise<string> => {
    const val = picture.trim();
    if (!val || isHttpUrl(val)) return val;
    const m = /^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/.exec(val);
    const bytes = m ? U.decodeBase64Url(m[2]!) : null;
    if (!m || !bytes?.byteLength) throw new Error("profile-picture-invalid");
    const secretKey = LSTR.decodeNsec(nsec);
    if (!secretKey) throw new Error("profile-picture-auth-failed");
    const hash = bytesToHex(sha256(bytes));
    const picLog = (tag: string, summary: string, payload: unknown) =>
      reportAppLog({ tag, summary, links: { blob: hash }, payload });
    picLog("profile.pictureUploadStarted", "Uploading public profile photo", {
      size: bytes.byteLength,
    });
    try {
      const { url } = await Chat.putBlossomBlob({
        blossom,
        body: new Uint8Array(bytes).buffer,
        contentType: m[1]!,
        directHeaders: { "X-SHA-256": hash },
        hash,
        proxyHeaders: {
          "Content-Type": "application/octet-stream",
          "X-Blob-Type": m[1]!,
        },
        secretKey,
      });
      if (!url.startsWith("https://") || !isHttpUrl(url))
        throw new Error("upload-invalid-url");
      picLog("profile.pictureUploaded", "Public profile photo uploaded", {
        url,
      });
      return url;
    } catch (e) {
      picLog(
        "profile.pictureUploadFailed",
        "Public profile photo upload failed",
        {},
      );
      throw e;
    }
  };
