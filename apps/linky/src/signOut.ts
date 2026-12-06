import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { AtomRegistry } from "effect/reactivity";
import { clearBeaconDeviceState } from "./beacon/beaconStore";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "./beacon/identityChange";
import { forgetInboundLinks } from "./links/forgetInboundLinks";
import { wipeDeviceData } from "./platform/deviceData";

/** Logs out and restarts into the erasing of this device's data, which finishes before the next start reads the session; rejects when the logout could not begin. */
export const signOut = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  reportAppLog({
    tag: "auth.loggedOut",
    summary: "User logged out; the app restarts to erase this device's data",
    payload: {},
  });
  if (!(await stopBeaconBeforeIdentityChange(registry.get(platformAtom).kv)))
    throw new Error("The beacon did not stop, so the logout did not begin.");
  clearBeaconDeviceState();
  try {
    await wipeDeviceData(registry);
  } catch (error) {
    identityChangeAbandoned();
    throw error;
  }
  forgetInboundLinks();
  registry.get(platformAtom).lifecycle.reload();
};
