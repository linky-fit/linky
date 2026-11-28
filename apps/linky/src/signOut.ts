import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { AtomRegistry } from "effect/reactivity";
import { wipeDeviceData } from "./platform/deviceData";

/** Forgets the identity and erases this device's data, then restarts signed out; rejects when the erasing failed. */
export const signOut = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  reportAppLog({
    tag: "auth.loggedOut",
    summary: "User logged out; the app restarts to erase this device's data",
    payload: {},
  });
  await wipeDeviceData(registry);
  registry.get(platformAtom).lifecycle.reload();
};
