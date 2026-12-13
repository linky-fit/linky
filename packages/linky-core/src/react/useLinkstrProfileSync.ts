import * as L from "@linky-fit/linkstr";
import type {
  ContactId,
  ContactPatch,
  ContactsRepository,
} from "@linky-fit/linksync";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import * as LR from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import { getContactPublicProfile as pubProfile } from "../lib/contactProfile";
import * as PC from "../lib/profileCache";
import { runWrite } from "../lib/storeWrite";
import type { ContactRowLike } from "../types/appTypes";
import { getBestNostrName as bestName } from "../utils/formatting";
import { normalizeNpubIdentifier as norm } from "../utils/nostrNpub";
import { useLatest } from "./useLatest";

type SetMap<T> = React.Dispatch<React.SetStateAction<Record<string, T | null>>>;
type Row = ContactRowLike & { id: ContactId };
interface Ctx {
  kv: KeyValueStorage;
  avatarCache: PC.AvatarCache | null;
  contacts: readonly Row[];
  contactsRepository: Pick<ContactsRepository, "update">;
  routeKind: string;
  setNostrMetadataByNpub: SetMap<L.ProfileMetadata>;
  setNostrPictureByNpub: SetMap<string>;
  setNostrStatusByNpub: SetMap<string>;
}

const isForm = (k: string) => k === "contactEdit" || k === "contactNew";

const cacheProfile = (
  kv: KeyValueStorage,
  npub: string,
  p: L.ProfileUpdated | null,
) => {
  if (!p) return null;
  const c = PC.loadCachedProfile(kv, npub);
  if (
    c &&
    (p.updatedAt < c.updatedAt ||
      (p.updatedAt === c.updatedAt &&
        JSON.stringify(p.metadata) === JSON.stringify(c.metadata)))
  )
    return c.metadata;
  PC.saveCachedProfile(kv, npub, p.metadata, p.updatedAt);
  return p.metadata;
};

export const fetchAndCacheProfile = async (
  kv: KeyValueStorage,
  fetchOne: (pk: L.Pubkey) => Promise<Exit.Exit<L.ProfileFetchResult, unknown>>,
  npub: string,
) => {
  const pk = L.decodeNpub(npub);
  if (!pk) return null;
  const ex = await fetchOne(pk);
  return Exit.isFailure(ex) ? null : cacheProfile(kv, npub, ex.value.profile);
};

export const fetchAndCacheProfiles = async (
  kv: KeyValueStorage,
  fetchMany: (
    pks: ReadonlyArray<L.Pubkey>,
  ) => Promise<Exit.Exit<ReadonlyArray<L.ProfileFetchEntry>, unknown>>,
  npubs: ReadonlyArray<string>,
) => {
  const out = new Map<string, L.ProfileMetadata | null>();
  const byPk = new Map<L.Pubkey, string>();
  for (const n of npubs) {
    const pk = L.decodeNpub(n);
    if (pk) byPk.set(pk, n);
    else out.set(n, null);
  }
  if (!byPk.size) return out;
  const ex = await fetchMany([...byPk.keys()]);
  const res = new Map(
    Exit.isSuccess(ex) ? ex.value.map((e) => [e.pubkey, e.profile]) : [],
  );
  for (const [pk, n] of byPk)
    out.set(n, cacheProfile(kv, n, res.get(pk) ?? null));
  return out;
};

const diff = (v: string, cur: string, prev: string, ci = false) => {
  const eq = (a: string, b: string) =>
    ci ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (v && !eq(v, cur) && v.length <= 1000) return v;
  return !v && cur && eq(cur, prev) ? null : undefined;
};

const syncContacts = (
  npub: string,
  meta: L.ProfileMetadata,
  prev: L.ProfileMetadata | null | undefined,
  ctx: Ctx,
  matching?: readonly Row[],
) => {
  if (isForm(ctx.routeKind)) return;
  const rows =
    matching ?? ctx.contacts.filter((c) => norm(c.npub ?? "") === npub);
  if (!rows.length) return;
  const n1 = bestName(meta) ?? "";
  const n0 = prev ? (bestName(prev) ?? "") : "";
  const l1 = pubProfile(npub, meta).lnAddress;
  const l0 = pubProfile(npub, prev).lnAddress;
  for (const c of rows) {
    const patch: {
      lnAddress?: ContactPatch["lnAddress"];
      name?: ContactPatch["name"];
    } = {};
    const name = c.nameSetByUser
      ? undefined
      : diff(n1, (c.name ?? "").trim(), n0);
    const ln =
      c.lnAddressSetByUser === true
        ? undefined
        : diff(l1, (c.lnAddress ?? "").trim(), l0, true);
    if (name !== undefined) patch.name = name;
    if (ln !== undefined) patch.lnAddress = ln;
    if (Object.keys(patch).length)
      void runWrite(ctx.contactsRepository.update(c.id, patch)).then((r) => {
        if (!r.ok)
          console.warn("[linky][contacts] profile sync write failed", r);
      });
  }
};

