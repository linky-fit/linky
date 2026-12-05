import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { useEffectiveProfile } from "@linky-fit/linky-core/react/profile/useEffectiveProfile";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell/overlays";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { optimizeCaseInsensitiveQrPayload } from "@linky-fit/linky-core/utils/qrPayload";
import { Avatar, Dialog, QRCode, Stack, Text } from "@linky-fit/ui";
import { useScreenUpsideDown } from "../platform/screenUpsideDown";

/**
 * Full-screen contact card shown while the phone is held top-down towards
 * another person. The content is rotated so they read it upright, unless the
 * system already rotated the whole screen for them.
 */
export function ProfileShareOverlay() {
  const { t } = useTranslation();
  const [open, setOpen] = useAtom(profileShareOverlayOpenAtom);
  const npub = useAtomValue(currentNpubAtom);
  const { effectiveProfileName, effectiveProfilePicture } =
    useEffectiveProfile();
  const screenUpsideDown = useScreenUpsideDown();
  if (!open || !npub) return null;
  const displayName = effectiveProfileName ?? formatShortNpub(npub);
  const close = () => setOpen(false);
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close();
      }}
      title={t("myNpubQr")}
      hideTitle
      fullScreen
    >
      <Stack flex={1} justifyContent="center" onPress={close}>
        <Stack
          alignItems="center"
          rotate={screenUpsideDown ? "0deg" : "180deg"}
        >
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
