import type { ProfileFetchResult } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import {
  getProfilePictureUrl,
  loadCachedProfile,
  loadCachedStatus,
  saveCachedProfile,
  saveCachedStatus,
} from "@linky-fit/linky-core/lib/profileCache";
import { useUpdateMyProfile } from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNpubAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { getBestNostrName } from "@linky-fit/linky-core/utils/formatting";
import type { KeyValueStorage } from "@linky-fit/linksync/evolu";
import { Exit } from "effect";
import { useEffect, useState } from "react";

const cacheNewer = (
  kv: KeyValueStorage,
  npub: string,
  { profile, status }: ProfileFetchResult,
) => {
  if (
    profile &&
    profile.updatedAt > (loadCachedProfile(kv, npub)?.updatedAt ?? -1)
  )
    saveCachedProfile(kv, npub, profile.metadata, profile.updatedAt);
  if (
    status &&
    status.updatedAt > (loadCachedStatus(kv, npub)?.updatedAt ?? -1)
  )
    saveCachedStatus(kv, npub, status.content, status.updatedAt);
};

/**
 * Reads the own profile and status from the relays once, so a form seeded
 * after it cannot publish defaults over fields a restored device had not
 * synced yet. Offline, a profile cached on this device counts as read; a
 * read made before the relays were configured runs again once they are.
 */
export const useOwnProfileRead = (): boolean => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const { fetchProfile } = useLinkstrCommands();
  const linkstrConfig = useAtomValue(linkstrConfigAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const [readFor, setReadFor] = useState<string | null>(null);

  useEffect(() => {
    if (!npub || !pubkey) return;
    let cancelled = false;
    void fetchProfile(pubkey).then((exit) => {
      if (cancelled) return;
      if (Exit.isSuccess(exit)) cacheNewer(kv, npub, exit.value);
      const profile = loadCachedProfile(kv, npub);
      if (Exit.isFailure(exit) && !profile) return;
      const status = loadCachedStatus(kv, npub);
      if (profile) {
        const name = getBestNostrName(profile.metadata);
        const lnAddress =
          (profile.metadata.lud16 ?? "").trim() ||
          (profile.metadata.lud06 ?? "").trim();
        setMyProfileMetadata(profile.metadata);
        updateMyProfile({
          ...(name ? { name } : {}),
          lnAddress: lnAddress || null,
          picture: getProfilePictureUrl(profile.metadata),
        });
      }
      if (status) updateMyProfile({ status: status.content || null });
      setReadFor(npub);
    });
    return () => {
      cancelled = true;
    };
  }, [
    fetchProfile,
    kv,
    linkstrConfig,
    npub,
    pubkey,
    setMyProfileMetadata,
    updateMyProfile,
  ]);

  return npub !== null && readFor === npub;
};
