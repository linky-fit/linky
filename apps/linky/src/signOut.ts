import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import type { AtomRegistry } from "effect/reactivity";
import { inboundLinks } from "./links/pendingLinks";
import { forgetSystemLinks } from "./links/systemLinks";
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
  inboundLinks.drop();
  forgetSystemLinks();
  await wipeDeviceData(registry);
  registry.get(platformAtom).lifecycle.reload();
};
