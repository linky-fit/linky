import { test, type Locator, type Page } from "@playwright/test";
import { visible } from "./expoAccounts";
import { onExpoBuild } from "./routes";

/** An element the Vite app marks with `data-guide` and the Expo app with the same `testID`; on the Expo app, the visible one. */
export const guided = (page: Page, name: string) =>
  onExpoBuild() ? visible(page, name) : page.locator(`[data-guide='${name}']`);

/** `locator` on the Vite app; on the Expo app, whose stack keeps the screens below the top one mounted and hidden, its visible matches. */
export const shown = (locator: Locator): Locator =>
  onExpoBuild() ? locator.filter({ visible: true }) : locator;

/** Skips, on the Expo build, a test of the Vite app's own internals; such a test goes with apps/linky-app. */
export const viteOnly = (reason: string): void =>
  test.skip(onExpoBuild(), reason);
