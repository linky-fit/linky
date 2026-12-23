import type { ComponentType } from "react";

/** A screen that failed to download, kept for as long as the page lives. */
export interface MissedScreen {
  readonly pattern: string;
  /** Downloads it again; rejects like the first time while it cannot. */
  readonly load: () => Promise<ComponentType<object>>;
  /** The screen, once a load succeeded. */
  readonly loaded: () => ComponentType<object> | null;
}

/** The script a failed download names; null for any other error, such as a screen that throws while it loads. */
export const failedScriptUrl = (error: unknown): string | null =>
  error instanceof Error &&
  error.name === "AsyncRequireError" &&
  "request" in error &&
  typeof error.request === "string"
    ? error.request
    : null;

/** Whether the server no longer has the script, as after a deployment. */
export const isGone = (url: string): Promise<boolean> =>
  fetch(url, { method: "HEAD", cache: "no-store" }).then(
    ({ status }) => status === 404,
    () => false,
  );
