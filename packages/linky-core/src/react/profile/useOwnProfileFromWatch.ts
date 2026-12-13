import type { ProfileMetadata } from "@linky-fit/linkstr";
import { useAtomSet } from "@linky-fit/linkstr-react";
import { useEffect } from "react";
import { myProfileMetadataAtom } from "../../state/contacts/profiles";
import { getBestNostrName } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useUpdateMyProfile } from "./useProfileEditor";

type MapOf<T> = Readonly<Record<string, T | null>>;

export const useOwnProfileFromWatch = (p: {
  readonly currentNpub: string | null;
  readonly metadataByNpub: MapOf<ProfileMetadata>;
  readonly pictureByNpub: MapOf<string>;
  readonly statusByNpub: MapOf<string>;
}) => {
  const updateMy = useUpdateMyProfile();
  const setMeta = useAtomSet(myProfileMetadataAtom);
  const own = normalizeNpubIdentifier(p.currentNpub ?? "");
  const meta = own ? (p.metadataByNpub[own] ?? null) : null;
  const pic =
    own && own in p.pictureByNpub ? (p.pictureByNpub[own] ?? null) : undefined;
  const status =
    own && own in p.statusByNpub ? (p.statusByNpub[own] ?? null) : undefined;
  useEffect(() => {
    if (!meta) return;
    setMeta(meta);
    const name = getBestNostrName(meta);
    const ln = (meta.lud16 ?? "").trim() || (meta.lud06 ?? "").trim();
    updateMy({ ...(name ? { name } : {}), lnAddress: ln || null });
  }, [meta, setMeta, updateMy]);
  useEffect(() => {
    if (pic !== undefined) updateMy({ picture: pic });
  }, [pic, updateMy]);
  useEffect(() => {
    if (status !== undefined) updateMy({ status });
  }, [status, updateMy]);
};
