import * as Diag from "@linky-fit/linky-core/diagnostics";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session";
import { awaitDatabaseReady } from "@linky-fit/linksync/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { setBootStatus } from "../bootStatus";
import type { WipeRun } from "../evoluWipe";
import { createEvoluRun } from "./storage";
export const beginBoot = (): void => {};
export const recordBootStage = (): void => {};
export const signalAppMounted = (): void => {};
export const failBootstrap = (error: unknown): void =>
  setBootStatus({ _tag: "Failed", error });
export const prepareBootStorage = (): Promise<boolean> =>
  Promise.resolve(false);
export const holdWalletWorkForWipe = <T>(
  wipe: (startRun?: () => WipeRun) => Promise<T>,
): Promise<T> => wipe();
export const reloadWhenAnotherTabWipes = (): void => {};
export const openBootEvolu = async (
  registry: AtomRegistry.AtomRegistry,
  memoryOnly: boolean,
): Promise<void> => {
  const session = await openSessionEvolu(registry, createEvoluRun(), {
    memoryOnly,
  });
  if (!Diag.diagnosticsEnabled()) return;
  const startedAt = performance.now();
  void awaitDatabaseReady(session.evolu, session.run.deps.evoluError).then(
    () => Diag.diag("evolu.databaseReady", { ms: Diag.msSince(startedAt) }),
    (error: unknown) =>
      Diag.diag("evolu.databaseFailed", { error: String(error) }),
  );
};
