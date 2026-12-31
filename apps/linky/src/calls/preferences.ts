import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { acceptsVoiceCalls, withVoiceCalls } from "@linky-fit/linkstr";
import {
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  loadCachedProfile,
  saveCachedProfile,
} from "@linky-fit/linky-core/lib/profileCache";
import { myProfileMetadataAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  externalSignerAtom,
  currentNpubAtom,
  currentPubkeyAtom,
} from "@linky-fit/linky-core/state/session/session";
import { liveSettingAtom } from "@linky-fit/linky-core/state/session/settings";
import { nowSeconds, sleep } from "@linky-fit/linky-core/utils/time";
import { Exit, Option } from "effect";
import { AsyncResult, Atom } from "effect/reactivity";
import { useEffect, useRef } from "react";

const setting = liveSettingAtom("voiceCalls");
const preference = Atom.readable((get) =>
  // An unavailable install neither uses nor changes the identity's call advertisement.
  !get(externalSignerAtom) && isFeatureEnabled("voiceCalls")
    ? Option.getOrUndefined(AsyncResult.value(get(setting)))
    : null,
);
const defaults = { enabled: false, accept: true };
export function useCallPreferences() {
  const value = useAtomValue(preference);
  return value === null ? defaults : value;
}

export function useCallAdvertisement(online: boolean) {
  const prefs = useAtomValue(preference);
  const accept = prefs ? prefs.enabled && prefs.accept : undefined;
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const advertised = useAtomValue(myProfileMetadataAtom, acceptsVoiceCalls);
  const setProfile = useAtomSet(myProfileMetadataAtom);
  const { fetchProfile, publishProfile } = useLinkstrCommands();
  const previous = useRef(Promise.resolve());

  useEffect(() => {
    if (!online || !pubkey || !npub || accept === undefined) return;
    let cancelled = false;
    const sync = async (): Promise<void> => {
      if (cancelled) return;
      const fetched = await fetchProfile(pubkey);
      if (Exit.isFailure(fetched)) throw new Error("Profile fetch failed");
      const remote = fetched.value.profile;
      const cached = loadCachedProfile(kv, npub);
      const current =
        remote && (!cached || remote.updatedAt >= cached.updatedAt)
          ? remote
          : cached;
      if (acceptsVoiceCalls(current?.metadata) === accept) return;
      // Relays break same-second ties by event id, not by publication order.
      if (current && current.updatedAt >= nowSeconds()) await sleep(1100);
      if (cancelled) return;
      const latest = loadCachedProfile(kv, npub);
      if (latest && (!current || latest.updatedAt > current.updatedAt))
        return sync();
      if (current && current.updatedAt >= nowSeconds())
        throw new Error("Profile clock is ahead");
      const next = withVoiceCalls(current?.metadata ?? null, accept);
      const published = await publishProfile(next);
      if (Exit.isFailure(published)) throw new Error("Profile publish failed");
      const newer = loadCachedProfile(kv, npub);
      if (newer && newer.updatedAt > published.value.sentAt) return sync();
      saveCachedProfile(kv, npub, next, published.value.sentAt);
      setProfile(next);
    };
    const run = () => {
      previous.current = previous.current.then(sync).catch(() => {
        if (cancelled) return;
        reportAppLog({
          tag: "voice.call",
          summary: "Voice call · profile update failed",
          payload: { accept },
        });
        timer = setTimeout(run, 30000);
      });
    };
    let timer = setTimeout(run, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    accept,
    advertised,
    fetchProfile,
    kv,
    npub,
    online,
    pubkey,
    publishProfile,
    setProfile,
  ]);
}
