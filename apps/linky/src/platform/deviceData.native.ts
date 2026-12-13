import { Name } from "@evolu/common";
import type { DeleteDatabaseFilesDep } from "@evolu/common/local-first";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { IDENTITY_SECRET_KEYS } from "@linky-fit/linky-core/platform/identitySecrets";
import type { SecretRead } from "@linky-fit/linky-core/platform/ports";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import { sleep } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import type { AtomRegistry } from "effect/reactivity";
import { stopNativeBeaconConfirmed } from "../beacon/beaconStore";
import { appInspector } from "../inspector/appInspector";
import { IDENTITY_SWITCH_PENDING_STORAGE_KEY } from "../settings/identity/storedIdentitySwitch";
import { clearDeviceStorage, deviceStorage } from "./deviceStorage.native";
import { createEvoluRun } from "./evoluRun";
import { makeNativeSecrets } from "./nativeSecrets";
import { deviceSecureStore } from "./secureStore.native";

const PENDING = "linky.logoutPending";
const LOCAL = "linky.localData";
const KEYS = [...IDENTITY_SECRET_KEYS, IDENTITY_SWITCH_PENDING_STORAGE_KEY];
const deletesDb = (d: object): d is DeleteDatabaseFilesDep =>
  "deleteDatabaseFiles" in d && typeof d.deleteDatabaseFiles === "function";

const clearSecrets = () =>
  Promise.race([
    Promise.all(KEYS.map(deviceSecureStore.deleteItemAsync)).then(
      () => null,
      (e: unknown) => getUnknownErrorMessage(e, "unknown"),
    ),
    sleep(5_000).then(() => "timed out"),
  ]);

export const isSignOutPending = () => deviceStorage.getItem(PENDING) !== null;

const removeLeftover = async () => {
  if (deviceStorage.getItem(LOCAL) !== null) return true;
  const { read } = makeNativeSecrets(deviceSecureStore);
  const stored = await Promise.race([
    Promise.all(KEYS.map(read)),
    sleep(5_000).then((): SecretRead[] => [
      { _tag: "Unavailable", cause: "timed out" },
    ]),
  ]);
  if (stored.some((e) => e._tag === "Unavailable")) return false;
  const leftover = KEYS.filter((_, i) => stored[i]?._tag === "Found");
  if (leftover.length > 0) {
    if (!(await stopNativeBeaconConfirmed())) return false;
    const error = await clearSecrets();
    reportAppLog({
      tag: "auth.leftoverIdentity",
      summary: error
        ? "Leftover identity not removed"
        : "Leftover identity removed",
      payload: { keys: leftover, error },
    });
    if (error !== null) return false;
  }
  deviceStorage.setItem(LOCAL, "1");
  return true;
};

export const finishPendingSignOut = async (): Promise<
  "none" | "restart" | "secretsUnavailable"
> => {
  if (!(await removeLeftover())) return "secretsUnavailable";
  const dbName = deviceStorage.getItem(PENDING);
  if (dbName === null) return "none";
  if (!(await stopNativeBeaconConfirmed())) return "secretsUnavailable";
  try {
    const run = createEvoluRun();
    if (!deletesDb(run.deps)) throw new Error("no deleteDatabaseFiles");
    const res = await run(run.deps.deleteDatabaseFiles(Name.orThrow(dbName)));
    if (!res.ok) throw new Error(res.error.type);
  } catch (e) {
    reportAppLog({
      tag: "auth.logoutDatabaseNotDeleted",
      summary: "Logged-out database not deleted",
      payload: { error: getUnknownErrorMessage(e, "unknown") },
    });
  }
  const err = await clearSecrets();
  if (err !== null)
    reportAppLog({
      tag: "auth.logoutIdentityNotCleared",
      summary: "Secure storage did not clear identity",
      payload: { error: err },
    });
  const logOk = await appInspector.log.clear().then(
    () => true,
    (e: unknown) => {
      reportAppLog({
        tag: "auth.logoutInspectorLogNotCleared",
        summary: "Inspector log not erased",
        payload: { error: getUnknownErrorMessage(e, "unknown") },
      });
      return false;
    },
  );
  if (err !== null || !logOk) return "secretsUnavailable";
  try {
    clearDeviceStorage();
  } catch (e) {
    reportAppLog({
      tag: "auth.logoutDeviceStorageNotCleared",
      summary: "Device KV storage not erased",
      payload: { error: getUnknownErrorMessage(e, "unknown") },
    });
    return "secretsUnavailable";
  }
  return "restart";
};

export const wipeDeviceData = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> =>
  deviceStorage.setItem(PENDING, registry.get(evoluAtom)?.evolu.name ?? "");
