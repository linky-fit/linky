import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { privateFileExportName } from "@linky-fit/linky-core/lib/privateFileName";
import {
  isPdfFileType,
  isPrivatePdfPayload,
  type PrivateImageMessagePayload,
} from "@linky-fit/linky-core/lib/privateImageMessage";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { decodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { Platform } from "react-native";
import {
  canShareFiles,
  isCancelledShareError,
  saveFile,
  shareFile,
} from "../platform/fileExport";
import { useDecryptedUri } from "./useDecryptedUri";

export interface AttachmentExport {
  readonly dataUri: string;
  readonly fileType: string;
  readonly fileName?: string | undefined;
  readonly rumorId: string | null;
  readonly title: string;
}

const SUMMARIES = {
  Saved: "Chat file saved as a file",
  Shared: "Chat file shared via the system share sheet",
  ShareFailed: "System share of a chat file failed",
} as const;

const report = (
  ev: keyof typeof SUMMARIES,
  { fileType, rumorId }: AttachmentExport,
  size: number,
) =>
  getInspectorEmissionEnabled() &&
  reportAppLog({
    tag: `${isPdfFileType(fileType) ? "ChatFile" : "ChatImage"}${ev}`,
    summary: SUMMARIES[ev],
    links: rumorId ? { rumor: rumorId } : {},
    payload: { fileType, size },
  });

const fileOf = (a: AttachmentExport) => ({
  bytes:
    decodeBase64Url(a.dataUri.slice(a.dataUri.indexOf(",") + 1)) ??
    new Uint8Array(),
  fileName: privateFileExportName(a.fileType, a.fileName),
  type: a.fileType,
  title: a.title,
});

export const saveAttachment = async (a: AttachmentExport) => {
  const file = fileOf(a);
  await saveFile(file);
  report(Platform.OS === "web" ? "Saved" : "Shared", a, file.bytes.length);
};

export const shareAttachment = async (a: AttachmentExport) => {
  const file = fileOf(a);
  try {
    await shareFile(file);
  } catch (e) {
    if (!isCancelledShareError(e)) report("ShareFailed", a, file.bytes.length);
    throw e;
  }
  report("Shared", a, file.bytes.length);
};

export const useAttachmentActions = (
  payload: PrivateImageMessagePayload,
  rumorId: string | null,
) => {
  const { t } = useTranslation();
  const decrypted = useDecryptedUri(payload);
  if (decrypted === null || !("uri" in decrypted)) return null;
  const pdf = isPrivatePdfPayload(payload);
  const exported: AttachmentExport = {
    dataUri: decrypted.uri,
    fileType: payload.fileType,
    fileName: payload.fileName,
    rumorId,
    title: pdf ? t("chatPdfMessage") : t("chatImageMessage"),
  };
  return {
    canShare: canShareFiles(),
    saveLabel: pdf ? t("chatPdfSave") : t("chatImageSave"),
    onSave: () => void saveAttachment(exported),
    onShare: () =>
      void shareAttachment(exported).catch((e: unknown) => {
        if (!isCancelledShareError(e)) void saveAttachment(exported);
      }),
  };
};
