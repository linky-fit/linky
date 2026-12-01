import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { ExportedFile } from "./fileExport";
import { EXPORT_DIRECTORY } from "./localFiles.native";
import { shareSheetReportsDone } from "./shareSheetDone";

/** Phones always have a share sheet. */
export const canShareFiles = (): boolean => true;

export const isCancelledShareError = (error: unknown): boolean =>
  error instanceof Error && /cancel|abort|dismiss/i.test(error.message);

let handoffs = 0;

/** A folder of its own in the OS cache for one file handed to another app, so no later handoff overwrites it. */
export const handoffDirectory = (): Directory => {
  const directory = new Directory(
    Paths.cache,
    EXPORT_DIRECTORY,
    `${Date.now()}-${++handoffs}`,
  );
  directory.create({ intermediates: true });
  return directory;
};

/** Writes a file into a handoff folder of its own and resolves once its bytes are on disk. */
export const writeHandoffFile = async (
  fileName: string,
  bytes: Uint8Array | string,
): Promise<File> => {
  const file = new File(handoffDirectory(), fileName);
  file.create();
  await file.write(bytes);
  return file;
};

/**
 * Opens the share sheet on the file, which also offers saving it. iOS says
 * when the sheet is done, so the copy goes then; Android does not, so the
 * receiving app may still read it, and it goes at the next start or sign-out.
 */
const handOver = async ({
  bytes,
  fileName,
  type,
  title,
}: ExportedFile): Promise<void> => {
  const file = await writeHandoffFile(fileName, bytes);
  try {
    await Sharing.shareAsync(file.uri, { mimeType: type, dialogTitle: title });
  } finally {
    if (shareSheetReportsDone) file.parentDirectory.delete();
  }
};

export const saveFile = handOver;
export const shareFile = handOver;
