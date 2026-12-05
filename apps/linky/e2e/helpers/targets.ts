import type { Locator } from "@playwright/test";

/** The visible matches of `locator`: the app's stack keeps the screens below the top one mounted and hidden. */
export const shown = (locator: Locator): Locator =>
  locator.filter({ visible: true });
