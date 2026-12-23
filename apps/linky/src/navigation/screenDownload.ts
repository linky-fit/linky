import { createContext, type ComponentType } from "react";

/** A screen that failed to download, kept for as long as the page lives. */
export interface MissedScreen {
  /** Its file under `app/`. */
  readonly file: string;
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

/** Shows a screen that failed to download. */
export type RetriedScreenComponent = ComponentType<{
  readonly screen: MissedScreen;
  readonly props: object;
}>;

/** The root layout provides it, so the entry script stays small: with UI imported there it transfers uncompressed as more than the 6.5 MB per file Chrome's private-window cache keeps, and the service worker downloads it again. */
export const RetriedScreenContext =
  createContext<RetriedScreenComponent | null>(null);
