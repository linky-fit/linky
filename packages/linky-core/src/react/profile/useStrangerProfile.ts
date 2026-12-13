import type { ProfileMetadata } from "@linky-fit/linkstr";
import { useAtomValue, useLinkstrCommands } from "@linky-fit/linkstr-react";
import { useEffect, useState } from "react";
import {
  getProfilePictureUrl as picUrl,
  loadCachedProfile,
} from "../../lib/profileCache";
import { platformAtom } from "../../state/platform";
import { getBestNostrName } from "../../utils/formatting";
import { fetchAndCacheProfile } from "../useLinkstrProfileSync";

type Stranger = {
  npub: string;
  name: string | null;
  pictureUrl: string | null;
};
export const useStrangerProfile = (npub: string, enabled: boolean) => {
  const { fetchProfile } = useLinkstrCommands();
  const { kv } = useAtomValue(platformAtom);
  const [prof, setProf] = useState<Stranger | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const apply = (m: ProfileMetadata | null) => {
      if (alive && m)
        setProf({ npub, name: getBestNostrName(m), pictureUrl: picUrl(m) });
    };
    const c = loadCachedProfile(kv, npub);
    if (c) apply(c.metadata);
    else void fetchAndCacheProfile(kv, fetchProfile, npub).then(apply);
    return () => {
      alive = false;
    };
  }, [enabled, fetchProfile, kv, npub]);
  return enabled && prof?.npub === npub ? prof : null;
};
