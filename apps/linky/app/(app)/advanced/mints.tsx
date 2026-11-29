import { NotBuilt } from "../../../src/navigation/NotBuilt";
import { ServiceEntryRows } from "../../../src/navigation/ServiceEntry";

export default function MintsScreen() {
  return (
    <NotBuilt kind="mints">
      <ServiceEntryRows kind="mint" />
    </NotBuilt>
  );
}
