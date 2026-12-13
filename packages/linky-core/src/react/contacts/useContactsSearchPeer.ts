import { useAtomValue } from "@linky-fit/linkstr-react";
import { useEffect, useState } from "react";
import { currentNpubAtom } from "../../state/session/session";
import { normalizeContactSearchQuery as normQ } from "../../utils/profileShareUrl";
import { useLatest } from "../useLatest";
import * as Cands from "./useContactCandidates";
import { useContacts } from "./useDisplayContacts";

type Found = {
  c: Cands.ContactSearchCandidate | null;
  q: string;
  done: boolean;
};
export const isContactsSearchExact = (s: string): boolean =>
  Cands.isExactContactQuery(normQ(s));
export const useContactsSearchPeer = (search: string) => {
  const cs = useContacts();
  const own = useAtomValue(currentNpubAtom);
  const resolveRef = useLatest(
    Cands.useContactCandidates(cs, own).resolveExactContact,
  );
  const q = normQ(search);
  const active = Cands.isExactContactQuery(q);
  const [f, setF] = useState<Found | null>(null);
  useEffect(() => {
    if (!active) return;
    let dead = false;
    const set = (c: Found["c"], done: boolean) => !dead && setF({ c, q, done });
    const id = setTimeout(() => {
      set(null, false);
      void resolveRef
        .current(q, (c) => set(c, false))
        .then((r) => set(r.kind === "resolved" ? r.contact : null, true));
    }, 600);
    return () => ((dead = true), clearTimeout(id));
  }, [active, q, resolveRef]);
  if (!active) return { candidate: null, searching: false };
  return f?.q === q
    ? { candidate: f.c, searching: !f.done }
    : { candidate: null, searching: true };
};
