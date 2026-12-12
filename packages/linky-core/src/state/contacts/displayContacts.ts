import { encodeNpub, Pubkey } from "@linky-fit/linkstr";
import { Option } from "effect";
import { keepUnchangedRows } from "../../utils/structuralSharing";
import { mergeBankPaymentOffersIntoLastMessageByContactId } from "../../lib/bankPaymentOfferRows";
import {
  isUnknownContactId,
  normalizePubkeyHex,
  readUnknownContactIdPubkey,
} from "../../lib/contactIdentity";
import { bankPaymentOfferMessagesAtom } from "../messages/bankOffers";
import { messagesByContactAtom } from "../messages/readModel";
import { keepRead } from "../platform";
import { currentPubkeyAtom } from "../session/session";
import { blockListAtom } from "./blockList";
import { unknownNamesAtom } from "./chatContacts";
export const lastVisibleMessageByContactIdAtom = keepRead((get) =>
  mergeBankPaymentOffersIntoLastMessageByContactId(
    get(messagesByContactAtom).lastMessageByContactId,
    get(bankPaymentOfferMessagesAtom),
  ),
);
export interface UnknownSender {
  readonly id: string;
  readonly npub: string | null;
  readonly unknownPubkeyHex: string | null;
  readonly profileName: string | null;
}
export const unknownSendersAtom = keepRead((get): UnknownSender[] => {
  const { messagesByContactId } = get(messagesByContactAtom);
  const own = normalizePubkeyHex(get(currentPubkeyAtom));
  const names = get(unknownNamesAtom);
  const blocked = new Set(get(blockListAtom));
  const out = new Map<string, UnknownSender>();
  for (const [rawId, lastMsg] of get(lastVisibleMessageByContactIdAtom)) {
    const id = rawId.trim();
    if (!id || !isUnknownContactId(id)) continue;
    let pubkey = readUnknownContactIdPubkey(id);
    if (!pubkey) {
      for (const m of messagesByContactId.get(id) ?? []) {
        const p = normalizePubkeyHex(m.pubkey);
        if (p && !blocked.has(p) && (!own || own !== p)) {
          pubkey = p;
          break;
        }
      }
    }
    pubkey ??= normalizePubkeyHex(lastMsg.pubkey) ?? null;
    if (pubkey && (blocked.has(pubkey) || (own && pubkey === own))) continue;
    const npub = pubkey ? encodeNpub(Pubkey.make(pubkey)) : null;
    out.set(id, {
      id,
      npub,
      unknownPubkeyHex: pubkey,
      profileName: npub ? (names[npub] ?? null) : null,
    });
  }
  return keepUnchangedRows(Option.getOrUndefined(get.self<UnknownSender[]>()), [
    ...out.values(),
  ]);
});
