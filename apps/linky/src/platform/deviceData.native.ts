import { Name } from "@evolu/common";
import type { DeleteDatabaseFilesDep } from "@evolu/common/local-first";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { IDENTITY_SECRET_KEYS } from "@linky-fit/linky-core/platform/identitySecrets";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { sleep } from "@linky-fit/linky-core/utils/time";
import type { AtomRegistry } from "effect/reactivity";
import { appInspector } from "../inspector/appInspector";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { clearDeviceStorage, deviceStorage } from "./deviceStorage.native";
import { createEvoluRun } from "./evoluRun";
import { deviceSecureStore } from "./secureStore.native";

const LOGOUT_PENDING_STORAGE_KEY = "linky.logoutPending";
const CLEAR_IDENTITY_TIMEOUT_MS = 5_000;

// Evolu passes the platform's file deletion, which needs no key, through its deps untyped.
const deletesDatabaseFiles = (deps: object): deps is DeleteDatabaseFilesDep =>
  "deleteDatabaseFiles" in deps &&
  typeof deps.deleteDatabaseFiles === "function";

const deleteDatabase = async (name: string): Promise<void> => {
  const run = createEvoluRun();
  if (!deletesDatabaseFiles(run.deps))
    throw new Error("Evolu offers no database file deletion");
  const deleted = await run(run.deps.deleteDatabaseFiles(Name.orThrow(name)));
  if (!deleted.ok) throw new Error(deleted.error.type);
};

// Wallet state bound to the cashu mnemonic goes with the whole key-value store, so nothing is read first.
const deleteIdentitySecrets = (): Promise<string | null> =>
  Promise.race([
    Promise.all(
      [...IDENTITY_SECRET_KEYS, IDENTITY_SWITCH_PENDING_STORAGE_KEY].map(
        deviceSecureStore.deleteItemAsync,
      ),
    ).then(
      () => null,
      (error: unknown) => getUnknownErrorMessage(error, "unknown"),
    ),
    sleep(CLEAR_IDENTITY_TIMEOUT_MS).then(() => "timed out"),
  ]);

/** Whether a committed logout waits for this start to erase the device. */
export const isSignOutPending = (): boolean =>
  deviceStorage.getItem(LOGOUT_PENDING_STORAGE_KEY) !== null;

/**
 * Finishes a logout an earlier start began, before anything reads the
 * session. A database that is not deleted stays unreadable once the identity
 * is gone; an identity the secure store does not clear, or an inspector log
 * that is not erased, keeps the logout pending for the next start.
 */
export const finishPendingSignOut = async (): Promise<
  "none" | "restart" | "secretsUnavailable"
> => {
  const databaseName = deviceStorage.getItem(LOGOUT_PENDING_STORAGE_KEY);
  if (databaseName === null) return "none";
  try {
    await deleteDatabase(databaseName);
  } catch (error) {
    reportAppLog({
      tag: "auth.logoutDatabaseNotDeleted",
      summary: "The logged-out account's database was not deleted",
      payload: { error: getUnknownErrorMessage(error, "unknown") },
    });
  }
  const notCleared = await deleteIdentitySecrets();
  if (notCleared !== null)
    reportAppLog({
      tag: "auth.logoutIdentityNotCleared",
      summary: "Secure storage did not clear the logged-out identity",
      payload: { error: notCleared },
    });
  const logCleared = await appInspector.log.clear().then(
    () => true,
    (error: unknown) => {
      reportAppLog({
        tag: "auth.logoutInspectorLogNotCleared",
        summary: "The inspector's log was not erased",
        payload: { error: getUnknownErrorMessage(error, "unknown") },
      });
      return false;
    },
  );
  if (notCleared !== null || !logCleared) return "secretsUnavailable";
  try {
    clearDeviceStorage();
  } catch (error) {
    reportAppLog({
      tag: "auth.logoutDeviceStorageNotCleared",
      summary: "The device's key-value storage was not erased",
      payload: { error: getUnknownErrorMessage(error, "unknown") },
    });
    return "secretsUnavailable";
  }
  return "restart";
};

/** Marks the logout pending with the database to delete; the restart that follows erases the device before it reads the session. */
export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  deviceStorage.setItem(
    LOGOUT_PENDING_STORAGE_KEY,
    registry.get(evoluAtom)?.evolu.name ?? "",
  );
};
