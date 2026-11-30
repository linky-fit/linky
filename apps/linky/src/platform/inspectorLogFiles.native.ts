import type { CollectedInspectorRow } from "@linky-fit/linky-core/inspector/inspectorRows";

/** The phones need a file capability to hand the log over, which a later stage adds. */
export const inspectorLogFiles: {
  readonly save: (rows: ReadonlyArray<CollectedInspectorRow>) => Promise<void>;
} | null = null;
