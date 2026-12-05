import { ProfileMetadata } from "@linky-fit/linkstr";
import {
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit, Struct } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { saveCachedProfile } from "../../lib/profileCache";
import { myProfileMetadataAtom } from "../../state/contacts/profiles";
import { platformAtom } from "../../state/platform";
import { isNpubDefaultNip05 } from "../../utils/nostrNip05";
import { nowSeconds } from "../../utils/time";
import { fetchAndCacheProfile } from "../useLinkstrProfileSync";

/** The profile without the `npub…@linky.fit` nip05, or null when it publishes another one or none. */
export const dropNpubNip05 = (
  metadata: ProfileMetadata,
): ProfileMetadata | null =>
  metadata.nip05 && isNpubDefaultNip05(metadata.nip05)
    ? new ProfileMetadata(Struct.omit(metadata, ["nip05"]))
    : null;

/**
 * Once per session, republishes the own profile without the
 * `npub…@linky.fit` nip05 older versions published, which linky.fit never
 * verifies. A failed attempt retries on the next start.
 */
export const useNpubNip05Cleanup = ({
  currentNpub,
  enabled,
}: {
  readonly currentNpub: string | null;
  /** The Nostr runtime is up and the device online. */
  readonly enabled: boolean;
}): void => {
  const { kv } = useAtomValue(platformAtom);
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const { fetchProfile, publishProfile } = useLinkstrCommands();
  const attemptedRef = React.useRef(false);

  React.useEffect(() => {
    if (!enabled || !currentNpub || attemptedRef.current) return;
    attemptedRef.current = true;

    void (async () => {
      // Fetched from relays, so a newer profile from another device is never replaced.
      const newest = await fetchAndCacheProfile(kv, fetchProfile, currentNpub);
      const cleaned = newest ? dropNpubNip05(newest) : null;
      if (!newest || !cleaned) return;

      const publishExit = await publishProfile(cleaned);
      if (Exit.isFailure(publishExit)) return;

      saveCachedProfile(kv, currentNpub, cleaned, nowSeconds());
      setMyProfileMetadata(cleaned);
      reportAppLog({
        tag: "profile.npubNip05Dropped",
        summary: `Republished own profile without nip05 ${newest.nip05}`,
        links: { wrap: [publishExit.value.eventId] },
        payload: { droppedNip05: newest.nip05 },
      });
    })();
  }, [
    currentNpub,
    enabled,
    fetchProfile,
    kv,
    publishProfile,
    setMyProfileMetadata,
  ]);
};
