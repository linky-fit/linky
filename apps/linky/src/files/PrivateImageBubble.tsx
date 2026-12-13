import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ImageAttachment, LoadingState, Stack, Text } from "@linky-fit/ui";
import { useState } from "react";
import { AttachmentViewer } from "./AttachmentViewer";
import { useDecryptedUri } from "./useDecryptedUri";
import { ZoomableImage } from "./ZoomableImage";

export function PrivateImageBubble({
  payload,
  rumorId,
  shown,
}: {
  readonly payload: PrivateImageMessagePayload;
  readonly rumorId: string | null;
  readonly shown: boolean;
}) {
  const { t } = useTranslation();
  const decrypted = useDecryptedUri(payload, shown);
  const [viewerOpen, setViewerOpen] = useState(false);
  const aspectRatio =
    payload.width && payload.height ? payload.width / payload.height : 1;

  if (decrypted !== null && !("uri" in decrypted))
    return (
      <Text variant="caption" color="$dangerText">
        {t("chatImageLoadFailed")}
      </Text>
    );
  if (decrypted === null)
    return (
      <Stack
        width="$qr"
        maxWidth="100%"
        aspectRatio={aspectRatio}
        alignItems="center"
        justifyContent="center"
        borderRadius="$control"
        backgroundColor="$neutralSoft"
      >
        <LoadingState label={t("chatImageDecrypting")} />
      </Stack>
    );

  return (
    <>
      <Stack width="$qr" maxWidth="100%">
        <ImageAttachment
          uri={decrypted.uri}
          accessibilityLabel={t("chatImageOpen")}
          errorLabel={t("chatImageLoadFailed")}
          aspectRatio={aspectRatio}
          onPress={() => setViewerOpen(true)}
        />
      </Stack>
      <AttachmentViewer
        open={viewerOpen}
        onClose={() => setViewerOpen(false)}
        title={t("chatImageMessage")}
        saveLabel={t("chatImageSave")}
        exported={{
          dataUri: decrypted.uri,
          fileType: payload.fileType,
          rumorId,
          title: t("chatImageMessage"),
        }}
      >
        {viewerOpen ? (
          <ZoomableImage uri={decrypted.uri} label={t("chatImageMessage")} />
        ) : null}
      </AttachmentViewer>
    </>
  );
}
