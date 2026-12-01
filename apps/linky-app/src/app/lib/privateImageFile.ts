import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import {
  downloadFileInBrowser,
  isCancelledShareError,
  shareFileNatively,
} from "../../platform/fileExport";
import { isNativePlatform } from "../../platform/runtime";
import { privateFileExportName } from "@linky-fit/linky-core/lib/privateFileName";

const PDF_FILE_TYPE = "application/pdf";

interface PrivateImageExportLinks {
  rumor?: string;
}

const toPrivateImageFile = (blob: Blob, fileName?: string): File => {
  const type = blob.type || "image/jpeg";
  return new File([blob], privateFileExportName(type, fileName), { type });
};

type ExportEvent = "Saved" | "Shared" | "ShareFailed";

const exportTag = (file: File, event: ExportEvent): string =>
  `${file.type === PDF_FILE_TYPE ? "ChatFile" : "ChatImage"}${event}`;

const reportPrivateImageExport = (
  event: ExportEvent,
  summary: string,
  file: File,
  links: PrivateImageExportLinks,
  error?: unknown,
): void => {
  reportAppLog({
    tag: exportTag(file, event),
    summary,
    links: links.rumor ? { rumor: links.rumor } : {},
    payload: {
      fileName: file.name,
      fileType: file.type,
      size: file.size,
      ...(error !== undefined ? { error } : {}),
    },
  });
};

const shareFileNativelyReported = async (
  file: File,
  title: string,
  links: PrivateImageExportLinks,
): Promise<void> => {
  try {
    await shareFileNatively({ blob: file, fileName: file.name, title });
  } catch (error) {
    if (!isCancelledShareError(error)) {
      reportPrivateImageExport(
        "ShareFailed",
        "System share of a chat file failed",
        file,
        links,
        error,
      );
    }
    throw error;
  }
  reportPrivateImageExport(
    "Shared",
    "Chat file shared via the system share sheet",
    file,
    links,
  );
};

export const downloadPrivateImageBlob = (
  blob: Blob,
  links: PrivateImageExportLinks = {},
  fileName?: string,
): void => {
  const file = toPrivateImageFile(blob, fileName);
  if (isNativePlatform()) {
    void shareFileNativelyReported(file, file.name, links).catch(
      () => undefined,
    );
    return;
  }
  downloadFileInBrowser(file, file.name);
  reportPrivateImageExport("Saved", "Chat file saved as a file", file, links);
};

export const canSharePrivateImage = (): boolean =>
  isNativePlatform() || typeof navigator.share === "function";

export const sharePrivateImageBlob = async (
  blob: Blob,
  title: string,
  links: PrivateImageExportLinks = {},
  fileName?: string,
): Promise<void> => {
  if (!canSharePrivateImage()) {
    throw new Error("share-unavailable");
  }

  const file = toPrivateImageFile(blob, fileName);
  if (isNativePlatform()) {
    await shareFileNativelyReported(file, title, links);
    return;
  }
  const shareData: ShareData = {
    files: [file],
    title,
  };

  if (
    typeof navigator.canShare === "function" &&
    !navigator.canShare(shareData)
  ) {
    throw new Error("share-unavailable");
  }

  try {
    await navigator.share(shareData);
  } catch (error) {
    if (!isCancelledShareError(error)) {
      reportPrivateImageExport(
        "ShareFailed",
        "System share of a chat file failed",
        file,
        links,
        error,
      );
    }
    throw error;
  }

  reportPrivateImageExport(
    "Shared",
    "Chat file shared via the system share sheet",
    file,
    links,
  );
};
