import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import type { ContactId } from "@linky-fit/linksync";
import { useMemo, type SetStateAction } from "react";
import { contactPictureUrl as picUrl } from "../../lib/derivedProfile";
import { contactsAtom } from "../../state/contacts/readModel";
import { lnAddressPayAtom } from "../../state/wallet/contactPay";
import { normalizeNpubIdentifier as normNpub } from "../../utils/nostrNpub";
import { useNostrPictureByNpub } from "../contacts/useProfileCache";

export const useLnAddressPayDraft = () => {
  const [d, set] = useAtom(lnAddressPayAtom);
  const setters = useMemo(
    () => ({
      setLnAddressPayAmount: (a: SetStateAction<string>) =>
        set((c) => ({
          ...c,
          amount: typeof a === "function" ? a(c.amount) : a,
        })),
      setLnAddressPayNote: (note: string) => set((c) => ({ ...c, note })),
      setLnAddressPayContactId: (contactId: ContactId | null) =>
        set((c) => ({ ...c, contactId })),
      setLnAddressPay: set,
    }),
    [set],
  );
  return { lnAddressPayAmount: d.amount, lnAddressPayNote: d.note, ...setters };
};
export const useKnownLnAddressPayContact = (route: string) => {
  const id = useAtomValue(lnAddressPayAtom, (d) => d.contactId);
  const cs = useAtomValue(contactsAtom);
  const pics = useNostrPictureByNpub();
  const hit = id ? (cs.find((x) => x.id === id) ?? null) : null;
  const c = route === "lnAddressPay" ? hit : null;
  return {
    knownLnAddressPayContact: c,
    knownLnAddressPayContactPictureUrl: picUrl(normNpub(c?.npub ?? ""), pics),
  };
};
