import { useAtomValue } from "@linky-fit/linkstr-react";
import { parseProfileGeneralStatus } from "@linky-fit/linky-core/lib/nostrStatus";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  myProfileAtom,
  ownedLightningAddressesAtom,
} from "@linky-fit/linky-core/state/contacts/profiles";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import {
  formatShortLightningAddress,
  formatShortNpub,
} from "@linky-fit/linky-core/utils/formatting";
import { buildOwnProfileShareUrl } from "@linky-fit/linky-core/utils/profileShareUrl";
import {
  Avatar,
  Button,
  EmptyState,
  ListRow,
  QRCode,
  Sheet,
  Stack,
  Text,
  type IconName,
  useTourTarget,
} from "@linky-fit/ui";
import { useState } from "react";
import { OwnLightningAddressClaimedDialog } from "./OwnLightningAddressClaimedDialog";
import { canShareText, useCopyText, useShareText } from "../contacts/clipboard";
import { canWriteNfc } from "../nfc/nfc";
import { NfcReplacesAllNote } from "../nfc/NfcWriteDialog";
import { useWriteProfileToNfc } from "../nfc/useNfcWrite";

/** The user's own profile: picture, name, the npub as a QR code, the lightning address and sharing. */
export function ProfileView() {
  const qrTarget = useTourTarget("profile-qr");
  const { t } = useTranslation();
  const copyText = useCopyText();
  const shareText = useShareText();
  const npub = useAtomValue(currentNpubAtom);
  const profile = useEffectiveProfile();
  const status = useAtomValue(myProfileAtom, (my) => my.status);
  const owned = useAtomValue(
    ownedLightningAddressesAtom,
    (addresses) => addresses.addresses,
  );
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
        <>
          <Button
            variant="secondary"
            size="sm"
            icon="Radio"
            testID="profile-nfc"
            onPress={() => void nfc.writeProfile(npub)}
          >
            {t("uploadProfileToNfc")}
          </Button>
          <NfcReplacesAllNote />
        </>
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
        {actions.map((action) => (
          <ListRow
            key={action.label}
            testID="profile-share-action"
            icon={action.icon}
            title={action.label}
            chevron={false}
            onPress={() => {
              setShareOpen(false);
              void action.run();
            }}
          />
        ))}
      </Sheet>
    </Stack>
  );
}
