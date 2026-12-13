import { createConsole, createQueryBuilder, kyselySql } from "@evolu/common";
import { createEvoluDeps, createRun } from "@evolu/web";
import { evoluDiagnosticsConsole } from "@linky-fit/linky-core/diagnostics/evoluDiagnostics";
import { sleep } from "@linky-fit/linky-core/utils/time";
import {
  LinkyEvoluSchema,
  type EvoluRun,
  type LinkyEvolu,
} from "@linky-fit/linksync/evolu";
import { reloadAfterWalletWorkWhileWorkerAlive } from "./pwaUpdate.web";

const probeSql = createQueryBuilder(LinkyEvoluSchema)((db) =>
  db
    .selectFrom(
      kyselySql<{ readonly alive: number }>`(select 1 as alive)`.as("p"),
    )
    .selectAll(),
);
type Probe = (ms: number) => Promise<boolean>;
const probes = new WeakMap<
  EvoluRun,
  { set: (p: Probe) => void; dead: () => boolean }
>();

export const registerEvoluWorkerProbe = (
  run: EvoluRun,
  evolu: Pick<LinkyEvolu, "loadQuery">,
): void => {
  const slot = probes.get(run);
  if (!slot) return;
  slot.set((ms) => {
    if (slot.dead()) return Promise.resolve(false);
    try {
      return Promise.race([
        evolu.loadQuery(probeSql, { cache: false }).then(
          (r) => !slot.dead() && r.length > 0,
          () => false,
        ),
        sleep(ms).then(() => false),
      ]);
    } catch {
      return Promise.resolve(false);
    }
  });
};

export const createEvoluRun = (options?: {
  readonly reloadApp?: () => void;
  readonly onSharedWorkerUnsupported?: () => void;
  readonly logSql?: boolean;
}) => {
  let disposed = false;
  let bfcache = false;
  let probe: Probe | null = null;
  const onHide = (e: PageTransitionEvent) => {
    if (e.persisted) bfcache = true;
  };
  if (typeof window !== "undefined")
    window.addEventListener("pagehide", onHide);
  const console_ = options?.logSql
    ? createConsole({ level: "debug" })
    : evoluDiagnosticsConsole();
  const deps = createEvoluDeps({
    reloadApp:
      options?.reloadApp ??
      (() =>
        reloadAfterWalletWorkWhileWorkerAlive((ms) =>
          bfcache || !probe ? Promise.resolve(false) : probe(ms),
        )),
    ...(options?.onSharedWorkerUnsupported
      ? { onSharedWorkerUnsupported: options.onSharedWorkerUnsupported }
      : {}),
    ...(console_ ? { console: console_ } : {}),
  });
  const run = createRun(deps);
  probes.set(run, { set: (p) => (probe = p), dead: () => disposed });
  run.defer(() => {
    disposed = true;
    probes.delete(run);
    if (typeof window !== "undefined")
      window.removeEventListener("pagehide", onHide);
    deps[Symbol.dispose]();
  });
  return run;
};
