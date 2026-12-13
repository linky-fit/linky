import type { SharedListing } from "@linky-fit/linkstr";
import { useAtom, useAtomSet } from "@linky-fit/linkstr-react";
import { reportAppLog } from "../../inspector/appLog";
import { attachedListingsAtom } from "../../state/messages/chat";

const attachOne = (id: string, s: SharedListing) => {
  const summary = `Listing attached to a chat: ${s.listing.side}`;
  const links = { contact: id, pubkey: s.author };
  const payload = { listingId: s.listing.id };
  reportAppLog({ tag: "listings.attached", summary, links, payload });
  return (c: Readonly<Record<string, SharedListing>>) => ({ ...c, [id]: s });
};
export const useAttachedListing = (id: string) => {
  const [m, set] = useAtom(attachedListingsAtom);
  const attach = (s: SharedListing) => set(attachOne(id, s));
  const clear = () =>
    set((c) => Object.fromEntries(Object.entries(c).filter(([k]) => k !== id)));
  return { attached: m[id] ?? null, attach, clear };
};
export const useAttachListingToChat = (open: (id: string) => void) => {
  const set = useAtomSet(attachedListingsAtom);
  return (id: string, s: SharedListing) => (set(attachOne(id, s)), open(id));
};
