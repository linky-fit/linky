import {
  decodeNpub,
  ProfileMetadata,
  StatusDraft,
  type PlainEventReceipt,
  type UnixSeconds,
} from "@linky-fit/linkstr";
import {
  RegistryContext,
  useAtomSet,
  useAtomValue,
  useLinkstrCommands,
} from "@linky-fit/linkstr-react";
import { Exit, Struct } from "effect";
import React from "react";
import { reportAppLog } from "../../inspector/appLog";
import { buildLoreleiAvatarUrl } from "../../lib/derivedProfile";
import { parseProfileGeneralStatus } from "../../lib/nostrStatus";
import {
  loadCachedProfile,
  saveCachedProfile,
  saveCachedStatus,
  type AvatarCache,
} from "../../lib/profileCache";
import { reportProfilePhotoFailed } from "../../lib/profilePicture";
import { publishFailureName } from "../../lib/publishFailure";
import { platformAtom } from "../../state/platform";
import type { ContactsNavigate } from "../contacts/contactsDestination";
import { getBestNostrName } from "../../utils/formatting";
import { LocalizedError, localizedErrorKey } from "../../utils/localizedError";
import { getProfileNip05 } from "../../utils/nostrNip05";
import {
  getOwnLightningAddressInputCandidate,
  type OwnLightningAddressInputCandidate,
} from "../../utils/npubCashUsernameClaim";
import { getUnknownErrorMessage } from "../../utils/unknown";
import { isHttpUrl } from "../../utils/validation";
import {
  effectiveProfileAtom,
  myProfileAtom,
  myProfileMetadataAtom,
  ownedLightningAddressesAtom,
  profileDraftAtom,
  type MyProfile,
  type ProfileDraft,
} from "../../state/contacts/profiles";
import { currentNpubAtom, currentNsecAtom } from "../../state/session/session";
import { useSetStatus, useTranslation } from "../shell";

interface PersistProfileValuesArgs {
  lightningAddress: string;
  name: string;
  navigateToProfile: boolean;
  picture: string;
  status: string;
}

/** Resolves once one relay accepted, or with the failure when none did; the publish goes on to the other relays. */
const untilAccepted = <E>(
  publish: (
    onAccepted: (sentAt: UnixSeconds) => void,
  ) => Promise<Exit.Exit<PlainEventReceipt, E>>,
): Promise<Exit.Exit<Pick<PlainEventReceipt, "sentAt">, E>> =>
  new Promise((resolve, reject) => {
    void publish((sentAt) => resolve(Exit.succeed({ sentAt }))).then(
      resolve,
      reject,
    );
  });

const useUpdateDraft = () => {
  const setDraft = useAtomSet(profileDraftAtom);
  return React.useCallback(
    (patch: Partial<ProfileDraft>) =>
      setDraft((draft) => ({ ...draft, ...patch })),
    [setDraft],
  );
};

/** Updates the own profile's fields as just published or watched. */
export const useUpdateMyProfile = () => {
  const setMyProfile = useAtomSet(myProfileAtom);
  return React.useCallback(
    (patch: Partial<MyProfile>) =>
      setMyProfile((profile) => ({ ...profile, ...patch })),
    [setMyProfile],
  );
};

