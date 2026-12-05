import type { Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import {
  useListingsPublisher,
  useListingsRecipients,
  useListingsWatch,
  usePeerListingsStore,
} from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { subscribeAppHidden } from "../platform/appHidden";

const ListingsSync = ({ ownPubkey }: { ownPubkey: Pubkey }): null => {
  const recipients = useListingsRecipients(ownPubkey);
  usePeerListingsStore(ownPubkey);
  useListingsWatch(recipients);
  useListingsPublisher(ownPubkey, recipients, { subscribeAppHidden });
  return null;
};

/** Mounted once in the authenticated shell: watches contacts' listings and publishes the own ones, with the contacts' network listings passed on. */
export const ListingsController = () => {
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  return ownPubkey ? <ListingsSync ownPubkey={ownPubkey} /> : null;
};
