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

/**
 * Logs out and restarts into the erasing of this device's data, which
 * finishes before the next start reads the session; no new wallet work starts
 * from the confirmation on. Rejects when the logout could not begin, and
 * wallet work is taken again.
 */
export const signOut = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  reportAppLog({
    tag: "auth.loggedOut",
    summary: "User logged out; the app restarts to erase this device's data",
    payload: {},
  });
  const { kv, lifecycle } = registry.get(platformAtom);
  const resumeWalletWork = lifecycle.refuseWalletWork?.() ?? (() => {});
  try {
    if (!(await stopBeaconBeforeIdentityChange(kv)))
      throw new Error("The beacon did not stop, so the logout did not begin.");
    clearBeaconDeviceState();
    try {
      await wipeDeviceData(registry);
    } catch (error) {
      identityChangeAbandoned();
      throw error;
    }
  } catch (error) {
    resumeWalletWork();
    throw error;
  }
  forgetInboundLinks();
  lifecycle.reload();
};
