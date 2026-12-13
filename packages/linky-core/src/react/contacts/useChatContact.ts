import { encodeNpub } from "@linky-fit/linkstr";
import { useAtomValue as useV } from "@linky-fit/linkstr-react";
import { useMemo } from "react";
import * as Id from "../../lib/contactIdentity";
import { blockListAtom } from "../../state/contacts/blockList";
import { unknownNamesAtom } from "../../state/contacts/chatContacts";
import { currentPubkeyAtom } from "../../state/session/session";
import { normalizeNpubIdentifier as norm } from "../../utils/nostrNpub";
import { useTranslation } from "../shell";
import * as DC from "./useDisplayContacts";

export const useChatContactById = (
  chatId: string | null,
): DC.ChatSelectedContact | null => {
  const { displayContactById: byId } = DC.useDisplayContacts();
  const cs = DC.useContacts();
  const names = useV(unknownNamesAtom);
  const bl = useV(blockListAtom);
  const own = useV(currentPubkeyAtom);
  const { t } = useTranslation();
  return useMemo(() => {
    const id = (chatId ?? "").trim();
    if (!id) return null;
    let src = byId.get(id);
    if (!src) {
      const pk = Id.readUnknownContactIdPubkey(id);
      if (!pk || pk === own || bl.includes(pk)) return null;
      const npub = encodeNpub(pk);
      const u = {
        id,
        npub,
        unknownPubkeyHex: pk,
        profileName: names[npub] ?? null,
      };
      src = DC.toUnknownContact(u, t);
    }
    const normId = (src.id ?? "").trim();
    if (!normId) return null;
    const npub = norm(src.npub ?? "");
    const uPk = Id.normalizePubkeyHex(src.unknownPubkeyHex);
    const groupName = (src.groupName ?? "").trim();
    const sel = cs.find((c) => c.id === chatId);
    const [since, at] = [sel?.chatPeerSeenSinceSec, sel?.chatPeerSeenAtSec];
    return {
      id: normId,
      ...(groupName && { groupName }),
      ...(src.name !== undefined && { name: (src.name ?? "").trim() || null }),
      ...(src.lnAddress !== undefined && {
        lnAddress: (src.lnAddress ?? "").trim() || null,
      }),
      ...(npub && { npub }),
      ...(uPk && { unknownPubkeyHex: uPk }),
      ...(src.isUnknownContact === true && { isUnknownContact: true }),
      ...(since != null &&
        at != null && { chatPeerSeenSinceSec: since, chatPeerSeenAtSec: at }),
    };
  }, [bl, byId, chatId, cs, names, own, t]);
};
