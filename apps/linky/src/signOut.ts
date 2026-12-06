import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import type { LifecyclePort } from "@linky-fit/linky-core/platform/ports";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sleep } from "@linky-fit/linky-core/utils/time";
import type { AtomRegistry } from "effect/reactivity";
import { clearBeaconDeviceState } from "./beacon/beaconStore";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "./beacon/identityChange";
import { forgetInboundLinks } from "./links/forgetInboundLinks";
import { wipeDeviceData } from "./platform/deviceData";

const WALLET_WORK_WAIT_MS = 30_000;

const walletWorkSettlesWithin = (lifecycle: LifecyclePort, ms: number) =>
  Promise.race([
    (lifecycle.walletWorkSettled?.() ?? Promise.resolve()).then(() => true),
    sleep(ms).then(() => false),
  ]);

/**
 * Logs out and restarts into the erasing of this device's data, which
 * finishes before the next start reads the session; rejects when the logout
 * could not begin. Running wallet work finishes first: a restarting app
 * refuses new leases, and a move between mints takes one between its melt and
 * its claim.
 */
export const signOut = async (
  registry: AtomRegistry.AtomRegistry,
): Promise<void> => {
  const { kv, lifecycle } = registry.get(platformAtom);
  if (!(await walletWorkSettlesWithin(lifecycle, WALLET_WORK_WAIT_MS))) {
    reportAppLog({
      tag: "auth.logoutWaitsForWalletWork",
      summary: "Wallet work was still running, so the logout did not begin",
      payload: { waitedMs: WALLET_WORK_WAIT_MS },
    });
    throw new Error(
      "A payment is still running. Try again once it has finished.",
    );
  }
  reportAppLog({
    tag: "auth.loggedOut",
    summary: "User logged out; the app restarts to erase this device's data",
    payload: {},
  });
  if (!(await stopBeaconBeforeIdentityChange(kv)))
    throw new Error("The beacon did not stop, so the logout did not begin.");
  clearBeaconDeviceState();
  try {
    await wipeDeviceData(registry);
  } catch (error) {
    identityChangeAbandoned();
    throw error;
  }
  forgetInboundLinks();
  lifecycle.reload();
};
