import { downloadFileInBrowser } from "./fileTransfer.web";
/** A file the app hands over: a download on the web, the share sheet on phones. */
export interface ExportedFile {
  readonly bytes: Uint8Array | string;
  readonly fileName: string;
  readonly type: string;
  /** The share sheet's title. */
  readonly title: string;
}

export const canShareFiles = (): boolean =>
  typeof navigator.share === "function";

export const isCancelledShareError = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === "AbortError" || /cancel|abort|dismiss/i.test(error.message));

const toFile = ({ bytes, fileName, type }: ExportedFile): File =>
  new File(
    [typeof bytes === "string" ? bytes : new Uint8Array(bytes)],
    fileName,
    {
      type,
    },
  );

/** Saves the file as the browser's download. */
export const saveFile = async (file: ExportedFile): Promise<void> => {
  downloadFileInBrowser(toFile(file), file.fileName);
};

/** Hands the file to the browser's share sheet; rejects with `share-unavailable` where it takes no files. */
export const shareFile = async (file: ExportedFile): Promise<void> => {
  const shareData: ShareData = { files: [toFile(file)], title: file.title };
  if (
    typeof navigator.share !== "function" ||
    (typeof navigator.canShare === "function" && !navigator.canShare(shareData))
  )
    throw new Error("share-unavailable");
  await navigator.share(shareData);
};
