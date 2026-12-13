import { useMemo } from "react";
import { isDeletedContact } from "../../utils/contactName";
import { formatShortNpub } from "../../utils/formatting";
import { asNonEmptyString as str } from "../../utils/validation";
import { useContactRows } from "../useLinksync";

export interface ContactSummary {
  deleted: boolean;
  id: string;
  lnAddress: string | null;
  name: string | null;
  npub: string | null;
}
export const useContactSummaries = (): Map<string, ContactSummary> => {
  const rows = useContactRows();
  return useMemo(() => {
    const m = new Map<string, ContactSummary>();
    for (const r of rows) {
      const id = str(r.id);
      if (!id || m.has(id)) continue;
      const [lnAddress, name, npub] = [
        str(r.lnAddress),
        str(r.name),
        str(r.npub),
      ];
      m.set(id, { deleted: isDeletedContact(r), id, lnAddress, name, npub });
    }
    return m;
  }, [rows]);
};
export const isPayableContact = (c: ContactSummary): boolean =>
  !c.deleted && (c.npub !== null || c.lnAddress !== null);
export const contactSummaryLabel = (c: ContactSummary): string =>
  c.name ?? c.lnAddress ?? (c.npub ? formatShortNpub(c.npub) : "?");
