import type {
  ProfileFetchEntry,
  ProfileFetchResult,
  ProfileMetadata,
  ProfileUpdated,
  ProfileWatchEvent,
  StatusUpdated,
} from "@linky-fit/linkstr";
import { decodeNpub, encodeNpub, Pubkey } from "@linky-fit/linkstr";
import type {
  ContactId,
  ContactPatch,
  ContactsRepository,
} from "@linky-fit/linksync";
import {
  linkstrConfigAtom,
  profileWatchAtom,
  profileWatchHandlerAtom,
  useAtomMount,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
  watchedProfilesAtom,
} from "@linky-fit/linkstr-react";
import { Exit } from "effect";
import React from "react";
import {
  getProfilePictureUrl,
  loadCachedProfile,
  loadCachedStatus,
  type CachedProfile,
  saveCachedProfile,
  saveCachedStatus,
  type AvatarCache,
} from "../lib/profileCache";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { getBestNostrName } from "../utils/formatting";
import { normalizeNpubIdentifier } from "../utils/nostrNpub";
import { getContactPublicProfile } from "../lib/contactProfile";
import { runWrite } from "../lib/storeWrite";
import type { ContactRowLike } from "../types/appTypes";

const decodeNpubToPubkey = (npub: string): Pubkey | null => {
  return decodeNpub(npub);
};

const encodePubkeyToNpub = (pubkey: Pubkey): string => encodeNpub(pubkey);

/**
 * Whether `next` should replace the profile already held. An equal timestamp
 * is the same event, so it replaces only one that decoded differently, e.g.
 * before unmodeled fields were kept.
 */
const supersedes = (held: CachedProfile, next: CachedProfile): boolean =>
  next.updatedAt > held.updatedAt ||
  (next.updatedAt === held.updatedAt &&
    JSON.stringify(next.metadata) !== JSON.stringify(held.metadata));

/** Caches `profile` unless a newer one is cached already; returns the newest. */
export const cacheNewestProfile = (
  kv: KeyValueStorage,
  npub: string,
  { metadata, updatedAt }: CachedProfile,
): CachedProfile => {
  const cached = loadCachedProfile(kv, npub);
  const next = { metadata, updatedAt };
  if (cached && !supersedes(cached, next)) return cached;
  saveCachedProfile(kv, npub, metadata, updatedAt);
  return next;
};

const cacheFetchedProfile = (
  kv: KeyValueStorage,
  npub: string,
  profile: ProfileUpdated | null,
): ProfileMetadata | null =>
  profile && cacheNewestProfile(kv, npub, profile).metadata;

/**
 * One-shot profile fetch for pubkeys that are not (yet) watched: contact
 * search and unknown-sender previews. Feeds the same v2 cache as the watch.
 */
export const fetchAndCacheProfile = async (
  kv: KeyValueStorage,
  fetchProfile: (
    pubkey: Pubkey,
  ) => Promise<Exit.Exit<ProfileFetchResult, unknown>>,
  npub: string,
): Promise<ProfileMetadata | null> => {
  const pubkey = decodeNpubToPubkey(npub);
  if (!pubkey) return null;
  const exit = await fetchProfile(pubkey);
  if (Exit.isFailure(exit)) return null;
  return cacheFetchedProfile(kv, npub, exit.value.profile);
};

/**
 * Batched variant for many unwatched npubs at once: one chunked multi-author
 * relay query through `Profiles.fetchProfiles`. Undecodable npubs and failed
 * fetches map to null, mirroring the single-npub behavior.
 */
export const fetchAndCacheProfiles = async (
  kv: KeyValueStorage,
  fetchProfiles: (
    pubkeys: ReadonlyArray<Pubkey>,
  ) => Promise<Exit.Exit<ReadonlyArray<ProfileFetchEntry>, unknown>>,
  npubs: ReadonlyArray<string>,
): Promise<Map<string, ProfileMetadata | null>> => {
  const metadataByNpub = new Map<string, ProfileMetadata | null>();
  const npubByPubkey = new Map<Pubkey, string>();
  for (const npub of npubs) {
    const pubkey = decodeNpubToPubkey(npub);
    if (pubkey) npubByPubkey.set(pubkey, npub);
    else metadataByNpub.set(npub, null);
  }
  if (npubByPubkey.size === 0) return metadataByNpub;

  const exit = await fetchProfiles([...npubByPubkey.keys()]);
  const profileByPubkey = new Map<Pubkey, ProfileUpdated | null>();
  if (Exit.isSuccess(exit)) {
    for (const entry of exit.value) {
      profileByPubkey.set(entry.pubkey, entry.profile);
    }
  }
  for (const [pubkey, npub] of npubByPubkey) {
    metadataByNpub.set(
      npub,
      cacheFetchedProfile(kv, npub, profileByPubkey.get(pubkey) ?? null),
    );
  }
  return metadataByNpub;
};

