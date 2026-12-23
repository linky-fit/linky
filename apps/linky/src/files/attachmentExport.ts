import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { getInspectorEmissionEnabled } from "@linky-fit/linky-core/inspector/inspector";
import { privateFileExportName } from "@linky-fit/linky-core/lib/privateFileName";
import { isPdfFileType } from "@linky-fit/linky-core/lib/privateImageMessage";
import { decodeBase64Url } from "@linky-fit/linky-core/utils/base64";
import { Platform } from "react-native";
import {
  isCancelledShareError,
  saveFile,
  shareFile,
  type ExportedFile,
} from "../platform/fileExport";

/** A decrypted attachment the user saves or shares. */
export interface AttachmentExport {
  readonly dataUri: string;
  readonly fileType: string;
  /** The sender's name for it, made safe before use. */
  readonly fileName?: string | undefined;
  readonly rumorId: string | null;
  /** The share sheet's title. */
  readonly title: string;
}

type ExportEvent = "Saved" | "SaveFailed" | "Shared" | "ShareFailed";

const SUMMARIES: Record<ExportEvent, string> = {
  Saved: "Chat file saved as a file",
  SaveFailed: "Saving a chat file failed",
  Shared: "Chat file shared via the system share sheet",
  ShareFailed: "System share of a chat file failed",
};

/** Reports under the Vite app's tags with the type and size only, never the file's name or content. */
const report = (
  event: ExportEvent,
  { fileType, rumorId }: AttachmentExport,
  size: number,
): void => {
  if (!getInspectorEmissionEnabled()) return;
  reportAppLog({
    tag: `${isPdfFileType(fileType) ? "ChatFile" : "ChatImage"}${event}`,
    summary: SUMMARIES[event],
    links: rumorId ? { rumor: rumorId } : {},
    payload: { fileType, size },
  });
};

const fileOf = (attachment: AttachmentExport): ExportedFile => ({
  bytes:
    decodeBase64Url(
      attachment.dataUri.slice(attachment.dataUri.indexOf(",") + 1),
    ) ?? new Uint8Array(),
  fileName: privateFileExportName(attachment.fileType, attachment.fileName),
  type: attachment.fileType,
  title: attachment.title,
});

/** Saves the attachment: the browser's download, or the share sheet on phones, which offers saving it. Resolves when the user cancels; rejects when it failed. */
export const saveAttachment = async (
  attachment: AttachmentExport,
): Promise<void> => {
  const file = fileOf(attachment);
  try {
    await saveFile(file);
  } catch (error) {
    if (isCancelledShareError(error)) return;
    report("SaveFailed", attachment, file.bytes.length);
    throw error;
  }
  report(
    Platform.OS === "web" ? "Saved" : "Shared",
    attachment,
    file.bytes.length,
  );
};

/** Hands the attachment to the share sheet; rejects when the browser has none for files or the share failed. */
export const shareAttachment = async (
  attachment: AttachmentExport,
): Promise<void> => {
  const file = fileOf(attachment);
  try {
    await shareFile(file);
  } catch (error) {
    if (!isCancelledShareError(error))
      report("ShareFailed", attachment, file.bytes.length);
    throw error;
  }
  report("Shared", attachment, file.bytes.length);
};
