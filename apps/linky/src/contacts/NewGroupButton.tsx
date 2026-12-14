import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { IconButton } from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";

/** The add page's top bar action that starts a group conversation, while the user turned them on; back from it returns to the list. */
export function NewGroupButton() {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  if (!useAtomValue(showNewGroupConversationAtom)) return null;
  return (
    <IconButton
      icon="MessageCirclePlus"
      size="sm"
      variant="ghost"
      accessibilityLabel={t("newGroupConversation")}
      testID="new-group"
      onPress={() => replace({ kind: "newGroup" })}
    />
  );
}
