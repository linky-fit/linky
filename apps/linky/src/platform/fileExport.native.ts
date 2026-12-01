import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { ExportedFile } from "./fileExport";
import { EXPORT_DIRECTORY } from "./localFiles.native";

/** Phones always have a share sheet. */
export const canShareFiles = (): boolean => true;

export const isCancelledShareError = (error: unknown): boolean =>
  error instanceof Error && /cancel|abort|dismiss/i.test(error.message);

/**
 * Writes the file to the export folder in the OS cache and opens the share
 * sheet, which also offers saving it. The folder holds only the last file
 * handed over: the receiving app may read it after the sheet closed, and the
 * next export, the next start or a sign-out deletes it.
 */
const handOver = async ({
  bytes,
  fileName,
  type,
  title,
}: ExportedFile): Promise<void> => {
  const directory = new Directory(Paths.cache, EXPORT_DIRECTORY);
  if (directory.exists) directory.delete();
  directory.create({ intermediates: true });
  const file = new File(directory, fileName);
  file.create();
  await file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType: type, dialogTitle: title });
};

export const saveFile = handOver;
export const shareFile = handOver;
