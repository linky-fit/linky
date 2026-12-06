import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import type { AtomRegistry } from "effect/reactivity";
import { clearBeaconDeviceState } from "./beacon/beaconStore";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "./beacon/identityChange";
import { forgetInboundLinks } from "./links/forgetInboundLinks";
import { wipeDeviceData } from "./platform/deviceData";
import { forgetPushRegistration } from "./push/forgetPushRegistration";
import {
  SIGN_OUT_WALLET_WORK_WAIT_MS,
  walletWorkSettlesWithin,
} from "./platform/walletWork";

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
  if (
    !(await walletWorkSettlesWithin(lifecycle, SIGN_OUT_WALLET_WORK_WAIT_MS))
  ) {
    reportAppLog({
      tag: "auth.logoutWaitsForWalletWork",
      summary: "Wallet work was still running, so the logout did not begin",
      payload: { waitedMs: SIGN_OUT_WALLET_WORK_WAIT_MS },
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
  const nsec = registry.get(currentNsecAtom);
  if (nsec !== null) await forgetPushRegistration(nsec);
  try {
    await wipeDeviceData(registry);
  } catch (error) {
    identityChangeAbandoned();
    throw error;
  }
  forgetInboundLinks();
  lifecycle.reload();
};
