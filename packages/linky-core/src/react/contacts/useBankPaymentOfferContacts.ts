import { getBankPaymentOfferCurrency } from "@linky-fit/proxy-payment";
import { useMemo } from "react";
import { contactPictureUrl as picOf } from "../../lib/derivedProfile";
import type { ContactRowLike as Row } from "../../types/appTypes";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";
import { useRecentBankPaymentOfferOutcomes } from "../messages/useBankPaymentOffers";
import { useProxyPaymentCurrenciesOf } from "./useDisplayContacts";
import { useNostrPictureByNpub } from "./useProfileCache";

type Vis = {
  readonly pinned: readonly Row[];
  readonly conversations: readonly Row[];
  readonly others: readonly Row[];
};
export const useBankPaymentOfferContacts = (spd: string, v: Vis) => {
  const curOf = useProxyPaymentCurrenciesOf();
  const pics = useNostrPictureByNpub();
  const out = useRecentBankPaymentOfferOutcomes();
  const cur = getBankPaymentOfferCurrency(spd);
  return useMemo(() => {
    if (!cur) return [];
    return [...v.pinned, ...v.conversations, ...v.others].flatMap((c) => {
      const npub = norm(c.npub ?? "");
      if (!npub || !curOf(npub).includes(cur)) return [];
      const pictureUrl = picOf(npub, pics);
      const recentBankPaymentOfferOutcomes = out.get((c.id ?? "").trim()) ?? [];
      return [{ ...c, pictureUrl, recentBankPaymentOfferOutcomes }];
    });
  }, [cur, curOf, out, pics, v.pinned, v.conversations, v.others]);
};
