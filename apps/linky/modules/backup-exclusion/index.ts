import { requireNativeModule } from "expo";

interface BackupExclusionModule {
  /** Creates the directory if needed and keeps it, with everything later written into it, out of iCloud and computer backups. */
  excludeDirectoryFromBackup(path: string): void;
}

export const backupExclusion =
  requireNativeModule<BackupExclusionModule>("BackupExclusion");
