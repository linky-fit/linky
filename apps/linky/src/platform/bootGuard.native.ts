import {
  diag,
  diagnosticsEnabled,
  msSince,
} from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
import { awaitDatabaseReady } from "@linky-fit/linksync/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { setBootStatus } from "../bootStatus";
import type { WipeRun } from "../evoluWipe";
import { createEvoluRun } from "./evoluRun";

// A phone has no HTML shell, no browser storage to probe and no other tabs; only a failed boot shows.

export const beginBoot = (): void => {};

export const recordBootStage = (): void => {};

export const signalAppMounted = (): void => {};

export const failBootstrap = (error: unknown): void =>
  setBootStatus({ _tag: "Failed", error });

export const reportRenderError = (): void => {};

export const prepareBootStorage = (): Promise<boolean> =>
  Promise.resolve(false);

export const openBootEvolu = async (
  registry: AtomRegistry.AtomRegistry,
  memoryOnly: boolean,
): Promise<void> => {
  const opened = await openSessionEvolu(registry, createEvoluRun(), {
    memoryOnly,
  });
  if (!diagnosticsEnabled()) return;
  const { evolu, run } = opened;
  // Boot does not wait for SQLite here; diagnostics only time when it first answers.
  const startedAt = performance.now();
  void awaitDatabaseReady(evolu, run.deps.evoluError).then(
    () => diag("evolu.databaseReady", { ms: msSince(startedAt) }),
    (error: unknown) => diag("evolu.databaseFailed", { error: String(error) }),
  );
};

export const holdWalletWorkForWipe = <T>(
  wipe: (startRun?: () => WipeRun) => Promise<T>,
): Promise<T> => wipe();

export const reloadWhenAnotherTabWipes = (): void => {};

export const withWalletPaused = <T>(task: () => Promise<T>) => task();
