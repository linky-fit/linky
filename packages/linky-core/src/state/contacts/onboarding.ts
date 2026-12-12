import { Atom } from "effect/reactivity";
import { parseProfileGeneralStatus } from "../../lib/nostrStatus";
import * as C from "../../utils/constants";
import { bankPaymentOfferMessagesAtom } from "../messages/bankOffers";
import { messagesByContactAtom } from "../messages/readModel";
import { kvSeededAtom } from "../platform";
import { listingRecordsAtom } from "./listingRows";
import { myProfileAtom, ownedLightningAddressesAtom } from "./profiles";
import { contactGroupsAtom } from "./readModel";
const flagAtom = (k: string) =>
  kvSeededAtom(
    (kv) => kv.getItem(k) === "1",
    (kv, d) => {
      if (d) kv.setItem(k, "1");
    },
  );
export const contactsOnboardingHasPaidAtom = flagAtom(
  C.CONTACTS_ONBOARDING_HAS_PAID_STORAGE_KEY,
);
export const contactsOnboardingHasBackedUpKeysAtom = flagAtom(
  C.CONTACTS_ONBOARDING_HAS_BACKUPED_KEYS_STORAGE_KEY,
);
export const contactsOnboardingHasSupportedAtom = flagAtom(
  C.CONTACTS_ONBOARDING_HAS_SUPPORTED_STORAGE_KEY,
);
export const hasLinkyNameAtom = Atom.readable((get) =>
  get(ownedLightningAddressesAtom).addresses.some((a) =>
    a.toLowerCase().endsWith("@linky.fit"),
  ),
);
export const hasContactGroupsAtom = Atom.readable(
  (get) => get(contactGroupsAtom).groupNames.length > 0,
);
export const hasProxyPaymentSetupAtom = Atom.readable(
  (get) =>
    parseProfileGeneralStatus(get(myProfileAtom).status).currencies.length >
      0 || get(bankPaymentOfferMessagesAtom).length > 0,
);
export const contactsOnboardingHasSentMessageAtom = Atom.readable((get) =>
  get(messagesByContactAtom).recentMessages.some((m) => m.direction === "out"),
);
export const hasListingsAtom = Atom.readable(
  (get) => (get(listingRecordsAtom)?.length ?? 0) > 0,
);
