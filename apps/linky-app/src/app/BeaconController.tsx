import type { ContactId } from "@linky-fit/linksync";
import {
  useBeaconController,
  useBeaconKeyTable,
  type BeaconKeyTableSource,
} from "@linky-fit/linky-core/react/beacon/useBeaconController";
import { navigateTo } from "../hooks/useRouting";
import { beaconStore } from "./lib/beaconStore";

const openChat = (id: ContactId) => navigateTo({ route: "chat", id });

const BeaconKeyTable = ({ source }: { source: BeaconKeyTableSource }) => {
  useBeaconKeyTable(beaconStore, source);
  return null;
};

/** Mounted once in the authenticated shell: feeds contacts and keys to the beacon store and opens chats from trade notifications. */
export const BeaconController = ({ currentNsec }: { currentNsec: string }) => {
  const keyTable = useBeaconController(beaconStore, currentNsec, openChat);
  return keyTable ? <BeaconKeyTable source={keyTable} /> : null;
};