type SetByNpub<T> = React.Dispatch<
  React.SetStateAction<Record<string, T | null>>
>;

interface ProfileSyncContext {
  /** Holds the v2 profile and status caches. */
  kv: KeyValueStorage;
  /** Offline copies of the pictures; null where the platform keeps none. */
  avatarCache: AvatarCache | null;
  contacts: readonly (ContactRowLike & { id: ContactId })[];
  contactsRepository: Pick<ContactsRepository, "update">;
  routeKind: string;
  setNostrMetadataByNpub: SetByNpub<ProfileMetadata>;
  setNostrPictureByNpub: SetByNpub<string>;
  setNostrStatusByNpub: SetByNpub<string>;
}

/**
 * The profile the contact rows last followed, per npub. A one-shot fetch can
 * put a newer one in the cache without touching them.
 */
type FollowedProfiles = Map<string, CachedProfile>;

const isContactFormRoute = (routeKind: string): boolean =>
  routeKind === "contactEdit" || routeKind === "contactNew";

const syncContactsFromProfile = (
  npub: string,
  metadata: ProfileMetadata,
  previousMetadata: ProfileMetadata | null | undefined,
  ctx: ProfileSyncContext,
  matchingContacts?: readonly (ContactRowLike & { id: ContactId })[],
): void => {
  // Never rewrite rows under an open contact form.
  if (isContactFormRoute(ctx.routeKind)) return;

  const targets =
    matchingContacts ??
    ctx.contacts.filter(
      (contact) => normalizeNpubIdentifier(contact.npub ?? "") === npub,
    );
  if (targets.length === 0) return;

  const bestName = getBestNostrName(metadata) ?? "";
  const profileLn = getContactPublicProfile(npub, metadata).lnAddress;
  const previousBestName = previousMetadata
    ? (getBestNostrName(previousMetadata) ?? "")
    : "";
  const previousProfileLn = getContactPublicProfile(
    npub,
    previousMetadata,
  ).lnAddress.toLowerCase();

  for (const contact of targets) {
    const patch: {
      lnAddress?: ContactPatch["lnAddress"];
      name?: ContactPatch["name"];
    } = {};

    // Non-overridden fields follow the profile. A value the profile never
    // provided (legacy manual entry, search fallback) is never cleared:
    // clearing requires that the row still holds what the previous profile
    // said, i.e. the profile itself dropped the field.
    const currentName = (contact.name ?? "").trim();
    if (!contact.nameSetByUser) {
      if (bestName && bestName !== currentName && bestName.length <= 1000) {
        patch.name = bestName;
      } else if (!bestName && currentName && currentName === previousBestName) {
        patch.name = null;
      }
    }

    const hasLocalLnAddress = contact.lnAddressSetByUser === true;
    const currentLn = (contact.lnAddress ?? "").trim().toLowerCase();
    if (!hasLocalLnAddress) {
      if (
        profileLn &&
        profileLn.toLowerCase() !== currentLn &&
        profileLn.length <= 1000
      ) {
        patch.lnAddress = profileLn;
      } else if (!profileLn && currentLn && currentLn === previousProfileLn) {
        patch.lnAddress = null;
      }
    }

    if (Object.keys(patch).length === 0) continue;
    void runWrite(ctx.contactsRepository.update(contact.id, patch)).then(
      (outcome) => {
        if (!outcome.ok)
          console.warn("[linky][contacts] profile sync write failed", outcome);
      },
    );
  }
};

const applyProfileUpdated = (
  npub: string,
  fact: ProfileUpdated,
  ctx: ProfileSyncContext,
  followed: FollowedProfiles,
): void => {
  const previous = followed.get(npub);
  const newest = cacheNewestProfile(ctx.kv, npub, fact);
  // An open contact form holds the rows back; closing it compares them with what they followed.
  if (!isContactFormRoute(ctx.routeKind)) followed.set(npub, newest);

  ctx.setNostrMetadataByNpub((prev) => ({ ...prev, [npub]: newest.metadata }));

  const previousUrl = getProfilePictureUrl(previous?.metadata);
  const url = getProfilePictureUrl(newest.metadata);
  if (url === null) {
    void ctx.avatarCache?.delete(npub);
    ctx.setNostrPictureByNpub((prev) => ({ ...prev, [npub]: null }));
  } else if (url !== previousUrl) {
    ctx.setNostrPictureByNpub((prev) => ({ ...prev, [npub]: url }));
    void ctx.avatarCache?.cache(npub, url).then((blobUrl) => {
      if (blobUrl) {
        ctx.setNostrPictureByNpub((prev) => ({ ...prev, [npub]: blobUrl }));
      } else {
        void ctx.avatarCache?.delete(npub);
      }
    });
  }

  syncContactsFromProfile(npub, newest.metadata, previous?.metadata, ctx);
};