/** Whether the profile form is open, and opening or closing it. */
export const useProfileEditing = () => {
  const isProfileEditing = useAtomValue(
    profileDraftAtom,
    (draft) => draft.editing,
  );
  const updateDraft = useUpdateDraft();
  const currentNpub = useAtomValue(currentNpubAtom);
  const myProfileMetadata = useAtomValue(myProfileMetadataAtom);
  const myProfileStatus = useAtomValue(myProfileAtom, (my) => my.status);
  const {
    effectiveMyLightningAddress,
    effectiveProfileName,
    effectiveProfilePicture,
  } = useAtomValue(effectiveProfileAtom);

  const setIsProfileEditing = React.useCallback(
    (editing: boolean) => updateDraft({ editing }),
    [updateDraft],
  );

  const toggleProfileEditing = React.useCallback(() => {
    if (isProfileEditing) {
      updateDraft({ editing: false, initial: null });
      return;
    }

    const bestName = myProfileMetadata
      ? getBestNostrName(myProfileMetadata)
      : null;
    const initialName = bestName ?? effectiveProfileName ?? "";
    const initialLn = effectiveMyLightningAddress ?? "";

    const metaPic = (
      myProfileMetadata?.picture ??
      effectiveProfilePicture ??
      ""
    ).trim();

    const generatedPicture = buildLoreleiAvatarUrl(currentNpub ?? initialName);
    const initialPicture = metaPic || generatedPicture;
    const customPicture =
      metaPic && metaPic !== generatedPicture ? metaPic : "";
    const initialStatus = parseProfileGeneralStatus(myProfileStatus).text ?? "";

    const initial = {
      name: initialName,
      lnAddress: initialLn,
      picture: initialPicture,
      status: initialStatus,
    };
    updateDraft({
      ...initial,
      customPictureUrl: customPicture,
      editing: true,
      initial,
      pictureKind: customPicture ? "custom" : "generated",
    });
  }, [
    effectiveMyLightningAddress,
    effectiveProfileName,
    effectiveProfilePicture,
    isProfileEditing,
    myProfileMetadata,
    myProfileStatus,
    currentNpub,
    updateDraft,
  ]);

  return { isProfileEditing, setIsProfileEditing, toggleProfileEditing };
};

/** What publishing a profile needs from the platform. */
export interface ProfileEditorPlatform {
  /** Turns a picked photo into a URL the profile can publish; an http URL passes through. */
  readonly preparePicture: (picture: string, nsec: string) => Promise<string>;
  readonly avatarCache: AvatarCache | null;
  readonly navigate: ContactsNavigate;
}

