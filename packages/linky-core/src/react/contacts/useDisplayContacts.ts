import { decodeNpub } from "@linky-fit/linkstr";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import { advertisedProxyPaymentCurrencies as advCur } from "@linky-fit/proxy-payment";
import { useCallback, useMemo } from "react";
import type { Translate } from "../../i18n/index";
import * as Derived from "../../lib/derivedProfile";
import type { ProfileStatusCurrency } from "../../lib/nostrStatus";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import * as DC from "../../state/contacts/displayContacts";
import { peerListingsAtom } from "../../state/contacts/listings";
import { profileCacheAtom } from "../../state/contacts/profiles";
import { contactsAtom } from "../../state/contacts/readModel";
import { currentNpubAtom } from "../../state/session/session";
import type * as T from "../../types/appTypes";
import { getContactGroups } from "../../utils/contactGroups";
import { isDeletedContact as isDel } from "../../utils/contactName";
import { formatShortNpub as shortNpub } from "../../utils/formatting";
import { normalizeNpubIdentifier } from "../../utils/nostrNpub";
import { useTranslation } from "../shell";

export type DisplayContact = T.ContactRowLike & {
  isUnknownContact?: boolean;
  unknownPubkeyHex?: string | null;
};
export interface ChatSelectedContact {
  chatPeerSeenAtSec?: number | null;
  chatPeerSeenSinceSec?: number | null;
  groupName?: string | null;
  id: string;
  isUnknownContact?: boolean;
  lnAddress?: string | null;
  name?: string | null;
  npub?: string | null;
  unknownPubkeyHex?: string | null;
}
export type ProxyPaymentCurrenciesOf = (n: string) => ProfileStatusCurrency[];
export const SORT_COLLATOR = {
  usage: "sort",
  numeric: true,
  sensitivity: "variant",
} as const;
export const normNpub = (s?: string | null) => normalizeNpubIdentifier(s ?? "");
export const toUnknownContact = (
  s: DC.UnknownSender,
  t: Translate,
): DisplayContact & { id: string } => {
  const { id, npub, unknownPubkeyHex } = s;
  const lbl =
    (s.profileName ?? "").trim() ||
    (npub ? shortNpub(npub) : t("unknownContactTitle"));
  const name = `${t("unknownContactNamePrefix")} ${lbl}`.trim();
  const base = { id, name, npub, lnAddress: null, groupName: null };
  return { ...base, isUnknownContact: true, unknownPubkeyHex };
};
export const useContacts = () => useV(contactsAtom);
export const useNostrStatusByNpub = () =>
  useV(profileCacheAtom, (c) => c.statusByNpub);
export const useProxyPaymentCurrenciesOf = (): ProxyPaymentCurrenciesOf => {
  const [st, ps] = [useNostrStatusByNpub(), useV(peerListingsAtom)];
  return useCallback(
    (n) => {
      const pk = decodeNpub(n);
      return advCur((pk && ps[pk]?.document) || null, st[n]);
    },
    [ps, st],
  );
};
export const useDisplayContacts = () => {
  const cs = useContacts();
  const senders = useV(DC.unknownSendersAtom);
  const { t } = useTranslation();
  return useMemo(() => {
    const unknownContacts = senders.map((s) => toUnknownContact(s, t));
    const displayContacts: DisplayContact[] = [...cs, ...unknownContacts];
    const displayContactById = new Map<string, DisplayContact>();
    for (const c of displayContacts) {
      const id = (c.id ?? "").trim();
      if (id) displayContactById.set(id, c);
    }
    return { displayContactById, displayContacts, unknownContacts };
  }, [cs, senders, t]);
};
export const useNpubMessageContactInfo = () => {
  const cs = useContacts();
  const names = useV(unknownNamesAtom);
  const own = useV(currentNpubAtom);
  const pics = useV(profileCacheAtom, (c) => c.pictureByNpub);
  const { lang, t } = useTranslation();
  return useCallback(
    (raw: string) => {
      const npub = normNpub(raw);
      if (!npub) return null;
      const known = cs.find((c) => normNpub(c.npub) === npub);
      const fb = shortNpub(npub) || t("unknownContactTitle");
      const displayName = (known?.name ?? "").trim() || names[npub] || fb;
      const def = Derived.deriveDefaultProfile(npub, lang).pictureUrl;
      const pictureUrl = pics[npub] ?? def ?? null;
      const isSaved = Boolean(known) || normNpub(own) === npub;
      return { displayName, isSaved, npub, pictureUrl };
    },
    [cs, lang, names, own, pics, t],
  );
};
export const useMentionContacts = (on: boolean) => {
  const [cs, curOf] = [useContacts(), useProxyPaymentCurrenciesOf()];
  return useMemo(
    () =>
      (on ? cs : []).flatMap((c) => {
        const [name, npub] = [(c.name ?? "").trim(), normNpub(c.npub)];
        if (!name || !npub) return [];
        const groupName = (c.groupName ?? "").trim() || null;
        const [groupNames, statusNames] = [getContactGroups(c), curOf(npub)];
        return [{ name, npub, groupName, groupNames, statusNames }];
      }),
    [cs, curOf, on],
  );
};
export const useProxyPaymentPayerContacts = () => {
  const [cs, curOf] = [useContacts(), useProxyPaymentCurrenciesOf()];
  const { lang } = useTranslation();
  const pics = useV(profileCacheAtom, (c) => c.pictureByNpub);
  return useMemo<T.ProxyPaymentPayerContact[]>(() => {
    const col = new Intl.Collator(lang, SORT_COLLATOR);
    return cs
      .flatMap((contact) => {
        const npub = !isDel(contact) && normNpub(contact.npub);
        const currencies = npub ? curOf(npub) : [];
        if (!npub || !currencies.length) return [];
        const pictureUrl = Derived.contactPictureUrl(npub, pics);
        return [{ contact, currencies, pictureUrl }];
      })
      .sort((a, b) => col.compare(a.contact.name ?? "", b.contact.name ?? ""));
  }, [cs, curOf, lang, pics]);
};
