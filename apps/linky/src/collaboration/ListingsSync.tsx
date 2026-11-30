import type { Pubkey } from "@linky-fit/linkstr";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import {
  useListingsPublisher,
  useListingsRecipients,
  useListingsWatch,
  usePeerListingsStore,
} from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";
import {
  useAccountHydrated,
  useContactRows,
  useContactsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import type { ListingsRecipient } from "@linky-fit/linky-core/lib/listingAudience";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { currentPubkeyAtom } from "@linky-fit/linky-core/state/session/session";
import { hiddenListingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { subscribeAppHidden } from "../platform/appHidden";

const NO_RECIPIENTS: ReadonlyArray<ListingsRecipient> = [];

interface ListingsSyncProps {
  /** The device is online and the app in the foreground, with the identity settled. */
  readonly networkEnabled: boolean;
}

function Sync({
  ownPubkey,
  networkEnabled,
}: ListingsSyncProps & { readonly ownPubkey: Pubkey }) {
  const recipients = useListingsRecipients(ownPubkey);
  usePeerListingsStore(ownPubkey);
  // A new watch reads every document again, as after a return to the foreground.
  useListingsWatch(networkEnabled ? recipients : NO_RECIPIENTS);
  useListingsPublisher(ownPubkey, recipients, {
    active: networkEnabled,
    subscribeAppHidden,
  });
  useHiddenListingsMigration({
    contactRows: useContactRows(),
    contactsRepository: useContactsRepository(),
    hiddenListingsRepository: useAtomSuspense(hiddenListingsRepositoryAtom)
      .value,
    hydrated: useAccountHydrated(),
    kv: useAtomValue(platformAtom).kv,
  });
  return null;
}

/**
 * The listings document's owner: keeps the contacts' stored documents in
 * memory from the start, and while the network is on watches their documents
 * and publishes the user's own whenever its content changed since the last
 * accepted publish.
 */
export function ListingsSync({ networkEnabled }: ListingsSyncProps) {
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  return ownPubkey ? (
    <Sync ownPubkey={ownPubkey} networkEnabled={networkEnabled} />
  ) : null;
}
