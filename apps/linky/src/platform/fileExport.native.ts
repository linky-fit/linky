import { Directory, File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import { Platform } from "react-native";
import type { ExportedFile } from "./fileExport";
import { EXPORT_DIRECTORY } from "./localFiles.native";

export const canShareFiles = (): boolean => true;
export const isCancelledShareError = (e: unknown): boolean =>
  e instanceof Error && /cancel|abort|dismiss/i.test(e.message);

let handoffs = 0;

export const writeHandoffFile = async (
  fileName: string,
  bytes: Uint8Array | string,
): Promise<File> => {
  const dir = new Directory(
    Paths.cache,
    EXPORT_DIRECTORY,
    `${Date.now()}-${++handoffs}`,
  );
  dir.create({ intermediates: true });
  const file = new File(dir, fileName);
  file.create();
  await file.write(bytes);
  return file;
};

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
    if (Platform.OS === "ios") file.parentDirectory.delete();
  }
};

export const saveFile = handOver;
export const shareFile = handOver;
