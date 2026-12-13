import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type React from "react";
import { useMemo } from "react";
import {
  profileCacheAtom,
  type ProfileCache as PC,
} from "../../state/contacts/profiles";

export const useNostrPictureByNpub = () =>
  useAtomValue(profileCacheAtom, (c) => c.pictureByNpub);
export const useProfileCache = () => {
  const [cache, set] = useAtom(profileCacheAtom);
  const setters = useMemo(() => {
    const of =
      <K extends keyof PC>(k: K): React.Dispatch<React.SetStateAction<PC[K]>> =>
      (a) =>
        set((c) => {
          const next = typeof a === "function" ? a(c[k]) : a;
          return next === c[k] ? c : { ...c, [k]: next };
        });
    return {
      setMetadataByNpub: of("metadataByNpub"),
      setPictureByNpub: of("pictureByNpub"),
      setStatusByNpub: of("statusByNpub"),
    };
  }, [set]);
  return { cache, ...setters };
};
