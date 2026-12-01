import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useProfileEditor,
  type ProfileEditorPlatform,
} from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { isHttpUrl } from "@linky-fit/linky-core/utils/validation";
import {
  Avatar,
  Button,
  EmptyState,
  IconButton,
  LoadingState,
  OptionTile,
  Stack,
  TextField,
  useTourTarget,
} from "@linky-fit/ui";
import { useEffect, useMemo } from "react";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { AppScreen } from "../navigation/AppScreen";
import { useOwnProfileRead } from "./useOwnProfileRead";

const ROUTE = { kind: "profileEdit" } as const;

// Until the photo picker arrives, a profile only takes picture URLs, such as the generated avatar.
const preparePicture = async (picture: string): Promise<string> => {
  const value = picture.trim();
  if (value && !isHttpUrl(value)) throw new Error("profile-picture-invalid");
  return value;
};

/** Editing the own profile's picture, name, lightning address and status, published on save. */
export function ProfileEditScreen() {
  const lnAddressTarget = useTourTarget("profile-ln-address");
  const { t } = useTranslation();
  const navigate = useContactsNavigate(ROUTE);
  const platform = useMemo<ProfileEditorPlatform>(
    () => ({ avatarCache: null, navigate, preparePicture }),
    [navigate],
  );
  const editor = useProfileEditor(platform);
  const npub = useAtomValue(currentNpubAtom);
  const profile = useEffectiveProfile();
  const owned = useAtomValue(ownedLightningAddressesAtom);
  const profileRead = useOwnProfileRead();
  const isRead = profileRead.read === "read";
  const { isProfileEditing, setIsProfileEditing, toggleProfileEditing } =
    editor;

  useEffect(() => {
    if (isRead && !isProfileEditing) toggleProfileEditing();
  }, [isProfileEditing, isRead, toggleProfileEditing]);
  useEffect(() => () => setIsProfileEditing(false), [setIsProfileEditing]);

  const restoreLightningAddress =
    owned.addresses
      .map((address) => address.trim().toLowerCase())
      .find(Boolean) ??
    profile.derivedProfile?.lnAddress ??
    null;
  const canRestore =
    restoreLightningAddress !== null &&
    editor.profileEditLnAddress.trim().toLowerCase() !==
      restoreLightningAddress;
  const canSave =
    editor.profileEditsSavable && !editor.unregisteredOwnLightningAddress;
  const previewName =
    editor.profileEditName.trim() ||
    profile.effectiveProfileName ||
    (npub ? formatShortNpub(npub) : "");

  if (profileRead.read === "failed")
    return (
      <AppScreen route={ROUTE}>
        <EmptyState
          icon="CircleAlert"
          title={t("profileReadFailedTitle")}
          description={t("profileReadFailedBody")}
          action={
            <Button onPress={profileRead.retry} testID="profile-read-retry">
              {t("profileReadRetry")}
            </Button>
          }
        />
      </AppScreen>
    );
  if (!isRead || !isProfileEditing)
    return (
      <AppScreen route={ROUTE}>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );
  return (
    <AppScreen
      route={ROUTE}
      footer={
        canSave ? (
          <Button
            icon="Save"
            loading={editor.profileIsSaving}
            onPress={() => void editor.saveProfileEdits()}
            testID="profile-save"
          >
            {t("saveChanges")}
          </Button>
        ) : undefined
      }
    >
      <Stack gap="$md" testID="profile-edit">
        <Stack alignItems="center">
          <Avatar
            name={previewName}
            uri={
              (editor.profileEditPicture || profile.effectiveProfilePicture) ??
              undefined
            }
            size="lg"
          />
        </Stack>
        <OptionTile
          icon="RefreshCcw"
          label={t("shuffleAvatar")}
          selected={editor.profileSelectedPictureKind === "generated"}
          onPress={editor.shuffleProfileAvatar}
        />
        <TextField
          label={t("name")}
          value={editor.profileEditName}
          onChangeText={editor.setProfileEditName}
          placeholder={t("name")}
          testID="profile-edit-name"
        />
        <Stack ref={lnAddressTarget}>
          <TextField
            label={t("lightningAddress")}
            value={editor.profileEditLnAddress}
            onChangeText={editor.setProfileEditLnAddress}
            placeholder={t("lightningAddress")}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            testID="profile-edit-ln-address"
            trailing={
              canRestore ? (
                <IconButton
                  icon="RefreshCcw"
                  size="sm"
                  accessibilityLabel={t("restore")}
                  onPress={() =>
                    editor.setProfileEditLnAddress(restoreLightningAddress)
                  }
                />
              ) : null
            }
          />
        </Stack>
        <TextField
          label={t("status")}
          value={editor.profileEditStatus}
          onChangeText={editor.setProfileEditStatus}
          testID="profile-edit-status"
        />
      </Stack>
    </AppScreen>
  );
}
