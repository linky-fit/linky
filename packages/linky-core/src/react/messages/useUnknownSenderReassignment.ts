import type { ContactId } from "@linky-fit/linksync";
import { useEffect } from "react";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";

type Row<Id> = { readonly id: Id; readonly npub?: string | null };
export const useUnknownSenderReassignment = (p: {
  contacts: readonly Row<ContactId>[];
  hydrated: boolean;
  reassign: (from: string, to: string) => Promise<number>;
  unknownSenders: readonly Row<string>[];
}): void => {
  const { contacts: cs, hydrated: hyd, reassign, unknownSenders: us } = p;
  useEffect(() => {
    if (!hyd) return;
    for (const u of us) {
      const [uid, npub] = [u.id.trim(), norm(u.npub ?? "")];
      if (!uid || !npub) continue;
      const hit = cs.find((c) => {
        const cid = c.id.trim();
        return cid && cid !== uid && norm(c.npub ?? "") === npub;
      });
      if (hit) void reassign(uid, hit.id);
    }
  }, [cs, hyd, reassign, us]);
};
