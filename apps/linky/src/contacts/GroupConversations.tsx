import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { formatContactMessageTimestamp } from "@linky-fit/linky-core/utils/formatting";
import { ContactRow, IconButton, Stack, SwipeRow, Text } from "@linky-fit/ui";
import { memo } from "react";
import { useNavigate } from "../navigation/navigate";
import type { GroupRowEntry } from "./groupRows";
import { usePinSwipe } from "./pinSwipe";

/** A group conversation in the contacts list: swiping it right pins or unpins it. */
export const GroupConversationRow = memo(function GroupConversationRow({
  entry,
  pinned,
}: {
  readonly entry: GroupRowEntry;
  readonly pinned: boolean;
}) {
  const { t } = useTranslation();
  const { push } = useNavigate();
  const swipeRight = usePinSwipe(entry.peers, pinned);
  return (
    <SwipeRow swipeRight={swipeRight}>
      <Stack
        testID="group-row"
        data-unread={entry.unreadAt > 0 ? "true" : undefined}
      >
        <ContactRow
          name={entry.title}
          avatarPeople={entry.people}
          pinned={pinned}
          pinnedLabel={t("conversationPinned")}
          preview={
            <Text variant="caption" color="$colorMuted" numberOfLines={1}>
              {entry.preview}
            </Text>
          }
          time={formatContactMessageTimestamp(entry.lastAt)}
          unread={entry.unreadAt > 0}
          selected={entry.active}
          onPress={() => push({ kind: "groupConversation", id: entry.id })}
        />
      </Stack>
    </SwipeRow>
  );
});

/** The top bar action that starts a group conversation, while the user turned them on. */
export function NewGroupButton() {
  const { t } = useTranslation();
  const { push } = useNavigate();
  if (!useAtomValue(showNewGroupConversationAtom)) return null;
  return (
    <IconButton
      icon="MessageCirclePlus"
      size="sm"
      variant="ghost"
      accessibilityLabel={t("newGroupConversation")}
      testID="new-group"
      onPress={() => push({ kind: "newGroup" })}
    />
  );
}
