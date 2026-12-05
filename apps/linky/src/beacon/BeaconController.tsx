import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useBeaconController,
  useBeaconKeyTable,
  type BeaconKeyTableSource,
} from "@linky-fit/linky-core/react/beacon/useBeaconController";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useCallback } from "react";
import { useNavigate } from "../navigation/navigate";
import { beaconStore } from "./beaconStore";

const BeaconKeyTable = ({
  source,
}: {
  readonly source: BeaconKeyTableSource;
}) => {
  useBeaconKeyTable(beaconStore, source);
  return null;
};

/** Mounted once in the signed-in shell: feeds contacts and keys to the beacon store and opens chats from trade notifications. */
export function BeaconController() {
  const currentNsec = useAtomValue(currentNsecAtom) ?? "";
  const { push } = useNavigate();
  const openChat = useCallback(
    (id: ContactId) => push({ kind: "chat", id }),
    [push],
  );
  const keyTable = useBeaconController(beaconStore, currentNsec, openChat);
  return keyTable ? <BeaconKeyTable source={keyTable} /> : null;
}