/** The profile edit form: its fields and publishing the result. */
export const useProfileEditor = ({
  avatarCache,
  navigate,
  preparePicture,
}: ProfileEditorPlatform) => {
  const { kv } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const setStatus = useSetStatus();
  const registry = React.useContext(RegistryContext);
  const draft = useAtomValue(profileDraftAtom);
  const updateDraft = useUpdateDraft();
  const updateMyProfile = useUpdateMyProfile();
  const setMyProfileMetadata = useAtomSet(myProfileMetadataAtom);
  const currentNpub = useAtomValue(currentNpubAtom);
  const currentNsec = useAtomValue(currentNsecAtom);
  const myProfileMetadata = useAtomValue(myProfileMetadataAtom);
  const { defaultLightningAddress, effectiveMyLightningAddress } =
    useAtomValue(effectiveProfileAtom);
  const owned = useAtomValue(ownedLightningAddressesAtom);
  const { isProfileEditing, setIsProfileEditing, toggleProfileEditing } =
    useProfileEditing();

  const profileEditsDirty = React.useMemo(() => {
    if (!draft.editing) return false;
    if (!draft.initial) return false;

    const initial = draft.initial;
    return (
      draft.name.trim() !== initial.name.trim() ||
      draft.lnAddress.trim() !== initial.lnAddress.trim() ||
      draft.picture.trim() !== initial.picture.trim() ||
      draft.status.trim() !== initial.status.trim()
    );
  }, [draft]);

  const ownLightningAddressInputCandidate = React.useMemo(
    () => getOwnLightningAddressInputCandidate(draft.lnAddress),
    [draft.lnAddress],
  );

  const ownLightningAddressMatchesCurrentIdentity = React.useCallback(
    (candidate: OwnLightningAddressInputCandidate): boolean => {
      const normalizedDefault = (defaultLightningAddress ?? "")
        .trim()
        .toLowerCase();
      if (
        normalizedDefault &&
        candidate.lightningAddress === normalizedDefault
      ) {
        return true;
      }

      for (const lightningAddress of owned.addresses) {
        const normalizedOwned = lightningAddress.trim().toLowerCase();
        if (normalizedOwned && candidate.lightningAddress === normalizedOwned) {
          return true;
        }
      }

      return false;
    },
    [defaultLightningAddress, owned.addresses],
  );

  const unconfirmedOwnLightningAddress = React.useMemo(() => {
    if (!ownLightningAddressInputCandidate) return null;
    if (
      ownLightningAddressInputCandidate.lightningAddress ===
      effectiveMyLightningAddress?.trim().toLowerCase()
    ) {
      return null;
    }
    if (
      ownLightningAddressMatchesCurrentIdentity(
        ownLightningAddressInputCandidate,
      )
    ) {
      return null;
    }
    return ownLightningAddressInputCandidate;
  }, [
    effectiveMyLightningAddress,
    ownLightningAddressInputCandidate,
    ownLightningAddressMatchesCurrentIdentity,
  ]);

  // Until npub.cash answered, the address may turn out to be owned: neither saved nor offered for sale.
  const unregisteredOwnLightningAddress = owned.loading
    ? null
    : unconfirmedOwnLightningAddress;
  const profileEditsSavable =
    profileEditsDirty &&
    Boolean(currentNpub) &&
    !(owned.loading && unconfirmedOwnLightningAddress);

  const profileLightningAddressToPersist =
    ownLightningAddressInputCandidate?.lightningAddress ?? draft.lnAddress;

  const { fetchProfile, publishProfile, publishStatus } = useLinkstrCommands();

  const persistProfileValues = React.useCallback(
    async ({
      lightningAddress,
      name,
      navigateToProfile,
      picture,
      status,
    }: PersistProfileValuesArgs): Promise<boolean> => {
      // Read at call time, so a second tap during the first one's publish is turned away.
      if (registry.get(profileDraftAtom).saving) return false;
      updateDraft({ saving: true });
      try {
        if (!currentNpub) {
          setStatus(t("profileMissingNpub"));
          return false;
        }

        const trimmedName = name.trim();
        const trimmedLightningAddress = lightningAddress.trim();
        const trimmedPicture = await preparePicture(
          picture,
          currentNsec ?? "",
        ).catch((error: unknown) => {
          throw new LocalizedError("listingImageUploadFailed", error);
        });
        const trimmedStatus = status.trim();
        const nextStatus = trimmedStatus || null;

        // The own pubkey is watched, so cache/state carry the newest profile.
        let prev =
          myProfileMetadata ??
          loadCachedProfile(kv, currentNpub)?.metadata ??
          null;
        if (!prev && !currentNsec) {
          const pubkey = decodeNpub(currentNpub);
          if (!pubkey) return false;
          const fetched = await fetchProfile(pubkey);
          if (Exit.isFailure(fetched))
            throw new LocalizedError("profileReadFailedTitle");
          prev = fetched.value.profile?.metadata ?? null;
        }
        const nip05 = getProfileNip05(trimmedLightningAddress, prev?.nip05);

        const nextMetadata = new ProfileMetadata({
          ...(prev
            ? Struct.omit(prev, [
                "name",
                "displayName",
                "lud16",
                "lud06",
                "nip05",
                "picture",
              ])
            : {}),
          ...(trimmedName
            ? { name: trimmedName, displayName: trimmedName }
            : {}),
          ...(trimmedLightningAddress
            ? {
                lud16: trimmedLightningAddress,
                ...(prev?.lud06 ? { lud06: prev.lud06 } : {}),
              }
            : {}),
          ...(nip05 ? { nip05 } : {}),
          ...(trimmedPicture ? { picture: trimmedPicture } : {}),
        });

        const statusExit = await untilAccepted((onAccepted) =>
          publishStatus(
            new StatusDraft({ content: nextStatus ?? "" }),
            onAccepted,
          ),
        );
        if (Exit.isFailure(statusExit)) {
          throw new Error(publishFailureName(statusExit.cause));
        }

        const profileExit = await untilAccepted((onAccepted) =>
          publishProfile(nextMetadata, onAccepted),
        );
        if (Exit.isFailure(profileExit))
          throw new Error(publishFailureName(profileExit.cause));

        saveCachedProfile(
          kv,
          currentNpub,
          nextMetadata,
          profileExit.value.sentAt,
        );
        saveCachedStatus(
          kv,
          currentNpub,
          nextStatus ?? "",
          statusExit.value.sentAt,
        );
        setMyProfileMetadata(nextMetadata);
        updateMyProfile({
          name: trimmedName || null,
          lnAddress: trimmedLightningAddress || null,
          picture: trimmedPicture || null,
          status: nextStatus,
        });
        const saved = {
          lnAddress: trimmedLightningAddress,
          name: trimmedName,
          picture: trimmedPicture,
          status: trimmedStatus,
        };
        updateDraft({ ...saved, initial: saved });

        if (!trimmedPicture || !isHttpUrl(trimmedPicture)) {
          void avatarCache?.delete(currentNpub);
        } else {
          void avatarCache?.cache(currentNpub, trimmedPicture);
        }

        if (navigateToProfile) {
          updateDraft({ editing: false, initial: null });
          navigate({ kind: "profile" });
        }

        return true;
      } catch (error) {
        reportAppLog({
          tag: "profile.saveFailed",
          summary: "Saving the own profile failed",
          payload: { error: getUnknownErrorMessage(error, "unknown") },
        });
        setStatus(t(localizedErrorKey(error, "onboardingPublishFailed")));
        return false;
      } finally {
        updateDraft({ saving: false });
      }
    },
    [
      avatarCache,
      currentNpub,
      currentNsec,
      fetchProfile,
      kv,
      myProfileMetadata,
      navigate,
      preparePicture,
      publishProfile,
      publishStatus,
      registry,
      setMyProfileMetadata,
      setStatus,
      t,
      updateDraft,
      updateMyProfile,
    ],
  );

  const saveProfileEdits = React.useCallback(async () => {
    if (unconfirmedOwnLightningAddress) {
      return;
    }

    await persistProfileValues({
      lightningAddress: profileLightningAddressToPersist,
      name: draft.name,
      navigateToProfile: true,
      picture: draft.picture,
      status: draft.status,
    });
  }, [
    profileLightningAddressToPersist,
    draft.name,
    draft.picture,
    draft.status,
    persistProfileValues,
    unconfirmedOwnLightningAddress,
  ]);

  // A bought address is saved with the rest of the form at once; nothing is left to confirm.
  const saveClaimedLightningAddress = React.useCallback(
    (lightningAddress: string): Promise<boolean> =>
      persistProfileValues({
        lightningAddress,
        name: draft.name,
        navigateToProfile: true,
        picture: draft.picture,
        status: draft.status,
      }),
    [draft.name, draft.picture, draft.status, persistProfileValues],
  );

  const shuffleProfileAvatar = React.useCallback(() => {
    updateDraft({
      pictureKind: "generated",
      picture: buildLoreleiAvatarUrl(crypto.randomUUID()),
    });
  }, [updateDraft]);

  const onProfilePhotoSelected = React.useCallback(
    (dataUrl: string) => {
      updateDraft({
        customPictureUrl: dataUrl,
        pictureKind: "custom",
        picture: dataUrl,
      });
    },
    [updateDraft],
  );

  const onProfilePhotoError = React.useCallback(
    (error: unknown) => {
      reportProfilePhotoFailed(error);
      setStatus(t(localizedErrorKey(error, "chatImageLoadFailed")));
    },
    [setStatus, t],
  );

  const setProfileEditName = React.useCallback(
    (name: string) => updateDraft({ name }),
    [updateDraft],
  );
  const setProfileEditLnAddress = React.useCallback(
    (lnAddress: string) => updateDraft({ lnAddress }),
    [updateDraft],
  );
  const setProfileEditStatus = React.useCallback(
    (status: string) => updateDraft({ status }),
    [updateDraft],
  );

  return {
    shuffleProfileAvatar,
    isProfileEditing,
    onProfilePhotoError,
    onProfilePhotoSelected,
    profileCustomPictureUrl: draft.customPictureUrl,
    profileEditLnAddress: draft.lnAddress,
    profileEditName: draft.name,
    profileEditPicture: draft.picture,
    profileEditStatus: draft.status,
    profileEditsSavable,
    profileIsSaving: draft.saving,
    unregisteredOwnLightningAddress,
    profileSelectedPictureKind: draft.pictureKind,
    saveClaimedLightningAddress,
    saveProfileEdits,
    setIsProfileEditing,
    setProfileEditLnAddress,
    setProfileEditName,
    setProfileEditStatus,
    toggleProfileEditing,
  };
};
