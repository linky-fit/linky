import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { clearDeviceStorage } from "./deviceStorage.native";

/** The phone wipes before it restarts, so nothing is left to finish. */
export const finishPendingSignOut = (): Promise<boolean> =>
  Promise.resolve(false);

/** Deletes the account's database and every device-local entry. */
export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  await registry.get(evoluAtom)?.evolu.deleteDatabase();
  clearDeviceStorage();
};
