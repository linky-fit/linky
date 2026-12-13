import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useGroupConversations } from "@linky-fit/linky-core/react/messages/useGroupConversations";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  activeContactGroupAtom,
  contactsSearchAtom,
} from "@linky-fit/linky-core/state/contacts/contactsList";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { tokenContactPickAtom } from "@linky-fit/linky-core/state/wallet/tokenActivity";
import { formatContactMessageTimestamp } from "@linky-fit/linky-core/utils/formatting";
import { localSeenAtom } from "../chat/localReadCursor";
import {
  AvatarGroup,
  ListRow,
  Section,
  Text,
  StatusDot,
  Row,
} from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";

export function GroupConversations() {
  const paying = useAtomValue(tokenContactPickAtom);
  const filter = useAtomValue(activeContactGroupAtom);
  return !paying && !filter ? <GroupList /> : null;
}

function GroupList() {
  const { groups, me, nameOf, savedNpubOf } = useGroupConversations();
  const seen = useAtomValue(localSeenAtom);
  const pictures = useNostrPictureByNpub();
  const { push } = useNavigate();
  const { t } = useTranslation();
  const search = useAtomValue(contactsSearchAtom).trim().toLowerCase();
  const showCreate = useAtomValue(showNewGroupConversationAtom) && !search;
  const rows = groups?.map((group) => {
    const latest = group.messages[0];
    if (!latest) return null;
    const people = group.recipients.map((key) => ({
      name: nameOf(key),
      uri: contactPictureUrl(savedNpubOf(key), pictures) ?? undefined,
    }));
    const names = people.map((person) => person.name);
    const title = group.subject ?? names.join(", ");
    if (
      search &&
      ![title, ...names].some((name) => name.toLowerCase().includes(search))
    )
      return null;
    const author = latest.from === me ? t("nearbyYou") : nameOf(latest.from);
    return (
      <ListRow
        key={group.id}
        testID="group-row"
        title={
          <Text bold numberOfLines={1}>
            {title}
          </Text>
        }
        leading={
          <Row gap="$xs" alignItems="center">
            <AvatarGroup people={people} max={2} />
            {latest.from !== me && latest.sentAt > seen(group.id) ? (
              <StatusDot
                testID="group-unread"
                tone="accent"
                accessibilityLabel={t("chatUnreadDivider")}
              />
            ) : null}
          </Row>
        }
        description={
          <Text variant="caption" color="$colorMuted" numberOfLines={1}>
            {author}: {latest.deleted ? t("chatMessageDeleted") : latest.text}
          </Text>
        }
        meta={formatContactMessageTimestamp(latest.sentAt)}
        chevron={false}
        onPress={() => push({ kind: "groupConversation", id: group.id })}
      />
    );
  });
  if (!showCreate && !rows?.some(Boolean)) return null;
  return (
    <Section title={t("groupConversations")}>
      {showCreate ? (
        <ListRow
          icon="Users"
          title={t("newGroupConversation")}
          onPress={() => push({ kind: "newGroup" })}
          testID="new-group"
        />
      ) : null}
      {rows}
    </Section>
  );
}
