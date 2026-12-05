import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useBeaconController,
  useBeaconKeyTable,
  type BeaconKeyTableSource,
} from "@linky-fit/linky-core/react/beacon/useBeaconController";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
import { useCallback, useSyncExternalStore } from "react";
import { useNavigate } from "../navigation/navigate";
import { beaconStore } from "./beaconStore";
import {
  isIdentityChanging,
  subscribeIdentityChanging,
} from "./identityChange";

// Android destroys the activity, and the tree with it, while the service runs on; only the explicit paths stop the beacon.
const LIFETIME = { keepRunningOnUnmount: true } as const;

const BeaconKeyTable = ({
  source,
}: {
  readonly source: BeaconKeyTableSource;
}) => {
  useBeaconKeyTable(beaconStore, source, LIFETIME);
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
  const keyTable = useBeaconController(
    beaconStore,
    currentNsec,
    openChat,
    LIFETIME,
  );
  // Unmounting cancels a pending key-table update, which would cache the old identity's keys again.
  const identityChanging = useSyncExternalStore(
    subscribeIdentityChanging,
    isIdentityChanging,
  );
  return keyTable && !identityChanging ? (
    <BeaconKeyTable source={keyTable} />
  ) : null;
}
