import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import type { AtomRegistry } from "effect/reactivity";
import { clearDeviceStorage } from "./deviceStorage.native";

/** The phone wipes before it restarts and runs one app, so nothing is left to finish or follow. */
export const finishPendingSignOut: (
  onSignOutElsewhere: () => void,
) => Promise<boolean> = () => Promise.resolve(false);

/**
 * Forgets the identity and erases every device-local entry, then deletes the
 * account's database last, because a successful deletion restarts the app.
 */
export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  clearDeviceStorage();
  await registry.get(platformAtom).secrets.clearIdentity();
  const deleted = await registry.get(evoluAtom)?.evolu.deleteDatabase();
  if (deleted && !deleted.ok)
    throw new Error(`Deleting the database failed: ${deleted.error.type}`);
};
