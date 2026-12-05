import type { FileExport } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import { downloadFileInBrowser, pickFiles } from "./fileTransfer.web";

/** How this platform saves an export and picks a backup to import; null where it cannot yet. */
export const appDataFiles = {
  save: async (file: FileExport): Promise<void> =>
    downloadFileInBrowser(file.blob, file.fileName),
  pickText: async () =>
    (
      await pickFiles({ accept: ".txt,.json,application/json,text/plain" })
    )[0] ?? null,
};
