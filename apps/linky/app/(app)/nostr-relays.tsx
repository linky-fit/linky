import { NotBuilt } from "../../src/navigation/NotBuilt";
import { ServiceEntryRows } from "../../src/navigation/ServiceEntry";

export default function NostrRelaysScreen() {
  return (
    <NotBuilt kind="nostrRelays">
      <ServiceEntryRows kind="nostrRelay" />
    </NotBuilt>
  );
}
