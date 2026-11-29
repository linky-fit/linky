import { NotBuilt } from "../../src/navigation/NotBuilt";
import { ServiceEntryRows } from "../../src/navigation/ServiceEntry";

export default function EvoluServersScreen() {
  return (
    <NotBuilt kind="evoluServers">
      <ServiceEntryRows kind="evoluServer" />
    </NotBuilt>
  );
}
