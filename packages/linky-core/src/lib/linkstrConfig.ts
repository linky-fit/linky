import * as LSTR from "@linky-fit/linkstr";
import type { LinkstrConfig } from "@linky-fit/linkstr-react";
import type { InboxCursorsRepository } from "@linky-fit/linksync";
import { Effect, Layer, Schema } from "effect";
import { reportAppLog } from "../inspector/appLog";
import type { KeyValuePort } from "../platform/ports";
import { makeNostrRelays, type NostrRelayConfig } from "../utils/nostrRelays";
import { sleep } from "../utils/time";
import { getUnknownErrorMessage } from "../utils/unknown";
export const OUTBOX_STORAGE_KEY = "linky.outbox";
export const HANDLED_WRAPS_FLUSH_DELAY_MS = 1_000;
export const localInboxCursorKey = (pk: LSTR.Pubkey): string =>
  `linky.inbox_cursor.${pk}`;
export const handledWrapsKeyPrefix = (pk: LSTR.Pubkey): string =>
  `linky.inbox_handled_wraps.${pk}.`;
const DAY = 86_400;
const isWrap = Schema.is(LSTR.WrapId);
export const kvHandledWrapStore = (
  kv: KeyValuePort,
  pubkey: LSTR.Pubkey,
): Layer.Layer<LSTR.HandledWrapStore> =>
  Layer.sync(LSTR.HandledWrapStore, (): LSTR.HandledWrapStoreService => {
    const pfx = handledWrapsKeyPrefix(pubkey);
    const kof = (d: number) => `${pfx}${d}`;
    const read = (d: number) =>
      (kv.getItem(kof(d)) ?? "").split(" ").filter(isWrap);
    const buckets = new Map<number, Set<LSTR.WrapId>>();
    const dayBy = new Map<LSTR.WrapId, number>();
    const put = (id: LSTR.WrapId, d: number) => {
      buckets.set(d, (buckets.get(d) ?? new Set<LSTR.WrapId>()).add(id));
      dayBy.set(id, d);
    };
    for (const k of kv.keys()) {
      if (!k.startsWith(pfx)) continue;
      const d = Number(k.slice(pfx.length));
      if (Number.isInteger(d)) for (const id of read(d)) put(id, d);
    }
    const dirty = new Set<number>();
    let sched = false;
    const flush = () => {
      sched = false;
      for (const d of dirty) {
        const b = buckets.get(d);
        if (!b) continue;
        const m = new Set([...read(d), ...b]);
        if (!kv.trySetItem(kof(d), [...m].join(" ")))
          reportAppLog({
            tag: "inbox.handledWrapsWriteFailed",
            summary:
              "Storing handled gift wraps failed; they will be unwrapped again",
            links: { pubkey },
            payload: { day: d, wraps: m.size },
          });
      }
      dirty.clear();
    };
    return {
      has: (id) => Effect.sync(() => dayBy.has(id)),
      record: (id, at: LSTR.UnixSeconds) =>
        Effect.sync(() => {
          const d = Math.floor(at / DAY);
          put(id, d);
          dirty.add(d);
          if (!sched) {
            sched = true;
            void sleep(HANDLED_WRAPS_FLUSH_DELAY_MS).then(flush);
          }
        }),
      forgetBefore: (since) =>
        Effect.sync(() => {
          for (const [d, b] of buckets) {
            if ((d + 1) * DAY > since) continue;
            for (const id of b) dayBy.delete(id);
            buckets.delete(d);
            dirty.delete(d);
            kv.removeItem(kof(d));
          }
        }),
    };
  });
export const syncedInboxCursorStore = (p: {
  readonly pubkey: LSTR.Pubkey;
  readonly storage: LSTR.StringStorage;
  readonly cursors: InboxCursorsRepository;
}): Layer.Layer<LSTR.InboxCursorStore> =>
  Layer.effect(
    LSTR.InboxCursorStore,
    Effect.gen(function* () {
      const local = yield* LSTR.InboxCursorStore;
      const write = (c: LSTR.UnixSeconds) =>
        Effect.gen(function* () {
          const synced = yield* p.cursors.get(p.pubkey);
          if (synced !== null && c < synced + 43_200) return;
          yield* p.cursors.set(p.pubkey, c);
          reportAppLog({
            tag: "inbox.syncedCursorWritten",
            summary: `Synced the inbox cursor ${c} (was ${synced ?? "none"})`,
            links: { pubkey: p.pubkey },
            payload: { cursor: c, previous: synced },
          });
        }).pipe(
          Effect.catch((e) =>
            Effect.sync(() =>
              reportAppLog({
                tag: "inbox.syncedCursorWriteFailed",
                summary: "Writing the synced inbox cursor failed",
                links: { pubkey: p.pubkey },
                payload: { cursor: c, error: getUnknownErrorMessage(e, "") },
              }),
            ),
          ),
        );
      return {
        load: Effect.gen(function* () {
          const lc = yield* local.load;
          const sc = yield* p.cursors.get(p.pubkey);
          const start = lc === null || (sc !== null && sc > lc) ? sc : lc;
          const src =
            start === null
              ? "fallback window"
              : start === lc
                ? "local cursor"
                : "synced cursor";
          reportAppLog({
            tag: "inbox.cursorLoaded",
            summary: `Inbox starts from the ${src}`,
            links: { pubkey: p.pubkey },
            payload: { local: lc, synced: sc, start },
          });
          return start;
        }),
        save: (c) => Effect.andThen(local.save(c), write(c)),
      };
    }),
  ).pipe(
    Layer.provide(
      LSTR.InboxCursorStore.fromStringStorage(
        p.storage,
        localInboxCursorKey(p.pubkey),
      ),
    ),
  );
export const buildLinkstrConfig = (p: {
  readonly nsec: string | null;
  readonly fetchRelays: ReadonlyArray<string>;
  readonly inboxCursors: InboxCursorsRepository | null;
  readonly storage: LSTR.StringStorage;
  readonly nostrRelays: NostrRelayConfig;
  readonly inspector: boolean;
  readonly handledWraps?: KeyValuePort;
}): LinkstrConfig | null => {
  const id = p.nsec ? LSTR.identityFromNsec(p.nsec.trim()) : null;
  if (!id) return null;
  const relays = p.fetchRelays.filter(
    makeNostrRelays(p.nostrRelays).isRelayUrl,
  );
  return {
    secretKey: id.secretKey,
    allowInsecureLocalhost: p.nostrRelays.allowInsecureLocalhostRelays,
    readRelays: relays,
    writeRelays: relays,
    outboxStore: LSTR.OutboxStore.fromStringStorage(
      p.storage,
      OUTBOX_STORAGE_KEY,
    ),
    inboxCursorStore:
      p.inboxCursors === null
        ? LSTR.InboxCursorStore.fromStringStorage(
            p.storage,
            localInboxCursorKey(id.pubkey),
          )
        : syncedInboxCursorStore({
            pubkey: id.pubkey,
            storage: p.storage,
            cursors: p.inboxCursors,
          }),
    inspector: p.inspector,
    ...(p.handledWraps
      ? { handledWrapStore: kvHandledWrapStore(p.handledWraps, id.pubkey) }
      : {}),
  };
};
