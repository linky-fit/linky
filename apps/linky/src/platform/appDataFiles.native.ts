import type { FileExport } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";

/** The phones need a file capability, which a later stage adds. */
export const appDataFiles: {
  readonly save: (file: FileExport) => Promise<void>;
  readonly pickText: () => Promise<{
    readonly text: () => Promise<string>;
  } | null>;
} | null = null;
