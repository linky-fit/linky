import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { ImageAttachment, LoadingState, Stack } from "@linky-fit/ui";
import { useState } from "react";
import { isCancelledShareError } from "../platform/fileExport";
import { saveAttachment, shareAttachment } from "./attachmentExport";
import { AttachmentLoadFailed } from "./AttachmentLoadFailed";
import { AttachmentViewer } from "./AttachmentViewer";
import { useDecryptedUri } from "./useDecryptedUri";
import { ZoomableImage } from "./ZoomableImage";

/** A message's private image, decrypted into memory and opened full screen with zoom, save and share. */
export function PrivateImageBubble({
  payload,
  rumorId,
  shown,
}: {
  readonly payload: PrivateImageMessagePayload;
  readonly rumorId: string | null;
  /** False until the message was on screen, as the Vite app loads it only near the viewport. */
  readonly shown: boolean;
}) {
  const { t } = useTranslation();
  const decrypted = useDecryptedUri(payload, shown);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const aspectRatio =
    payload.width && payload.height ? payload.width / payload.height : 1;

  if (decrypted !== null && !("uri" in decrypted))
    return (
      <Stack width="$qr" maxWidth="100%">
        <AttachmentLoadFailed
          title={t("chatImageLoadFailed")}
          onRetry={decrypted.retry}
        />
      </Stack>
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

  const exported = {
    dataUri: decrypted.uri,
    fileType: payload.fileType,
    rumorId,
    title: t("chatImageMessage"),
  };
  const close = () => {
    setViewerOpen(false);
    setErrorText(null);
  };
  return (
    <>
      <Stack width="$qr" maxWidth="100%">
        <ImageAttachment
          uri={decrypted.uri}
          accessibilityLabel={t("chatImageOpen")}
          errorLabel={t("chatImageLoadFailed")}
          aspectRatio={aspectRatio}
          onPress={() => {
            setErrorText(null);
            setViewerOpen(true);
          }}
        />
      </Stack>
      <AttachmentViewer
        open={viewerOpen}
        onClose={close}
        title={t("chatImageMessage")}
        backLabel={t("chatImageBackToChat")}
        errorText={errorText}
        actions={[
          {
            icon: "Download",
            label: t("chatImageSave"),
            onPress: () => {
              setErrorText(null);
              void saveAttachment(exported).catch(() =>
                setErrorText(t("chatAttachmentSaveFailed")),
              );
            },
          },
          {
            icon: "Share2",
            label: t("share"),
            onPress: () => {
              setErrorText(null);
              void shareAttachment(exported).catch((error: unknown) => {
                if (!isCancelledShareError(error))
                  setErrorText(t("shareUnavailable"));
              });
            },
          },
        ]}
      >
        {viewerOpen ? (
          <ZoomableImage uri={decrypted.uri} label={t("chatImageMessage")} />
        ) : null}
      </AttachmentViewer>
    </>
  );
}
