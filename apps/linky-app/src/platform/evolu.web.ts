import { createEvoluRun as createBrowserEvoluRun } from "@linky-fit/linky/platform/browserEvoluRun.web";
import { safeLocalStorageGet } from "../utils/storage";
import { isDevBuild } from "./buildEnv";

export {
  createEvoluReloadHandler,
  registerEvoluWorkerProbe,
  type EvoluWorkerProbe,
} from "@linky-fit/linky/platform/browserEvoluRun.web";

/** The page's one Evolu run; creating it starts Evolu's shared worker. */
export const createEvoluRun = (
  options?: Omit<Parameters<typeof createBrowserEvoluRun>[0], "logSql">,
) =>
  createBrowserEvoluRun({
    ...options,
    // SQL logging is very noisy, so dev builds log only on request:
    // localStorage.setItem('linky_debug_evolu_sql', '1')
    logSql: isDevBuild && safeLocalStorageGet("linky_debug_evolu_sql") === "1",
  });
