import { Image } from "expo-image";
import { Name } from "@evolu/common";
import type { DeleteDatabaseFilesDep } from "@evolu/common/local-first";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { IDENTITY_SECRET_KEYS } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { sleep } from "@linky-fit/linky-core/utils/time";
import type { AtomRegistry } from "effect/reactivity";
import { appInspector } from "../inspector/appInspector";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { stopNativeBeaconConfirmed } from "../beacon/beaconStore";
import { clearDeviceStorage, deviceStorage } from "./deviceStorage.native";
import { clearOtherCiphertextCaches } from "./ciphertextCache.native";
import { capacitorSecrets } from "./capacitorSecrets";
import { createEvoluRun } from "./evoluRun";
import { makeNativeSecrets } from "./nativeSecrets";
import { deviceSecureStore } from "./secureStore.native";

const LOGOUT_PENDING_STORAGE_KEY = "linky.logoutPending";
/** Present from the first start of an install until its local data is erased, in the table that holds that data. */
const LOCAL_DATA_STORAGE_KEY = "linky.localData";
const SECURE_STORE_TIMEOUT_MS = 5_000;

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

const IDENTITY_KEYS = [
  ...IDENTITY_SECRET_KEYS,
  IDENTITY_SWITCH_PENDING_STORAGE_KEY,
];

// Wallet state bound to the cashu mnemonic goes with the whole key-value store, so nothing is read first.
const deleteIdentitySecrets = (): Promise<string | null> =>
  Promise.race([
    Promise.all(IDENTITY_KEYS.map(deviceSecureStore.deleteItemAsync)).then(
      () => null,
      (error: unknown) => getUnknownErrorMessage(error, "unknown"),
    ),
    sleep(SECURE_STORE_TIMEOUT_MS).then(() => "timed out"),
  ]);

// A copy that outlived its handover would sign the next start back into the logged-out account.
const clearCapacitorSecrets = async (): Promise<string | null> =>
  capacitorSecrets === null ||
  (await capacitorSecrets.clear().catch(() => false))
    ? null
    : "the Capacitor shell's secrets were not removed";

/** Whether a committed logout waits for this start to erase the device. */
export const isSignOutPending = (): boolean =>
  deviceStorage.getItem(LOGOUT_PENDING_STORAGE_KEY) !== null;

/**
 * Signs out an install that starts without local data: the keychain keeps an
 * identity across an uninstall, and a restored backup brings it back without
 * the data the app keeps out of backups. False while the secure store cannot
 * say in time whether it holds one, or does not remove it.
 */
const removeLeftoverIdentity = async (): Promise<boolean> => {
  if (deviceStorage.getItem(LOCAL_DATA_STORAGE_KEY) !== null) return true;
  const { read } = makeNativeSecrets(deviceSecureStore);
  const stored = await Promise.race([
    Promise.all(IDENTITY_KEYS.map(read)),
    sleep(SECURE_STORE_TIMEOUT_MS).then((): SecretRead[] => [
      { _tag: "Unavailable", cause: "timed out" },
    ]),
  ]);
  if (stored.some((entry) => entry._tag === "Unavailable")) return false;
  const leftover = IDENTITY_KEYS.filter(
    (_, index) => stored[index]?._tag === "Found",
  );
  if (leftover.length > 0) {
    if (!(await stopNativeBeaconConfirmed())) return false;
    const notRemoved = await deleteIdentitySecrets();
    reportAppLog({
      tag: "auth.leftoverIdentity",
      summary:
        notRemoved === null
          ? "An identity left in secure storage without local data was removed; the app starts signed out"
          : "An identity left in secure storage without local data was not removed",
      payload: { keys: leftover, error: notRemoved },
    });
    if (notRemoved !== null) return false;
  }
  deviceStorage.setItem(LOCAL_DATA_STORAGE_KEY, "1");
  return true;
};

/**
 * Finishes a logout an earlier start began, or the one an install without
 * local data implies, before anything reads the session. A database that
 * cannot be deleted, an identity the secure store does not clear, or an
 * inspector log that is not erased keeps logout pending for the next start.
 */
export const finishPendingSignOut = async (): Promise<
  "none" | "restart" | "secretsUnavailable"
> => {
  if (!(await removeLeftoverIdentity())) return "secretsUnavailable";
  const databaseName = deviceStorage.getItem(LOGOUT_PENDING_STORAGE_KEY);
  if (databaseName === null) return "none";
  if (!(await stopNativeBeaconConfirmed())) return "secretsUnavailable";
  try {
    await deleteDatabase(databaseName);
    await Promise.allSettled([
      Image.clearMemoryCache(),
      Image.clearDiskCache(),
      clearOtherCiphertextCaches(null),
    ]);
  } catch (error) {
    reportAppLog({
      tag: "auth.logoutDatabaseNotDeleted",
      summary: "The logged-out account's database was not deleted",
      payload: { error: getUnknownErrorMessage(error, "unknown") },
    });
    return "secretsUnavailable";
  }
  const notCleared =
    (await deleteIdentitySecrets()) ?? (await clearCapacitorSecrets());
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
