import type { Pubkey } from "@linky-fit/linkstr";
import { useAtomSuspense, useAtomValue } from "@linky-fit/linkstr-react";
import {
  useListingsPublisher,
  useListingsWatch,
  usePeerListingsStore,
  useRecipientsOf,
} from "@linky-fit/linky-core/react/collaboration/listingsSync";
import { usePrivateContactsPublisher } from "@linky-fit/linky-core/react/contacts/usePrivateContactsPublisher";
import { useHiddenListingsMigration } from "@linky-fit/linky-core/react/collaboration/useHiddenListingsMigration";
import {
  useContactsRepository,
  useLinkyStore,
  useScopeRows,
} from "@linky-fit/linky-core/react/useLinksync";
import type { ListingsRecipient } from "@linky-fit/linky-core/lib/listingAudience";
import type { ContactRecord } from "@linky-fit/linksync";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentPubkeyAtom,
  externalSignerAtom,
} from "@linky-fit/linky-core/state/session/session";
import { hiddenListingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { useMemo } from "react";
import { subscribeAppHidden } from "../platform/appHidden";

const NO_RECIPIENTS: ReadonlyArray<ListingsRecipient> = [];
const NO_CONTACTS: ReadonlyArray<ContactRecord> = [];

interface ListingsSyncProps {
  /** The device is online and the app in the foreground, with the identity settled. */
  readonly networkEnabled: boolean;
  /** This start's mute list sync for the identity finished, so the block list holds blocks made on other devices. */
  readonly muteListSettled: boolean;
}

function Sync({
  ownPubkey,
  networkEnabled,
  muteListSettled,
}: ListingsSyncProps & { readonly ownPubkey: Pubkey }) {
  const store = useLinkyStore();
  const contactsRepository = useContactsRepository();
  const contacts = useScopeRows("contacts", contactsRepository);
  const recipients = useRecipientsOf(contacts.rows, ownPubkey);
  usePrivateContactsPublisher(
    ownPubkey,
    contacts.rows ?? NO_CONTACTS,
    recipients,
    networkEnabled && muteListSettled && contacts.complete,
    contacts.isCurrent,
  );
  const signer = useAtomValue(externalSignerAtom);
  const listingsEnabled = networkEnabled && !signer;
  const peerDocuments = usePeerListingsStore(ownPubkey);
  useListingsWatch(ownPubkey, listingsEnabled ? recipients : NO_RECIPIENTS);
  useListingsPublisher(ownPubkey, recipients, {
    active: listingsEnabled && muteListSettled,
    read: contacts.rows !== undefined && peerDocuments.read,
    complete: contacts.complete && peerDocuments.complete,
    contactsCurrent: contacts.isCurrent,
    peersCurrent: peerDocuments.isCurrent,
    subscribeAppHidden,
  });
  useHiddenListingsMigration({
    contactRows: contacts.rows ?? NO_CONTACTS,
    contactsRepository,
    hiddenListingsRepository: useAtomSuspense(hiddenListingsRepositoryAtom)
      .value,
    complete: contacts.complete,
    stillComplete: useMemo(() => store.complete("contacts"), [store]),
    kv: useAtomValue(platformAtom).kv,
  });
  return null;
}

/**
 * The listings document's owner: keeps the contacts' stored documents in
 * memory from the start, and while the network is on watches their documents
 * and publishes the user's own whenever its content changed since the last
 * accepted publish, once everything the document is built from was read and
 * no retired shard can still change it.
 */
export function ListingsSync(props: ListingsSyncProps) {
  const ownPubkey = useAtomValue(currentPubkeyAtom);
  return ownPubkey ? (
    <Sync key={ownPubkey} ownPubkey={ownPubkey} {...props} />
  ) : null;
}
