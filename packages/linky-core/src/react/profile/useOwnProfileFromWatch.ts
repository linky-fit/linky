import type { ProfileMetadata } from "@linky-fit/linkstr";
import { useAtomSet } from "@linky-fit/linkstr-react";
import React from "react";
import { myProfileMetadataAtom } from "../../state/contacts/profiles";
import { getBestNostrName } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useUpdateMyProfile } from "./useProfileEditor";

/**
 * Keeps the own profile state current from the profile watch, which also
 * watches the own pubkey; the editor writes the same state optimistically.
 */
export const useOwnProfileFromWatch = ({
  currentNpub,
  metadataByNpub: nostrMetadataByNpub,
  pictureByNpub: nostrPictureByNpub,
  statusByNpub: nostrStatusByNpub,
}: {
  readonly currentNpub: string | null;
  readonly metadataByNpub: Readonly<Record<string, ProfileMetadata | null>>;
  readonly pictureByNpub: Readonly<Record<string, string | null>>;
  readonly statusByNpub: Readonly<Record<string, string | null>>;
}): void => {
  const updateMyProfile = useUpdateMyProfile();
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);

  const ownNpub = React.useMemo(
    () => normalizeNpubIdentifier(currentNpub ?? ""),
    [currentNpub],
  );
  const watchedMetadata = ownNpub
    ? (nostrMetadataByNpub[ownNpub] ?? null)
    : null;
  const watchedPicture =
    ownNpub && ownNpub in nostrPictureByNpub
      ? (nostrPictureByNpub[ownNpub] ?? null)
      : undefined;
  const watchedStatus =
    ownNpub && ownNpub in nostrStatusByNpub
      ? (nostrStatusByNpub[ownNpub] ?? null)
      : undefined;

  React.useEffect(() => {
    if (!watchedMetadata) return;
    setMyProfileMetadata(watchedMetadata);
    const bestName = getBestNostrName(watchedMetadata);
    const ln =
      (watchedMetadata.lud16 ?? "").trim() ||
      (watchedMetadata.lud06 ?? "").trim();
    updateMyProfile({
      ...(bestName ? { name: bestName } : {}),
      lnAddress: ln || null,
    });
  }, [setMyProfileMetadata, updateMyProfile, watchedMetadata]);

  React.useEffect(() => {
    if (watchedPicture === undefined) return;
    updateMyProfile({ picture: watchedPicture });
  }, [updateMyProfile, watchedPicture]);

  React.useEffect(() => {
    if (watchedStatus === undefined) return;
    updateMyProfile({ status: watchedStatus });
  }, [updateMyProfile, watchedStatus]);
};
