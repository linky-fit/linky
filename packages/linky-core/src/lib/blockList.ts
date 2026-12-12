import * as LSTR from "@linky-fit/linkstr";
import { Schema } from "effect";
import type { KeyValuePort } from "../platform/ports";
import { BLOCKED_NOSTR_PUBKEYS_STORAGE_KEY as BKEY } from "../utils/constants";
import { readKvJson, writeKvJson } from "../utils/storage";
import { nowSeconds } from "../utils/time";
const mkey = (pk: string) => `linky.mute_list_merged.v1:${pk}`;
export const hasMergedMuteList = (kv: KeyValuePort, pk: string): boolean =>
  kv.getItem(mkey(pk)) === "1";
export const recordMuteListMerged = (kv: KeyValuePort, pk: string): void =>
  kv.setItem(mkey(pk), "1");
const toPk = (v: string): LSTR.Pubkey | null => {
  const n = v.trim().toLowerCase();
  return LSTR.isPubkey(n) ? n : null;
};
export const readBlockList = (kv: KeyValuePort): ReadonlyArray<LSTR.Pubkey> => [
  ...new Set(
    readKvJson(kv, BKEY, Schema.Array(Schema.String), []).flatMap(
      (e) => toPk(e) ?? [],
    ),
  ),
];
export const isBlockedPubkey = (kv: KeyValuePort, pk: string): boolean => {
  const n = toPk(pk);
  return n !== null && readBlockList(kv).includes(n);
};
const listeners = new Set<() => void>();
export const subscribeBlockList = (
  kv: KeyValuePort,
  fn: () => void,
): (() => void) => {
  listeners.add(fn);
  const stop = kv.onChangedElsewhere?.(BKEY, fn) ?? (() => {});
  return () => {
    listeners.delete(fn);
    stop();
  };
};
export interface BlockChange {
  readonly blocked: boolean;
  readonly at: number;
  readonly pending?: boolean | undefined;
}
type Changes = ReadonlyMap<LSTR.Pubkey, BlockChange>;
const CKEY = "linky.block_list_changes.v1";
const Stored = Schema.Record(
  Schema.String,
  Schema.Struct({
    blocked: Schema.Boolean,
    at: Schema.Number,
    pending: Schema.optional(Schema.Boolean),
  }),
);
export const readBlockChanges = (kv: KeyValuePort): Changes => {
  const m = new Map<LSTR.Pubkey, BlockChange>();
  for (const [k, c] of Object.entries(readKvJson(kv, CKEY, Stored, {}))) {
    const pk = toPk(k);
    if (pk) m.set(pk, c);
  }
  for (const pk of readBlockList(kv))
    if (!m.has(pk)) m.set(pk, { blocked: true, at: 0 });
  return m;
};
const isBlk = (m: Changes, pk: LSTR.Pubkey) => m.get(pk)?.blocked ?? false;
const write = (kv: KeyValuePort, m: Changes): void => {
  writeKvJson(kv, CKEY, Object.fromEntries(m));
  const prev = kv.getItem(BKEY);
  writeKvJson(
    kv,
    BKEY,
    [...m.keys()].filter((pk) => isBlk(m, pk)),
  );
  if (kv.getItem(BKEY) !== prev) for (const l of listeners) l();
};
const setBlk = (kv: KeyValuePort, pk: LSTR.Pubkey, blocked: boolean): void => {
  const m = new Map(readBlockChanges(kv));
  const prev = m.get(pk);
  if ((prev?.blocked ?? false) === blocked) return;
  m.set(pk, {
    blocked,
    at: Math.max(nowSeconds(), (prev?.at ?? 0) + 1),
    pending: true,
  });
  write(kv, m);
};
export const blockPubkey = (kv: KeyValuePort, pk: LSTR.Pubkey): void =>
  setBlk(kv, pk, true);
export const unblockPubkey = (kv: KeyValuePort, pk: LSTR.Pubkey): void =>
  setBlk(kv, pk, false);
const pubChanges = (rem: LSTR.FetchedMuteList): Changes => {
  const untimed = rem.changes.length === 0 ? rem.createdAt : 0;
  const m = new Map<LSTR.Pubkey, BlockChange>();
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
            return p === undefined || p.blocked !== c.blocked || p.at !== c.at;
          }),
  };
};
export const toMuteListChanges = (
  changes: Changes,
): ReadonlyArray<LSTR.MuteListChange> =>
  [...changes].flatMap(([pubkey, c]) =>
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
export const adoptMuteList = (
  kv: KeyValuePort,
  remote: LSTR.FetchedMuteList | null,
) => {
  const m = mergeMuteList(readBlockChanges(kv), remote);
  write(
    kv,
    m.publish
      ? m.changes
      : new Map(
          [...m.changes].map(([pk, { blocked, at }]) => [pk, { blocked, at }]),
        ),
  );
  return m;
};
