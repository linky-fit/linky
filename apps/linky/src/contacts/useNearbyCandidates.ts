import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import type { ContactSearchResult } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { useEffect, useRef, useState } from "react";

/**
 * Nearby npubs as search candidates; each is looked up once, and shows as its short npub until its profile arrives.
 * An npub query is an exact kind-0 lookup only, so who was nearby never reaches a search relay.
 */
export const useNearbyCandidates = (
  pubkeys: ReadonlyArray<Pubkey>,
  searchNewContact: (
    query?: string,
    onProgress?: (result: ContactSearchResult) => void,
  ) => Promise<ContactSearchResult>,
): ReadonlyArray<ContactSearchCandidate> => {
  const [found, setFound] = useState<
    ReadonlyMap<string, ContactSearchCandidate>
  >(new Map());
  const requested = useRef(new Set<string>());

  useEffect(() => {
    for (const pubkey of pubkeys) {
      const npub = encodeNpub(pubkey);
      if (requested.current.has(npub)) continue;
      requested.current.add(npub);
      const show = (result: ContactSearchResult) => {
        const candidate =
          result.kind === "found"
            ? result.contacts.find((contact) => contact.npub === npub)
            : undefined;
        if (candidate)
          setFound((current) =>
            new Map(current).set(npub, {
              ...candidate,
              isExactMatch: false,
              query: formatShortNpub(npub),
            }),
          );
      };
      void searchNewContact(npub, show).then(show);
    }
  }, [pubkeys, searchNewContact]);

  return pubkeys.map((pubkey) => {
    const npub = encodeNpub(pubkey);
    return (
      found.get(npub) ?? {
        isExactMatch: false,
        lnAddress: "",
        name: "",
        npub,
        nip05: "",
        nip05Verified: false,
        pictureUrl: null,
        query: formatShortNpub(npub),
        usesLinky: false,
      }
    );
  });
};
