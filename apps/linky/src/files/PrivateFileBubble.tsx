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
import type { RenderedPdfPage } from "../platform/pdfPreview.web";
import { AttachmentViewer } from "./AttachmentViewer";
import { PdfRenderer } from "./PdfRenderer";
import { useDecryptedUri } from "./useDecryptedUri";

export function PrivateFileBubble({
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
  const [preview, setPreview] = useState<RenderedPdfPage | null>(null);
  const [open, setOpen] = useState(false);
  const [pages, setPages] = useState<ReadonlyArray<RenderedPdfPage> | null>(
    null,
  );
  const [errorText, setErrorText] = useState<string | null>(null);
  const fileName = payload.fileName ?? `${t("chatPdfMessage")}.pdf`;
  const onPrev = useCallback(
    (p: ReadonlyArray<RenderedPdfPage>) => setPreview(p[0] ?? null),
    [],
  );
  const onPrevFail = useCallback(() => setPreview(null), []);
  const onPages = useCallback(
    (p: ReadonlyArray<RenderedPdfPage>) => setPages(p),
    [],
  );
  const onPagesFail = useCallback(
    () => setErrorText(t("chatPdfLoadFailed")),
    [t],
  );

  if (decrypted !== null && !("uri" in decrypted))
    return (
      <Text variant="caption" color="$dangerText">
        {t("chatPdfLoadFailed")}
      </Text>
    );
  const dataUri = decrypted?.uri ?? null;
  const openViewer = () => {
    setErrorText(null);
    setPages(null);
    setOpen(true);
  };
  const close = () => {
    setOpen(false);
    setErrorText(null);
  };
  const size = dataUri
    ? Math.floor(((dataUri.length - dataUri.indexOf(",") - 1) * 3) / 4)
    : 0;

  return (
    <>
      {dataUri && (
        <PdfRenderer
          dataUri={dataUri}
          maxPages={1}
          targetWidth={260}
          onRendered={onPrev}
          onFailed={onPrevFail}
        />
      )}
      {preview ? (
        <Stack width="$qr" maxWidth="100%" testID="chat-pdf-preview">
          <ImageAttachment
            uri={preview.url}
            accessibilityLabel={t("chatPdfOpen")}
            errorLabel={t("chatPdfLoadFailed")}
            aspectRatio={preview.width / preview.height}
            onPress={openViewer}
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
              ? `${t("chatPdfMessage")} · ${formatBytes(size)}`
              : t("chatPdfDecrypting")
          }
          loading={!dataUri}
          onPress={dataUri ? openViewer : undefined}
        />
      )}
      {dataUri && (
        <AttachmentViewer
          open={open}
          onClose={close}
          title={fileName}
          saveLabel={t("chatPdfSave")}
          errorText={errorText}
          exported={{
            dataUri,
            fileType: payload.fileType,
            fileName,
            rumorId,
            title: t("chatPdfMessage"),
          }}
        >
          {open && (
            <PdfRenderer
              dataUri={dataUri}
              targetWidth={920}
              onRendered={onPages}
              onFailed={onPagesFail}
            />
          )}
          {pages ? (
            <Stack flex={1} width="100%">
              <DocumentPages
                pages={pages.map((p, i) => ({
                  uri: p.url,
                  accessibilityLabel: `${fileName} ${i + 1}`,
                  width: p.width,
                  height: p.height,
                }))}
              />
            </Stack>
          ) : errorText ? null : (
            <Spinner accessibilityLabel={t("chatPdfDecrypting")} />
          )}
        </AttachmentViewer>
      )}
    </>
  );
}
