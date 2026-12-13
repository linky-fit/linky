import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import type { ContactWithChatState } from "@linky-fit/linky-core/lib/contactChatState";
import type { ContactsNavigate } from "@linky-fit/linky-core/react/contacts/contactsDestination";
import type { ContactSearchCandidate } from "@linky-fit/linky-core/react/contacts/useContactCandidates";
import type { ContactSearchResult } from "@linky-fit/linky-core/react/contacts/useContactEditor";
import {
  contactsAtom,
  contactsLoadedAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { useCallback, useEffect, useRef, useState } from "react";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import {
  goBack,
  useNavigate,
  useReadCurrentRoute,
  useRouteItem,
} from "../navigation/navigate";
import { paramId, type Route } from "../navigation/routes";

export type SavedContact = ContactWithChatState;
const idOf = (c: { readonly id: ContactId }) => c.id;

export const useRouteContact = (kind: "contact" | "contactEdit") => {
  const contacts = useAtomValue(contactsAtom);
  const loaded = useAtomValue(contactsLoadedAtom);
  return useRouteItem(kind, "id", loaded ? contacts : null, idOf);
};

export const useContactsNavigate = (from: Route): ContactsNavigate => {
  const { openTab, push, replace } = useNavigate();
  const readCurrentRoute = useReadCurrentRoute();
  const salt = useAtomValue(deviceSaltAtom);
  return useCallback(
    (destination) => {
      const topKind = readCurrentRoute()?.kind;
      const open =
        from.kind === "contacts" &&
        (topKind === "contactEdit" || topKind === "contactNew")
          ? replace
          : push;
      if (destination.kind === "contacts" || destination.kind === "profile")
        return openTab(destination.kind);
      if (destination.kind === "contact") {
        if (
          from.kind === "contactEdit" &&
          paramId("contactEdit", "id", destination.id, salt) === from.id
        )
          goBack(from);
        else if (from.kind === "contactEdit" || from.kind === "contactNew")
          replace(destination);
        else open(destination);
        return;
      }
      open(destination);
    },
    [from, openTab, push, readCurrentRoute, replace, salt],
  );
};

export const useNearbyCandidates = (
  pubkeys: ReadonlyArray<Pubkey>,
  searchNewContact: (
    query?: string,
    onProgress?: (r: ContactSearchResult) => void,
  ) => Promise<ContactSearchResult>,
): ReadonlyArray<ContactSearchCandidate> => {
  const [found, setFound] = useState<
    ReadonlyMap<string, ContactSearchCandidate>
  >(new Map());
  const requested = useRef(new Set<string>());
  useEffect(() => {
    for (const pk of pubkeys) {
      const npub = encodeNpub(pk);
      if (requested.current.has(npub)) continue;
      requested.current.add(npub);
      const show = (res: ContactSearchResult) => {
        const c =
          res.kind === "found"
            ? res.contacts.find((x) => x.npub === npub)
            : undefined;
        if (c)
          setFound((cur) =>
            new Map(cur).set(npub, {
              ...c,
              isExactMatch: false,
              query: formatShortNpub(npub),
            }),
          );
      };
      void searchNewContact(npub, show).then(show);
    }
  }, [pubkeys, searchNewContact]);

  return pubkeys.map((pk) => {
    const npub = encodeNpub(pk);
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
