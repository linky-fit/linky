import { parsePubkey, type Pubkey } from "@linky-fit/linkstr";
import { Atom } from "effect/reactivity";
import { isDeletedContact } from "../../utils/contactName";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { blockListAtom } from "./blockList";
import {
  peerListingsAtom,
  peerListingsReachReader,
  type PeerListings,
} from "./listings";
import { contactsAtom } from "./readModel";

/** A key slot in a saved contact's encrypted listings shows they saved us back. */
export const proxyContactsAtom = Atom.readable((get) => {
  const peers = get(peerListingsAtom);
  const blocked = new Set(get(blockListAtom));
  const mutual = new Map<Pubkey, PeerListings>();
  for (const contact of get(contactsAtom)) {
    if (isDeletedContact(contact)) continue;
    const npub = normalizeNpubIdentifier(contact.npub ?? "");
    const peer = npub ? parsePubkey(npub) : null;
    if (!peer || blocked.has(peer)) continue;
    const listings = peers[peer];
    if (listings && peerListingsReachReader(listings))
      mutual.set(peer, listings);
  }
  return mutual;
});
