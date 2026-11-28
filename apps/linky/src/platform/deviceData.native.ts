import { openLinkyEvolu } from "@linky-fit/linksync/evolu";
import { INITIAL_MNEMONIC_STORAGE_KEY } from "@linky-fit/linky-core/lib/mnemonic";
import type { PlatformPorts } from "@linky-fit/linky-core/platform/ports";
import type { AtomRegistry } from "effect/reactivity";
import { clearDeviceStorage, deviceStorage } from "./deviceStorage.native";
import { createEvoluRun } from "./evoluRun";

const LOGOUT_PENDING_STORAGE_KEY = "linky.logoutPending";

const deleteDatabase = async (appMnemonic: string): Promise<void> => {
  const evolu = await openLinkyEvolu(createEvoluRun(), {
    mnemonic: appMnemonic,
    relayUrls: [],
    memoryOnly: false,
    // Evolu restarts the app after a deletion unless told otherwise.
    onDatabaseDeleted: () => {},
  });
  const deleted = await evolu.deleteDatabase();
  if (!deleted.ok)
    throw new Error(`Deleting the database failed: ${deleted.error.type}`);
};

/**
 * Finishes a logout an earlier start began, before anything reads the
 * session; true when the app must restart. The database goes while the
 * identity still names it, and the key-value table, with the pending mark,
 * last, so a wipe cut short is finished at the next start.
 */
export const finishPendingSignOut = async (
  ports: PlatformPorts,
): Promise<boolean> => {
  if (deviceStorage.getItem(LOGOUT_PENDING_STORAGE_KEY) === null) return false;
  const appMnemonic = await ports.secrets.read(INITIAL_MNEMONIC_STORAGE_KEY);
  if (appMnemonic._tag === "Unavailable")
    throw new Error(`Reading the identity failed: ${appMnemonic.cause}`);
  if (appMnemonic._tag === "Found") await deleteDatabase(appMnemonic.value);
  await ports.secrets.clearIdentity();
  clearDeviceStorage();
  return true;
};

/** Marks the logout pending; the restart that follows erases the device before it reads the session. */
export const wipeDeviceData: (
  registry: AtomRegistry.AtomRegistry,
) => Promise<void> = async () => {
  deviceStorage.setItem(LOGOUT_PENDING_STORAGE_KEY, "1");
};
