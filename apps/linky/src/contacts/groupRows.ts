import { encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import {
  type GroupConversation,
  useGroupConversations,
} from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  activeContactGroupAtom,
  contactsSearchAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { normalizeSearchText } from "@linky-fit/linky-core/utils/searchText";
import type { AvatarProps } from "@linky-fit/ui";
import { useMemo } from "react";
import { localSeenAtom } from "../chat/localReadCursor";
import { groupMessagePreview } from "../chat/groupMessageText";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import { paramId } from "../navigation/routes";
import type { SaltedId } from "../navigation/saltedId";

/** A group conversation as a row of the contacts list. */
export interface GroupRowEntry {
  readonly id: string;
  readonly peers: readonly Pubkey[];
  readonly title: string;
  readonly people: readonly Pick<AvatarProps, "name" | "uri">[];
  readonly preview: string;
  /** When its newest message came; it sorts the row among the direct conversations. */
  readonly lastAt: number;
  /** When its newest unread message came, or 0. */
  readonly unreadAt: number;
  readonly active: boolean;
}

/**
 * The group conversations the contacts list shows among the direct ones,
 * omitted while a token waits for its contact or a contact
 * filter is applied, as neither concerns a group.
 */
export function useGroupRows(
  openId: SaltedId | null,
): readonly GroupRowEntry[] {
  const paying = useAtomValue(tokenContactPickAtom);
  const filter = useAtomValue(activeContactGroupAtom);
  const salt = useAtomValue(deviceSaltAtom);
  const { groups, me, nameOf, savedNpubOf, blocked } = useGroupConversations();
  const seen = useAtomValue(localSeenAtom);
  const pictures = useNostrPictureByNpub();
  const { t } = useTranslation();
  const search = normalizeSearchText(useAtomValue(contactsSearchAtom));
  return useMemo(() => {
    if (paying || filter || !groups) return [];
    return groups.flatMap((group: GroupConversation) => {
      const latest = group.messages[0];
      if (!latest) return [];
      const people = group.recipients.map((key) => ({
        name: nameOf(key),
        uri: blocked.has(key)
          ? undefined
          : (contactPictureUrl(savedNpubOf(key), pictures) ??
            pictures[encodeNpub(key)] ??
            undefined),
      }));
      const names = people.map((person) => person.name);
      const title = group.subject ?? names.join(", ");
      if (
        search &&
        ![title, ...names].some((name) =>
          normalizeSearchText(name).includes(search),
        )
      )
        return [];
      const author = latest.from === me ? t("nearbyYou") : nameOf(latest.from);
      return [
        {
          id: group.id,
          peers: group.recipients,
          title,
          people,
          preview: groupMessagePreview(latest, author, t),
          lastAt: latest.sentAt,
          unreadAt:
            latest.from !== me && latest.sentAt > seen(group.id)
              ? latest.sentAt
              : 0,
          active:
            openId !== null &&
            paramId("groupConversation", "id", group.id, salt) === openId,
        },
      ];
    });
  }, [
    blocked,
    filter,
    groups,
    me,
    nameOf,
    openId,
    paying,
    pictures,
    salt,
    savedNpubOf,
    search,
    seen,
    t,
  ]);
}
