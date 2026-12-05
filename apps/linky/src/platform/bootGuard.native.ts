import { openSessionEvolu } from "@linky-fit/linky-core/state/session/evolu";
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

export const prepareBootStorage = (): Promise<boolean> =>
  Promise.resolve(false);

export const openBootEvolu = async (
  registry: AtomRegistry.AtomRegistry,
  memoryOnly: boolean,
): Promise<void> => {
  await openSessionEvolu(registry, createEvoluRun(), { memoryOnly });
};

export const holdWalletWorkForWipe = <T>(
  wipe: (startRun?: () => WipeRun) => Promise<T>,
): Promise<T> => wipe();

export const reloadWhenAnotherTabWipes = (): void => {};
