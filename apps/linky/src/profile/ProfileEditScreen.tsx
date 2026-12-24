import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useProfileEditor,
  type ProfileEditorPlatform,
} from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useOwnLightningAddressPurchase } from "@linky-fit/linky-core/react/profile/useOwnLightningAddressPurchase";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ownedLightningAddressesAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  currentNpubAtom,
  externalSignerAtom,
} from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import {
  Avatar,
  Button,
  EmptyState,
  Form,
  Icon,
  IconButton,
  LoadingState,
  OptionTile,
  Row,
  Stack,
  SubmitButton,
  Text,
  TextField,
  useTourTarget,
} from "@linky-fit/ui";
import { useEffect, useMemo, useRef, type ComponentRef } from "react";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { uploadProfilePicture } from "../files/privateFileUpload";
import { AppScreen } from "../navigation/AppScreen";
import { OwnAddressClaimNote } from "./OwnAddressClaimNote";
import { OwnLightningAddressClaimedDialog } from "./OwnLightningAddressClaimedDialog";
import { useAvatarPhoto } from "./useAvatarPhoto";
import { useOwnProfileRead } from "./useOwnProfileRead";

const ROUTE = { kind: "profileEdit" } as const;

/** Editing the own profile's picture, name, lightning address and status, published on save. */
export function ProfileEditScreen() {
  const lnAddressTarget = useTourTarget("profile-ln-address");
  const { t } = useTranslation();
  const navigate = useContactsNavigate(ROUTE);
  const platform = useMemo<ProfileEditorPlatform>(
    () => ({
      avatarCache: null,
      navigate,
      preparePicture: uploadProfilePicture,
    }),
    [navigate],
  );
  const editor = useProfileEditor(platform);
  const photo = useAvatarPhoto({
    onSelected: editor.onProfilePhotoSelected,
    onError: editor.onProfilePhotoError,
  });
  const external = useAtomValue(externalSignerAtom);
  const npub = useAtomValue(currentNpubAtom);
  const profile = useEffectiveProfile();
  const owned = useAtomValue(ownedLightningAddressesAtom);
  const profileRead = useOwnProfileRead();
  const isRead = profileRead.read === "read";
  const { isProfileEditing, setIsProfileEditing, toggleProfileEditing } =
    editor;
  const ownAddress = useOwnLightningAddressPurchase(editor);
  const lnInputRef = useRef<ComponentRef<typeof TextField>>(null);

  useEffect(() => {
    if (isRead && !isProfileEditing) toggleProfileEditing();
  }, [isProfileEditing, isRead, toggleProfileEditing]);
  useEffect(() => () => setIsProfileEditing(false), [setIsProfileEditing]);

  const restoreLightningAddress =
    owned.addresses
      .map((address) => address.trim().toLowerCase())
      .find(Boolean) ??
    (external ? null : profile.derivedProfile?.lnAddress) ??
    null;
  const canRestore =
    restoreLightningAddress !== null &&
    editor.profileEditLnAddress.trim().toLowerCase() !==
      restoreLightningAddress;
  // In own-address mode there is nothing to save until a username is bought.
  const canSave =
    editor.profileEditsSavable &&
    !editor.unregisteredOwnLightningAddress &&
    !(ownAddress.ownAddressMode && !ownAddress.isOwnAddressDraft);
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
    <Form flex={1} gap="$none" onSubmit={() => void editor.saveProfileEdits()}>
      <AppScreen
        route={ROUTE}
        footer={
          canSave ? (
            <SubmitButton
              icon="Save"
              loading={editor.profileIsSaving}
              testID="profile-save"
            >
              {t("saveChanges")}
            </SubmitButton>
          ) : undefined
        }
      >
        <Stack gap="$md" testID="profile-edit">
          <Stack alignItems="center">
            <Avatar
              name={previewName}
              uri={
                (editor.profileEditPicture ||
                  profile.effectiveProfilePicture) ??
                undefined
              }
              size="lg"
            />
          </Stack>
          {photo.ui}
          <Row gap="$sm" alignItems="stretch">
            <OptionTile
              flex={1}
              icon="RefreshCcw"
              label={t("shuffleAvatar")}
              selected={editor.profileSelectedPictureKind === "generated"}
              onPress={editor.shuffleProfileAvatar}
            />
            <OptionTile
              flex={1}
              label={t("profileUploadPhoto")}
              leading={
                editor.profileCustomPictureUrl ? (
                  <Avatar
                    name={t("profileUploadPhoto")}
                    uri={editor.profileCustomPictureUrl}
                    size="sm"
                  />
                ) : (
                  <Icon name="Plus" size="lg" />
                )
              }
              selected={editor.profileSelectedPictureKind === "custom"}
              disabled={!!external}
              onPress={photo.pick}
            />
          </Row>
          <TextField
            label={t("name")}
            value={editor.profileEditName}
            onChangeText={editor.setProfileEditName}
            placeholder={t("name")}
            testID="profile-edit-name"
          />
          <Stack ref={lnAddressTarget} gap="$sm">
            <TextField
              ref={lnInputRef}
              label={t("lightningAddress")}
              value={
                ownAddress.ownAddressMode
                  ? ownAddress.ownAddressUsername
                  : editor.profileEditLnAddress
              }
              onChangeText={ownAddress.changeLnAddress}
              placeholder={
                ownAddress.ownAddressMode ? t("name") : t("lightningAddress")
              }
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              error={ownAddress.error ?? undefined}
              testID="profile-edit-ln-address"
              trailing={
                <Row alignItems="center" gap="$xs">
                  {ownAddress.ownAddressMode ? (
                    <Text
                      variant="caption"
                      color="$colorMuted"
                      numberOfLines={1}
                      testID="profile-own-ln-address-suffix"
                    >
                      {ownAddress.ownAddressSuffix}
                    </Text>
                  ) : null}
                  {canRestore ? (
                    <IconButton
                      icon="RefreshCcw"
                      size="sm"
                      fullTouchTarget
                      accessibilityLabel={t("restore")}
                      onPress={() =>
                        ownAddress.restoreLnAddress(restoreLightningAddress)
                      }
                    />
                  ) : null}
                </Row>
              }
            />
            <OwnAddressClaimNote />
            {!ownAddress.purchaseEnabled ? (
              editor.unregisteredOwnLightningAddress?.issue === null && (
                <Text variant="caption" color="$colorMuted">
                  {t("claimOwnLightningAddressUnavailable")}
                </Text>
              )
            ) : ownAddress.ownAddressMode || ownAddress.isOwnAddressDraft ? (
              <Button
                alignSelf="flex-start"
                loading={ownAddress.confirming}
                disabled={ownAddress.purchaseDisabled}
                tooltip={
                  ownAddress.insufficientBalance
                    ? t("payInsufficient")
                    : undefined
                }
                testID="profile-own-ln-address-purchase"
                onPress={() => void ownAddress.purchase()}
              >
                {ownAddress.purchaseLabel}
              </Button>
            ) : (
              <Button
                alignSelf="flex-start"
                variant="secondary"
                icon="Zap"
                testID="profile-own-ln-address"
                onPress={() => {
                  ownAddress.startOwnAddress();
                  const input = lnInputRef.current;
                  if (input !== null && "focus" in input) input.focus();
                }}
              >
                {t("claimOwnLightningAddressStart")}
              </Button>
            )}
          </Stack>
          <TextField
            label={t("status")}
            value={editor.profileEditStatus}
            onChangeText={editor.setProfileEditStatus}
            testID="profile-edit-status"
          />
        </Stack>
        <OwnLightningAddressClaimedDialog />
      </AppScreen>
    </Form>
  );
}