const applyEvent = (ev: L.ProfileWatchEvent, ctx: Ctx) => {
  const npub = L.encodeNpub(ev.pubkey);
  if (!npub) return;
  if (ev._tag !== "ProfileUpdated") {
    const c = PC.loadCachedStatus(ctx.kv, npub);
    if (c && ev.updatedAt <= c.updatedAt) return;
    PC.saveCachedStatus(ctx.kv, npub, ev.content, ev.updatedAt);
    ctx.setNostrStatusByNpub((p) => ({ ...p, [npub]: ev.content || null }));
    return;
  }
  const c = PC.loadCachedProfile(ctx.kv, npub);
  if (
    c &&
    cacheProfile(ctx.kv, npub, ev) === c.metadata &&
    ev.updatedAt <= c.updatedAt
  ) {
    syncContacts(npub, c.metadata, c.metadata, ctx);
    return;
  }
  if (!c) cacheProfile(ctx.kv, npub, ev);
  ctx.setNostrMetadataByNpub((p) => ({ ...p, [npub]: ev.metadata }));
  const url = PC.getProfilePictureUrl(ev.metadata);
  if (url === null) {
    void ctx.avatarCache?.delete(npub);
    ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: null }));
  } else if (url !== PC.getProfilePictureUrl(c?.metadata)) {
    ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: url }));
    void ctx.avatarCache?.cache(npub, url).then((b) => {
      if (b) ctx.setNostrPictureByNpub((p) => ({ ...p, [npub]: b }));
      else void ctx.avatarCache?.delete(npub);
    });
  }
  syncContacts(npub, ev.metadata, c?.metadata, ctx);
};

const merge = <T>(
  set: SetMap<T>,
  rows: ReadonlyArray<readonly [string, T | null]>,
  truthy = false,
) => {
  if (!rows.length) return;
  set((prev) => {
    let next: Record<string, T | null> | null = null;
    for (const [k, v] of rows) {
      if (truthy ? prev[k] : k in prev) continue;
      (next ??= { ...prev })[k] = v;
    }
    return next ?? prev;
  });
};

export const useLinkstrProfileSync = ({
  currentNpub,
  enabled,
  ...ctx
}: Ctx & { currentNpub: string | null; enabled: boolean }) => {
  const setWatched = LR.useAtomSet(LR.watchedProfilesAtom);
  const setHandler = LR.useAtomSet(LR.profileWatchHandlerAtom);
  const { republishOwnProfile } = LR.useLinkstrCommands();
  const writeKey =
    LR.useAtomValue(LR.linkstrConfigAtom)?.writeRelays.join(" ") ?? "";
  LR.useAtomMount(LR.profileWatchAtom);

  React.useEffect(() => {
    if (enabled && writeKey) void republishOwnProfile();
  }, [enabled, republishOwnProfile, writeKey]);

  const { avatarCache, contacts, kv, routeKind } = ctx;
  const formOpen = isForm(routeKind);
  const ctxRef = useLatest(ctx);

  const watchedKey = React.useMemo(() => {
    const s = new Set<string>();
    for (const c of contacts) {
      const n = norm(c.npub ?? "");
      if (n) s.add(n);
    }
    const own = norm(currentNpub ?? "");
    if (own) s.add(own);
    return [...s].sort().join("|");
  }, [contacts, currentNpub]);
  const watched = React.useMemo(
    () => (watchedKey ? watchedKey.split("|") : []),
    [watchedKey],
  );

  const byPkRef = React.useRef(new Map<L.Pubkey, string>());
  React.useEffect(() => {
    if (!enabled) return;
    const m = new Map<L.Pubkey, string>();
    for (const n of watched) {
      const pk = L.decodeNpub(n);
      if (pk !== null) m.set(pk, n);
    }
    byPkRef.current = m;
    setWatched([...m.keys()]);
    return () => setWatched([]);
  }, [enabled, setWatched, watched]);

  React.useEffect(() => {
    if (!enabled) return;
    setHandler({
      onEvent: (ev) => applyEvent(ev, ctxRef.current),
      knownUpdatedAt: (pk, kind) => {
        const n = byPkRef.current.get(pk) ?? L.encodeNpub(pk);
        if (kind === 0)
          return PC.loadCachedProfile(ctxRef.current.kv, n)?.updatedAt;
        return kind === 30315
          ? PC.loadCachedStatus(ctxRef.current.kv, n)?.updatedAt
          : undefined;
      },
    });
    return () => setHandler(null);
  }, [ctxRef, enabled, setHandler]);

  React.useEffect(() => {
    if (formOpen) return;
    const byN = new Map<string, Row[]>();
    for (const c of ctxRef.current.contacts) {
      const n = norm(c.npub ?? "");
      if (!n) continue;
      const list = byN.get(n);
      if (list) list.push(c);
      else byN.set(n, [c]);
    }
    for (const n of watched) {
      const m = byN.get(n);
      const cached = m ? PC.loadCachedProfile(kv, n) : null;
      if (m && cached)
        syncContacts(n, cached.metadata, cached.metadata, ctxRef.current, m);
    }
  }, [ctxRef, formOpen, kv, watched]);

  React.useEffect(() => {
    let off = false;
    const {
      setNostrMetadataByNpub: setM,
      setNostrPictureByNpub: setP,
      setNostrStatusByNpub: setS,
    } = ctxRef.current;
    const meta: [string, L.ProfileMetadata][] = [];
    const pics: [string, string | null][] = [];
    const statuses: [string, string | null][] = [];
    for (const n of watched) {
      const p = PC.loadCachedProfile(kv, n);
      if (p) {
        meta.push([n, p.metadata]);
        const url = PC.getProfilePictureUrl(p.metadata);
        pics.push([n, url]);
        if (url && avatarCache)
          void avatarCache.load(n).then((b) => {
            if (!off && b)
              setP((prev) => (prev[n] === url ? { ...prev, [n]: b } : prev));
          });
      }
      const s = PC.loadCachedStatus(kv, n);
      if (s) statuses.push([n, s.content || null]);
    }
    merge(setM, meta, true);
    merge(setP, pics);
    merge(setS, statuses);
    return () => {
      off = true;
    };
  }, [avatarCache, ctxRef, kv, watched]);
};