const applyStatusUpdated = (
  npub: string,
  fact: StatusUpdated,
  ctx: ProfileSyncContext,
): void => {
  const cached = loadCachedStatus(ctx.kv, npub);
  if (cached && fact.updatedAt <= cached.updatedAt) return;
  saveCachedStatus(ctx.kv, npub, fact.content, fact.updatedAt);
  ctx.setNostrStatusByNpub((prev) => ({
    ...prev,
    [npub]: fact.content || null,
  }));
};

const applyProfileWatchEvent = (
  event: ProfileWatchEvent,
  ctx: ProfileSyncContext,
  followed: FollowedProfiles,
): void => {
  const npub = encodePubkeyToNpub(event.pubkey);
  if (!npub) return;
  if (event._tag === "ProfileUpdated")
    applyProfileUpdated(npub, event, ctx, followed);
  else applyStatusUpdated(npub, event, ctx);
};

interface UseLinkstrProfileSyncParams extends ProfileSyncContext {
  currentNpub: string | null;
  enabled: boolean;
}

/**
 * Watches kind 0/30315 for every contact plus the own pubkey through the
 * linkstr `ProfileWatch`, feeding the v2 caches, the per-npub UI maps, and
 * the contact-row name/lnAddress policy. Seeds the maps from cache so a
 * fresh launch renders instantly.
 */
