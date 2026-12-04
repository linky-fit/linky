/** Keeps a directory out of device backups where the platform needs telling; Android's backup rules already leave the databases out. */
export const keepOutOfBackups: (directory: string) => void = () => {};
