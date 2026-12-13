import { downloadFileInBrowser } from "./fileTransfer.web";

export interface ExportedFile {
  readonly bytes: Uint8Array | string;
  readonly fileName: string;
  readonly type: string;
  readonly title: string;
}

export const canShareFiles = (): boolean =>
  typeof navigator.share === "function";
export const isCancelledShareError = (e: unknown): boolean =>
  e instanceof Error &&
  (e.name === "AbortError" || /cancel|abort|dismiss/i.test(e.message));

const toFile = ({ bytes, fileName, type }: ExportedFile) =>
  new File(
    [typeof bytes === "string" ? bytes : new Uint8Array(bytes)],
    fileName,
    { type },
  );

export const saveFile = async (file: ExportedFile): Promise<void> =>
  downloadFileInBrowser(toFile(file), file.fileName);

export const shareFile = async (file: ExportedFile): Promise<void> => {
  const data: ShareData = { files: [toFile(file)], title: file.title };
  if (
    typeof navigator.share !== "function" ||
    (typeof navigator.canShare === "function" && !navigator.canShare(data))
  )
    throw new Error("share-unavailable");
  await navigator.share(data);
};
