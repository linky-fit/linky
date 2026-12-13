import * as LC from "@linky-fit/linky-core/lib/chat";
import * as RM from "@linky-fit/linky-core/react/misc";
import { formatBytes } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as R from "react";
import type { RenderedPdfPage } from "../platform/browserMedia.web";
import * as PF from "../platform/files";
import * as Att from "./attachments";
import { PdfRenderer } from "./PdfRenderer";
import { ZoomableImage } from "./ZoomableImage";
const h = R.createElement;
type BubbleProps = {
  readonly payload: LC.PrivateImageMessagePayload;
  readonly rumorId: string | null;
  readonly shown: boolean;
};
const errText = (s: string) =>
  h(UI.Text, { variant: "caption", color: "$dangerText" }, s);
export function AttachmentViewer({
  open,
  onClose,
  title,
  saveLabel,
  exported,
  errorText = null,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  saveLabel: string;
  exported: Att.AttachmentExport;
  errorText?: string | null;
  children: R.ReactNode;
}) {
  const { t } = RM.useTranslation();
  const [shareError, setShareError] = R.useState<string | null>(null);
  const error = shareError ?? errorText;
  const close = () => {
    setShareError(null);
    onClose();
  };
  const onShare = () => {
    setShareError(null);
    void Att.shareAttachment(exported).catch((e: unknown) => {
      if (!PF.isCancelledShareError(e)) setShareError(t("shareUnavailable"));
    });
  };
  const btn = (icon: UI.IconName, label: string, onPress: () => void) =>
    h(UI.Button, { variant: "secondary", icon, flex: 1, onPress }, label);
  return (
    <UI.Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title={title}
      hideTitle
      fullScreen
      testID="attachment-viewer"
      actions={
        <UI.Stack
          gap="$sm"
          width="100%"
          maxWidth="$sheetWidth"
          alignSelf="center"
        >
          {error &&
            h(
              UI.Text,
              {
                variant: "label",
                color: "$dangerText",
                textAlign: "center",
                role: "status",
              },
              error,
            )}
          <UI.Row gap="$sm">
            {btn(
              "Download",
              saveLabel,
              () => void Att.saveAttachment(exported),
            )}
            {btn("Share2", t("share"), onShare)}
          </UI.Row>
        </UI.Stack>
      }
    >
      <UI.Stack flex={1} minHeight={0} gap="$md">
        <UI.Row width="100%" maxWidth="$contentWidth" alignSelf="center">
          <UI.IconButton
            icon="ChevronLeft"
            accessibilityLabel={t("chatImageBackToChat")}
            onPress={close}
          />
        </UI.Row>
        <UI.Stack
          flex={1}
          minHeight={0}
          alignItems="center"
          justifyContent="center"
          overflow="hidden"
          onPress={close}
        >
          {children}
        </UI.Stack>
      </UI.Stack>
    </UI.Dialog>
  );
}
export function PrivateFileBubble({ payload, rumorId, shown }: BubbleProps) {
  const { t } = RM.useTranslation();
  const dec = Att.useDecryptedUri(payload, shown);
  const [preview, setPreview] = R.useState<RenderedPdfPage | null>(null);
  const [open, setOpen] = R.useState(false);
  const [pages, setPages] = R.useState<ReadonlyArray<RenderedPdfPage> | null>(
    null,
  );
  const [errorText, setErrorText] = R.useState<string | null>(null);
  const fileName = payload.fileName ?? `${t("chatPdfMessage")}.pdf`;
  if (dec !== null && !("uri" in dec)) return errText(t("chatPdfLoadFailed"));
  const dataUri = dec?.uri ?? null;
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
          onRendered={(p) => setPreview(p[0] ?? null)}
          onFailed={() => setPreview(null)}
        />
      )}
      {preview ? (
        <UI.Stack width="$qr" maxWidth="100%" testID="chat-pdf-preview">
          <UI.ImageAttachment
            uri={preview.url}
            accessibilityLabel={t("chatPdfOpen")}
            errorLabel={t("chatPdfLoadFailed")}
            aspectRatio={preview.width / preview.height}
            onPress={openViewer}
          />
          <UI.Stack
            position="absolute"
            left="$sm"
            bottom="$sm"
            maxWidth="90%"
            pointerEvents="none"
          >
            <UI.Text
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
            </UI.Text>
          </UI.Stack>
        </UI.Stack>
      ) : (
        <UI.FileAttachment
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
              onRendered={setPages}
              onFailed={() => setErrorText(t("chatPdfLoadFailed"))}
            />
          )}
          {pages ? (
            <UI.Stack flex={1} width="100%">
              <UI.DocumentPages
                pages={pages.map((p, i) => ({
                  uri: p.url,
                  accessibilityLabel: `${fileName} ${i + 1}`,
                  width: p.width,
                  height: p.height,
                }))}
              />
            </UI.Stack>
          ) : (
            !errorText && (
              <UI.Spinner accessibilityLabel={t("chatPdfDecrypting")} />
            )
          )}
        </AttachmentViewer>
      )}
    </>
  );
}
export function PrivateImageBubble({ payload, rumorId, shown }: BubbleProps) {
  const { t } = RM.useTranslation();
  const dec = Att.useDecryptedUri(payload, shown);
  const [open, setOpen] = R.useState(false);
  const ratio =
    payload.width && payload.height ? payload.width / payload.height : 1;
  if (dec !== null && !("uri" in dec)) return errText(t("chatImageLoadFailed"));
  if (dec === null)
    return (
      <UI.Stack
        width="$qr"
        maxWidth="100%"
        aspectRatio={ratio}
        alignItems="center"
        justifyContent="center"
        borderRadius="$control"
        backgroundColor="$neutralSoft"
      >
        <UI.LoadingState label={t("chatImageDecrypting")} />
      </UI.Stack>
    );
  const msg = t("chatImageMessage");
  return (
    <>
      <UI.Stack width="$qr" maxWidth="100%">
        <UI.ImageAttachment
          uri={dec.uri}
          accessibilityLabel={t("chatImageOpen")}
          errorLabel={t("chatImageLoadFailed")}
          aspectRatio={ratio}
          onPress={() => setOpen(true)}
        />
      </UI.Stack>
      <AttachmentViewer
        open={open}
        onClose={() => setOpen(false)}
        title={msg}
        saveLabel={t("chatImageSave")}
        exported={{
          dataUri: dec.uri,
          fileType: payload.fileType,
          rumorId,
          title: msg,
        }}
      >
        {open && <ZoomableImage uri={dec.uri} label={msg} />}
      </AttachmentViewer>
    </>
  );
}
