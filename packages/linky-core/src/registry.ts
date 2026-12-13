import { AtomRegistry, scheduleTask } from "@linky-fit/linkstr-react";
import type { PlatformPorts, SessionState } from "./platform";
import { platformAtom, sessionAtom } from "./state/session";
/**
 * The page's atom registry, with the settings of atom-react's default one.
 * main.tsx provides it through `RegistryContext`, so code outside React reads
 * the same atoms.
 */
export const makeAppRegistry = ({
  ports,
  session,
}: {
  readonly ports: PlatformPorts;
  readonly session: SessionState;
}): AtomRegistry.AtomRegistry =>
  AtomRegistry.make({
    scheduleTask,
    defaultIdleTTL: 400,
    initialValues: [
      [platformAtom, ports],
      [sessionAtom, session],
    ],
  });
export { RegistryContext } from "@linky-fit/linkstr-react";
