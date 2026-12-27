import { useAtomSet, useAtomValue } from "@linky-fit/linkstr-react";
import React from "react";
import { Atom } from "effect/reactivity";
import {
  getProfilePictureUrl,
  loadCachedProfile,
} from "../../lib/profileCache";
import { platformAtom } from "../../state/platform";
import { contactRowsAtom } from "../../state/contacts/readModel";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import {
  emptyProfileCache,
  profileCacheAtom,
  type ProfileCache,
} from "../../state/contacts/profiles";

type SetCacheField<K extends keyof ProfileCache> = React.Dispatch<
  React.SetStateAction<ProfileCache[K]>
>;

const watchedPicturesAtom = Atom.make(
  (get) => get(profileCacheAtom).pictureByNpub,
);

/** Contacts can render before profile sync starts. An explicit null from the watch still wins. */
const picturesAtom = Atom.make((get) => {
  const pictures = get(watchedPicturesAtom);
  const { kv } = get(platformAtom);
  let restored: Record<string, string | null> | undefined;
  for (const contact of get(contactRowsAtom)) {
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    if (!npub || npub in pictures) continue;
    const url = getProfilePictureUrl(loadCachedProfile(kv, npub)?.metadata);
    if (url) (restored ??= { ...pictures })[npub] = url;
  }
  return restored ?? pictures;
});

export const useNostrPictureByNpub = () => useAtomValue(picturesAtom);

/** The profile cache with a `useState`-style setter per map. */
export const useProfileCache = () => {
  const cache = useAtomValue(profileCacheAtom);
  const setCache = useAtomSet(profileCacheAtom);
  const setters = React.useMemo(() => {
    const setterFor =
      <K extends keyof ProfileCache>(field: K): SetCacheField<K> =>
      (action) =>
        setCache((current) => {
          const next =
            typeof action === "function" ? action(current[field]) : action;
          return next === current[field]
            ? current
            : { ...current, [field]: next };
        });
    return {
      setMetadataByNpub: setterFor("metadataByNpub"),
      setPictureByNpub: setterFor("pictureByNpub"),
      setStatusByNpub: setterFor("statusByNpub"),
    };
  }, [setCache]);
  const reset = React.useCallback(
    () => setCache(emptyProfileCache),
    [setCache],
  );
  return { cache, reset, ...setters };
};
