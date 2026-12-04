import { backupExclusion } from "../../modules/backup-exclusion";

/** Keeps a directory, and every file later written into it, out of iCloud and computer backups. */
export const keepOutOfBackups = (directory: string): void =>
  backupExclusion.excludeDirectoryFromBackup(directory);
