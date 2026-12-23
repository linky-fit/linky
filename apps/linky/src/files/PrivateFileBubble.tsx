import type { PrivateImageMessagePayload } from "@linky-fit/linky-core/lib/privateImageMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { formatBytes } from "@linky-fit/linky-core/utils/formatting";
import {
  DocumentPages,
  FileAttachment,
  ImageAttachment,
  Spinner,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useCallback, useState } from "react";
import { isCancelledShareError } from "../platform/fileExport";
import type { RenderedPdfPage } from "../platform/pdfPreview.web";
import { saveAttachment, shareAttachment } from "./attachmentExport";
import { AttachmentLoadFailed } from "./AttachmentLoadFailed";
import { AttachmentViewer } from "./AttachmentViewer";
import { PdfRenderer } from "./PdfRenderer";
import { useDecryptedUri } from "./useDecryptedUri";

const PREVIEW_WIDTH_PX = 260;
const VIEWER_WIDTH_PX = 920;

/** The decoded size of a base64 `data:` URI. */
const dataUriSize = (uri: string): number =>
  Math.floor(((uri.length - uri.indexOf(",") - 1) * 3) / 4);

/** A message's private PDF: its first page as the preview once decrypted, its pages full screen, save and share. */
export function PrivateFileBubble({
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
  const [preview, setPreview] = useState<RenderedPdfPage | null>(null);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [viewerPages, setViewerPages] =
    useState<ReadonlyArray<RenderedPdfPage> | null>(null);
  const [pagesFailed, setPagesFailed] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileName = payload.fileName ?? `${t("chatPdfMessage")}.pdf`;
  const showPreview = useCallback(
    (pages: ReadonlyArray<RenderedPdfPage>) => setPreview(pages[0] ?? null),
    [],
  );
  const noPreview = useCallback(() => setPreview(null), []);
  const showPages = useCallback(
    (pages: ReadonlyArray<RenderedPdfPage>) => setViewerPages(pages),
    [],
  );
  const noPages = useCallback(() => setPagesFailed(true), []);

  if (decrypted !== null && !("uri" in decrypted))
    return (
      <Stack width="$qr" maxWidth="100%">
        <AttachmentLoadFailed
          title={t("chatPdfLoadFailed")}
          onRetry={decrypted.retry}
        />
      </Stack>
    );
  const dataUri = decrypted?.uri ?? null;
  const open = () => {
    setErrorText(null);
    setViewerPages(null);
    setPagesFailed(false);
    setViewerOpen(true);
  };
  const close = () => {
    setViewerOpen(false);
    setErrorText(null);
  };
  const exported =
    dataUri === null
      ? null
      : {
          dataUri,
          fileType: payload.fileType,
          fileName,
          rumorId,
          title: t("chatPdfMessage"),
        };

  return (
    <>
      {dataUri !== null ? (
        <PdfRenderer
          dataUri={dataUri}
          maxPages={1}
          targetWidth={PREVIEW_WIDTH_PX}
          onRendered={showPreview}
          onFailed={noPreview}
        />
      ) : null}
      {preview ? (
        <Stack width="$qr" maxWidth="100%" testID="chat-pdf-preview">
          <ImageAttachment
            uri={preview.url}
            accessibilityLabel={t("chatPdfOpen")}
            errorLabel={t("chatPdfLoadFailed")}
            aspectRatio={preview.width / preview.height}
            onPress={open}
          />
          <Stack
            position="absolute"
            left="$sm"
            bottom="$sm"
            maxWidth="90%"
            pointerEvents="none"
          >
            <Text
              variant="caption"
              bold
              numberOfLines={1}
              paddingHorizontal="$sm"
              paddingVertical="$xxs"
              borderRadius="$pill"
              overflow="hidden"
              backgroundColor="$surfaceRaised"
            >
              {fileName}
            </Text>
          </Stack>
        </Stack>
      ) : (
        <FileAttachment
          name={fileName}
          meta={
            dataUri
              ? `${t("chatPdfMessage")} · ${formatBytes(dataUriSize(dataUri))}`
              : t("chatPdfDecrypting")
          }
          loading={dataUri === null}
          onPress={dataUri ? open : undefined}
        />
      )}
      {exported !== null ? (
        <AttachmentViewer
          open={viewerOpen}
          onClose={close}
          title={fileName}
          backLabel={t("chatImageBackToChat")}
          errorText={errorText ?? (pagesFailed ? t("chatPdfLoadFailed") : null)}
          actions={[
            {
              icon: "Download",
              label: t("chatPdfSave"),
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
            <PdfRenderer
              dataUri={exported.dataUri}
              targetWidth={VIEWER_WIDTH_PX}
              onRendered={showPages}
              onFailed={noPages}
            />
          ) : null}
          {viewerPages ? (
            <Stack flex={1} width="100%">
              <DocumentPages
                pages={viewerPages.map((page, index) => ({
                  uri: page.url,
                  accessibilityLabel: `${fileName} ${index + 1}`,
                  width: page.width,
                  height: page.height,
                }))}
              />
            </Stack>
          ) : pagesFailed ? null : (
            <Spinner accessibilityLabel={t("chatPdfDecrypting")} />
          )}
        </AttachmentViewer>
      ) : null}
    </>
  );
}
