import type { ProfileFetchResult } from "@linky-fit/linkstr";
import {
  linkstrConfigAtom,
  LinkstrNotConfigured,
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
import { Cause, Exit, Option } from "effect";
import { useCallback, useEffect, useState } from "react";

// An answered "no status" is remembered as a cleared status older than any event.
const noStatus = { content: "", updatedAt: 0 };

const cacheNewer = (
  kv: KeyValueStorage,
  npub: string,
  fetched: ProfileFetchResult,
) => {
  const { profile } = fetched;
  const status = fetched.status ?? noStatus;
  if (
    profile &&
    profile.updatedAt > (loadCachedProfile(kv, npub)?.updatedAt ?? -1)
  )
    saveCachedProfile(kv, npub, profile.metadata, profile.updatedAt);
  if (status.updatedAt > (loadCachedStatus(kv, npub)?.updatedAt ?? -1))
    saveCachedStatus(kv, npub, status.content, status.updatedAt);
};

const isNotConfigured = (exit: Exit.Exit<unknown, unknown>): boolean =>
  Exit.isFailure(exit) &&
  Option.exists(
    Cause.findErrorOption(exit.cause),
    (error) => error instanceof LinkstrNotConfigured,
  );

export type OwnProfileRead = "reading" | "read" | "failed";

/**
 * Reads the own profile and status from the relays once, so a form seeded
 * after it cannot publish defaults over fields a restored device had not
 * synced yet. Offline, a profile and a status both cached on this device
 * count as read; otherwise a failed read stays `failed` until `retry`. A read made before
 * the relays were configured runs again once they are.
 */
export const useOwnProfileRead = (): {
  read: OwnProfileRead;
  retry: () => void;
} => {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const { fetchProfile } = useLinkstrCommands();
  const linkstrConfig = useAtomValue(linkstrConfigAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const updateMyProfile = useUpdateMyProfile();
  const [attempt, setAttempt] = useState(0);
  const [outcome, setOutcome] = useState<{
    npub: string;
    read: OwnProfileRead;
  } | null>(null);

  useEffect(() => {
    if (!npub || !pubkey) return;
    let cancelled = false;
    void fetchProfile(pubkey, { requireStatusAnswer: true }).then((exit) => {
      if (cancelled || isNotConfigured(exit)) return;
      if (Exit.isSuccess(exit)) cacheNewer(kv, npub, exit.value);
      const profile = loadCachedProfile(kv, npub);
      const status = loadCachedStatus(kv, npub);
      if (Exit.isFailure(exit) && !(profile && status)) {
        setOutcome((prev) =>
          prev?.npub === npub && prev.read === "read"
            ? prev
            : { npub, read: "failed" },
        );
        return;
      }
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
      setOutcome({ npub, read: "read" });
    });
    return () => {
      cancelled = true;
    };
  }, [
    attempt,
    fetchProfile,
    kv,
    linkstrConfig,
    npub,
    pubkey,
    setMyProfileMetadata,
    updateMyProfile,
  ]);

  const retry = useCallback(() => {
    setOutcome(null);
    setAttempt((count) => count + 1);
  }, []);
  return { read: outcome?.npub === npub ? outcome.read : "reading", retry };
};
