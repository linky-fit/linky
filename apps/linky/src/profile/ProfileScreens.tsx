import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { parseProfileGeneralStatus } from "@linky-fit/linky-core/lib/nostrStatus";
import {
  claimRefusalText,
  useOwnAddressClaimGiveUp,
  useOwnAddressClaimStore,
} from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useOwnLightningAddressPurchase } from "@linky-fit/linky-core/react/profile/useOwnLightningAddressPurchase";
import {
  useProfileEditor,
  type ProfileEditorPlatform,
} from "@linky-fit/linky-core/react/profile/useProfileEditor";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { PendingOwnAddressClaim } from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import {
  claimedOwnLightningAddressAtom,
  myProfileAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell/overlays";
import {
  formatShortLightningAddress,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { buildOwnProfileShareUrl } from "@linky-fit/linky-core/utils/profileShareUrl";
import { optimizeCaseInsensitiveQrPayload } from "@linky-fit/linky-core/utils/qrPayload";
import {
  Avatar,
  Button,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  ListRow,
  LoadingState,
  OptionTile,
  Pill,
  QRCode,
  Row,
  Sheet,
  Stack,
  Text,
  TextField,
  useTourTarget,
  type IconName,
} from "@linky-fit/ui";
import { useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { canShareText, useCopyText, useShareText } from "../contacts/clipboard";
import { useContactsNavigate } from "../contacts/useContactsNavigate";
import { uploadProfilePicture } from "../files/privateFileUpload";
import { AppScreen } from "../navigation/AppScreen";
import { canWriteNfc } from "../nfc/nfc";
import { useWriteProfileToNfc } from "../nfc/useNfcWrite";
import { useScreenUpsideDown } from "../platform/screenUpsideDown";
import { useAvatarPhoto, useOwnProfileRead } from "./useAvatarPhoto";

const EDIT_ROUTE = { kind: "profileEdit" } as const;

function OwnLightningAddressClaimedDialog() {
  const { t } = useTranslation();
  const [address, setAddress] = useAtom(claimedOwnLightningAddressAtom);
  if (address === null) return null;
  const close = () => setAddress(null);
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
      title={t("claimOwnLightningAddressCongratsTitle")}
      testID="profile-own-ln-address-claimed"
      actions={
        <Button onPress={close}>
          {t("claimOwnLightningAddressCongratsAction")}
        </Button>
      }
    >
      <Stack gap="$md" alignItems="center">
        <Pill label={address} leading={<Icon name="Zap" />} />
        <Text color="$colorSubtle" textAlign="center">
          {t("claimOwnLightningAddressCongratsBody")}
        </Text>
      </Stack>
    </Dialog>
  );
}

function OwnAddressClaimNote() {
  const { t } = useTranslation();
  const { claim } = useOwnAddressClaimStore();
  const { available, giveUp } = useOwnAddressClaimGiveUp();
  const [confirming, setConfirming] = useState<PendingOwnAddressClaim | null>(
    null,
  );
  if (claim === null) return null;
  const status =
    claim.phase === "named"
      ? t("claimOwnLightningAddressProfilePending")
      : claim.refusal === undefined
        ? t("claimOwnLightningAddressUnpaid")
        : claimRefusalText(t, claim.refusal);
  return (
    <Stack gap="$xs" alignItems="flex-start">
      <Text
        variant="caption"
        color="$colorMuted"
        testID="profile-own-ln-address-pending"
      >
        {`${claim.lightningAddress}: ${status}`}
      </Text>
      {available ? (
        <Button
          variant="secondary"
          size="sm"
          testID="profile-own-ln-address-give-up"
          onPress={() => setConfirming(claim)}
        >
          {t("claimOwnLightningAddressGiveUp")}
        </Button>
      ) : null}
      <Dialog
        open={confirming !== null}
        onOpenChange={(o) => {
          if (!o) setConfirming(null);
        }}
        title={claim.lightningAddress}
        description={t("claimOwnLightningAddressGiveUpBody")}
        actions={
          <>
            <Button
              variant="danger"
              testID="profile-own-ln-address-give-up-confirm"
              onPress={() => {
                if (confirming !== null) void giveUp(confirming);
                setConfirming(null);
              }}
            >
              {t("claimOwnLightningAddressGiveUp")}
            </Button>
            <Button variant="secondary" onPress={() => setConfirming(null)}>
              {t("back")}
            </Button>
          </>
        }
      />
    </Stack>
  );
}

export function ProfileView() {
  const qrTarget = useTourTarget("profile-qr");
  const { t } = useTranslation();
  const copyText = useCopyText();
  const shareText = useShareText();
  const npub = useAtomValue(currentNpubAtom);
  const profile = useEffectiveProfile();
  const status = useAtomValue(myProfileAtom, (m) => m.status);
  const owned = useAtomValue(ownedLightningAddressesAtom, (a) => a.addresses);
  const [shareOpen, setShareOpen] = useState(false);
  const nfc = useWriteProfileToNfc();
  if (!npub) return <EmptyState title={t("profileMissingNpub")} />;
  const displayName = profile.effectiveProfileName ?? formatShortNpub(npub);
  const lnAddress = profile.effectiveMyLightningAddress;
  const shareUrl = buildOwnProfileShareUrl(npub, lnAddress, owned);
  const statusText = parseProfileGeneralStatus(status).text;
  const actions: ReadonlyArray<{
    icon: IconName;
    label: string;
    run: () => Promise<void>;
  }> = [
    {
      icon: "Copy",
      label: t("copyProfileLink"),
      run: () => copyText(shareUrl),
    },
    { icon: "Copy", label: t("copyNpub"), run: () => copyText(npub) },
    ...(canShareText()
      ? [
          {
            icon: "Share2" as const,
            label: t("share"),
            run: () => shareText(shareUrl),
          },
        ]
      : []),
  ];
  return (
    <Stack alignItems="center" gap="$sm" testID="profile-detail">
      <Avatar
        name={displayName}
        uri={profile.effectiveProfilePicture ?? undefined}
        size="lg"
      />
      <Text variant="display" textAlign="center" testID="profile-name">
        {displayName}
      </Text>
      <Stack ref={qrTarget}>
        <QRCode
          value={npub}
          accessibilityLabel={t("copy")}
          tooltip={t("copy")}
          onPress={() => void copyText(npub)}
        />
      </Stack>
      {lnAddress ? (
        <Button
          variant="ghost"
          size="sm"
          icon="Zap"
          aria-label={t("lightningAddress")}
          onPress={() => void copyText(lnAddress)}
        >
          {formatShortLightningAddress(lnAddress)}
        </Button>
      ) : null}
      <Button
        icon="Share2"
        borderRadius="$pill"
        onPress={() => setShareOpen(true)}
        testID="profile-share"
      >
        {t("shareProfile")}
      </Button>
      {canWriteNfc() ? (
        <Button
          variant="secondary"
          size="sm"
          icon="Radio"
          testID="profile-nfc"
          onPress={() => void nfc.writeProfile()}
        >
          {t("uploadProfileToNfc")}
        </Button>
      ) : null}
      {nfc.dialog}
      {statusText ? (
        <Text color="$colorMuted" textAlign="center" testID="profile-status">
          {statusText}
        </Text>
      ) : null}
      <OwnLightningAddressClaimedDialog />
      <Sheet
        open={shareOpen}
        onOpenChange={setShareOpen}
        title={t("shareProfile")}
      >
        {actions.map((a) => (
          <ListRow
            key={a.label}
            testID="profile-share-action"
            icon={a.icon}
            title={a.label}
            chevron={false}
            onPress={() => {
              setShareOpen(false);
              void a.run();
            }}
          />
        ))}
      </Sheet>
    </Stack>
  );
}

export function ProfileEditScreen() {
  const lnAddressTarget = useTourTarget("profile-ln-address");
  const { t } = useTranslation();
  const navigate = useContactsNavigate(EDIT_ROUTE);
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

  const restoreLn =
    owned.addresses.map((a) => a.trim().toLowerCase()).find(Boolean) ??
    profile.derivedProfile?.lnAddress ??
    null;
  const canRestore =
    restoreLn !== null &&
    editor.profileEditLnAddress.trim().toLowerCase() !== restoreLn;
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
      <AppScreen route={EDIT_ROUTE}>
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
      <AppScreen route={EDIT_ROUTE}>
        <LoadingState label={t("loading")} />
      </AppScreen>
    );

  return (
    <AppScreen
      route={EDIT_ROUTE}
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
                    onPress={() => ownAddress.restoreLnAddress(restoreLn)}
                  />
                ) : null}
              </Row>
            }
          />
          <OwnAddressClaimNote />
          {ownAddress.ownAddressMode || ownAddress.isOwnAddressDraft ? (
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
  );
}

export function ProfileShareOverlay() {
  const { t } = useTranslation();
  const [open, setOpen] = useAtom(profileShareOverlayOpenAtom);
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const upsideDown = useScreenUpsideDown();
  if (!open || !npub) return null;
  const displayName = effectiveProfileName ?? formatShortNpub(npub);
  const close = () => setOpen(false);
  return (
    <Dialog
      open
      onOpenChange={(n) => {
        if (!n) close();
      }}
      title={t("myNpubQr")}
      hideTitle
      fullScreen
    >
      <Stack flex={1} justifyContent="center" onPress={close}>
        <Stack alignItems="center" rotate={upsideDown ? "0deg" : "180deg"}>
          <Avatar
            name={displayName}
            uri={effectiveProfilePicture ?? undefined}
            size="lg"
          />
          <Text variant="display" textAlign="center">
            {displayName}
          </Text>
          <QRCode
            value={optimizeCaseInsensitiveQrPayload(npub)}
            accessibilityLabel={t("myNpubQr")}
          />
        </Stack>
      </Stack>
    </Dialog>
  );
}
