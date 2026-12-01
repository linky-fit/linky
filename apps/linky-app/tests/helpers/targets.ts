import type { Page } from "@playwright/test";
import { visible } from "./expoAccounts";
import { onExpoBuild } from "./routes";

/** An element the Vite app marks with `data-guide` and the Expo app with the same `testID`; on the Expo app, the visible one. */
export const guided = (page: Page, name: string) =>
  onExpoBuild() ? visible(page, name) : page.locator(`[data-guide='${name}']`);
