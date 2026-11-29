import { useEffect } from "react";
import { appConfig } from "../platform/config";

/** What the Playwright suite reads through `window.__linkyE2E` from the Expo web build. */
export interface LinkyExpoE2eHooks {
  /** How often the signed-in shell has mounted on this page load. */
  readonly shellMounts: () => number;
}

declare global {
  interface Window {
    __linkyE2E?: LinkyExpoE2eHooks;
  }
}

let shellMounts = 0;

if (appConfig.isE2e || appConfig.isDev)
  window.__linkyE2E = { shellMounts: () => shellMounts };

export const useShellMountCount = (): void =>
  useEffect(() => {
    shellMounts += 1;
  }, []);
