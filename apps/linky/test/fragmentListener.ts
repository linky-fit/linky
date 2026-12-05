import { onTestFinished, vi } from "vitest";
import { listenForFragmentLinks } from "../src/links/fragmentLinks.web";

/** Attaches the running page's fragment listener, as app startup does, and detaches it when the test finishes. */
export const listenForFragmentLinksInTest = (): void => {
  const added = vi.spyOn(window, "addEventListener");
  listenForFragmentLinks();
  // The intake adds one listener, for `hashchange`.
  const listener = added.mock.lastCall?.[1];
  added.mockRestore();
  if (listener === undefined) throw new Error("no hashchange listener");
  onTestFinished(() => window.removeEventListener("hashchange", listener));
};