export const useLinkstrProfileSync = ({
  currentNpub,
  enabled,
  ...context
}: UseLinkstrProfileSyncParams) => {
  const setWatchedProfiles = useAtomSet(watchedProfilesAtom);
  const setProfileWatchHandler = useAtomSet(profileWatchHandlerAtom);
  const { republishOwnProfile } = useLinkstrCommands();
  const writeRelaysKey =
    useAtomValue(linkstrConfigAtom)?.writeRelays.join(" ") ?? "";
  useAtomMount(profileWatchAtom);

  // Relays added since the last profile publish lack it until it is copied.
  React.useEffect(() => {
    if (!enabled || !writeRelaysKey) return;
    void republishOwnProfile();
  }, [enabled, republishOwnProfile, writeRelaysKey]);

  const { avatarCache, contacts, kv, routeKind } = context;
  const contactFormOpen = isContactFormRoute(routeKind);
  const {
    setNostrMetadataByNpub,
    setNostrPictureByNpub,
    setNostrStatusByNpub,
  } = context;

  const watchedNpubsKey = React.useMemo(() => {
    const npubs = new Set<string>();
    for (const contact of contacts) {
      const npub = normalizeNpubIdentifier(contact.npub ?? "");
      if (npub) npubs.add(npub);
    }
    const ownNpub = normalizeNpubIdentifier(currentNpub ?? "");
    if (ownNpub) npubs.add(ownNpub);
    return [...npubs].sort().join("|");
  }, [contacts, currentNpub]);

  const watchedNpubs = React.useMemo(
    () => (watchedNpubsKey ? watchedNpubsKey.split("|") : []),
    [watchedNpubsKey],
  );

  const npubByPubkeyRef = React.useRef(new Map<Pubkey, string>());
  const followedRef = React.useRef<FollowedProfiles>(new Map());
  React.useEffect(() => {
    if (!enabled) return;
    const pubkeys: Pubkey[] = [];
    const byPubkey = new Map<Pubkey, string>();
    for (const npub of watchedNpubs) {
      const pubkey = decodeNpubToPubkey(npub);
      if (pubkey !== null) {
        pubkeys.push(pubkey);
        byPubkey.set(pubkey, npub);
      }
      const cached = followedRef.current.has(npub)
        ? null
        : loadCachedProfile(kv, npub);
      if (cached) followedRef.current.set(npub, cached);
    }
    npubByPubkeyRef.current = byPubkey;
    setWatchedProfiles(pubkeys);
    return () => setWatchedProfiles([]);
  }, [enabled, kv, setWatchedProfiles, watchedNpubs]);

  const contextRef = React.useRef(context);
  React.useEffect(() => {
    contextRef.current = context;
  });

  React.useEffect(() => {
    if (!enabled) return;
    // One handler object per session: swapping the handler reopens the relay
    // subscriptions, so per-render context is reached through a ref.
    setProfileWatchHandler({
      onEvent: (event) =>
        applyProfileWatchEvent(event, contextRef.current, followedRef.current),
      knownUpdatedAt: (pubkey, kind) => {
        const npub = npubByPubkeyRef.current.get(pubkey) ?? encodeNpub(pubkey);
        if (kind === 0) return followedRef.current.get(npub)?.updatedAt;
        if (kind === 30315)
          return loadCachedStatus(contextRef.current.kv, npub)?.updatedAt;
        return undefined;
      },
    });
    return () => setProfileWatchHandler(null);
  }, [enabled, setProfileWatchHandler]);

  // Reconcile contact rows against the cached profiles: watch events fire
  // only for strictly newer facts, so a row that fell out of step with an
  // already-cached profile (new contact, or a sync-policy change) would
  // otherwise stay stale until the peer republishes. Rows skipped under an
  // open contact form are reconciled once it closes. Writes only on diffs.
  React.useEffect(() => {
    if (contactFormOpen) return;
    const contactsByNpub = new Map<
      string,
      (ContactRowLike & { id: ContactId })[]
    >();
    for (const contact of contextRef.current.contacts) {
      const normalized = normalizeNpubIdentifier(contact.npub ?? "");
      if (!normalized) continue;
      const list = contactsByNpub.get(normalized);
      if (list) list.push(contact);
      else contactsByNpub.set(normalized, [contact]);
    }
    for (const npub of watchedNpubs) {
      const matching = contactsByNpub.get(npub);
      if (!matching) continue;
      const cachedProfile = loadCachedProfile(kv, npub);
      if (!cachedProfile) continue;
      syncContactsFromProfile(
        npub,
        cachedProfile.metadata,
        followedRef.current.get(npub)?.metadata ?? cachedProfile.metadata,
        contextRef.current,
        matching,
      );
      followedRef.current.set(npub, cachedProfile);
    }
  }, [contactFormOpen, kv, watchedNpubs]);

  React.useEffect(() => {
    let cancelled = false;
    const metadataEntries: [string, ProfileMetadata][] = [];
    const pictureEntries: [string, string | null][] = [];
    const statusEntries: [string, string | null][] = [];

    for (const npub of watchedNpubs) {
      const cachedProfile = loadCachedProfile(kv, npub);
      if (cachedProfile) {
        const metadata = cachedProfile.metadata;
        metadataEntries.push([npub, metadata]);
        const url = getProfilePictureUrl(metadata);
        pictureEntries.push([npub, url]);
        if (url && avatarCache) {
          void avatarCache.load(npub).then((blobUrl) => {
            if (cancelled || !blobUrl) return;
            setNostrPictureByNpub((prev) =>
              prev[npub] === url ? { ...prev, [npub]: blobUrl } : prev,
            );
          });
        }
      }

      const cachedStatus = loadCachedStatus(kv, npub);
      if (cachedStatus) {
        statusEntries.push([npub, cachedStatus.content || null]);
      }
    }

    if (metadataEntries.length > 0) {
      setNostrMetadataByNpub((prev) => {
        let next: Record<string, ProfileMetadata | null> | null = null;
        for (const [npub, metadata] of metadataEntries) {
          if (prev[npub]) continue;
          next ??= { ...prev };
          next[npub] = metadata;
        }
        return next ?? prev;
      });
    }
    if (pictureEntries.length > 0) {
      setNostrPictureByNpub((prev) => {
        let next: Record<string, string | null> | null = null;
        for (const [npub, url] of pictureEntries) {
          if (npub in prev) continue;
          next ??= { ...prev };
          next[npub] = url;
        }
        return next ?? prev;
      });
    }
    if (statusEntries.length > 0) {
      setNostrStatusByNpub((prev) => {
        let next: Record<string, string | null> | null = null;
        for (const [npub, status] of statusEntries) {
          if (npub in prev) continue;
          next ??= { ...prev };
          next[npub] = status;
        }
        return next ?? prev;
      });
    }

    return () => {
      cancelled = true;
    };
  }, [
    avatarCache,
    kv,
    setNostrMetadataByNpub,
    setNostrPictureByNpub,
    setNostrStatusByNpub,
    watchedNpubs,
  ]);
};
