import type { ProfileMetadata } from "@linky-fit/linkstr";
import { useAtomSet } from "@linky-fit/linkstr-react";
import React from "react";
import type { useRouting } from "../../../hooks/useRouting";
import { useNpubNip05Cleanup } from "../profile/useNpubNip05Cleanup";
import { useProfileEditing } from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { useOwnProfileFromWatch } from "@linky-fit/linky-core/react/profile/useOwnProfileFromWatch";
import {
  myProfileMetadataAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";

interface UseProfileCompositionParams {
  currentNpub: string | null;
  /** Watch-fed per-npub maps from the messaging composition. */
  nostrMetadataByNpub: Record<string, ProfileMetadata | null>;
  nostrPictureByNpub: Record<string, string | null>;
  nostrStatusByNpub: Record<string, string | null>;
  nostrBootstrapReady: boolean;
  route: ReturnType<typeof useRouting>;
}

/**
 * Keeps the own profile atoms current from the profile watch and opens the
 * edit form on the profile-edit route; screens read the atoms themselves.
 */
export const useProfileComposition = ({
  currentNpub,
  nostrMetadataByNpub,
  nostrPictureByNpub,
  nostrStatusByNpub,
  nostrBootstrapReady,
  route,
}: UseProfileCompositionParams) => {
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const setOwned = useAtomSet(ownedLightningAddressesAtom);
  const { isProfileEditing, setIsProfileEditing, toggleProfileEditing } =
    useProfileEditing();

  const npubCashInfoInFlightRef = React.useRef(false);
  const npubCashInfoLoadedForNpubRef = React.useRef<string | null>(null);
  const npubCashInfoLoadedAtMsRef = React.useRef<number>(0);

  useOwnProfileFromWatch({
    currentNpub,
    metadataByNpub: nostrMetadataByNpub,
    pictureByNpub: nostrPictureByNpub,
    statusByNpub: nostrStatusByNpub,
  });

  useNpubNip05Cleanup({
    currentNpub,
    enabled: nostrBootstrapReady,
    setMyProfileMetadata,
  });

  React.useEffect(() => {
    if (route.kind !== "profileEdit") {
      return;
    }

    if (!isProfileEditing) {
      toggleProfileEditing();
    }
  }, [isProfileEditing, route.kind, toggleProfileEditing]);

  const setOwnedProfileLightningAddresses = React.useCallback(
    (addresses: string[]) => setOwned((owned) => ({ ...owned, addresses })),
    [setOwned],
  );
  const setOwnedProfileLightningAddressesLoading = React.useCallback(
    (loading: boolean) => setOwned((owned) => ({ ...owned, loading })),
    [setOwned],
  );

  return {
    isProfileEditing,
    npubCashInfoInFlightRef,
    npubCashInfoLoadedAtMsRef,
    npubCashInfoLoadedForNpubRef,
    setIsProfileEditing,
    setOwnedProfileLightningAddresses,
    setOwnedProfileLightningAddressesLoading,
  };
};
