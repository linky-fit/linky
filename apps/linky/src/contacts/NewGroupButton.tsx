import { useAtomValue } from "@linky-fit/linkstr-react";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { showNewGroupConversationAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import { Button } from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";

/** Starts a group conversation from the add page, while the user turned them on; back from it returns to the list. */
export function NewGroupButton() {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  if (!useAtomValue(showNewGroupConversationAtom)) return null;
  return (
    <Button
      icon="Users"
      variant="secondary"
      testID="new-group"
      onPress={() => replace({ kind: "newGroup" })}
    >
      {t("newGroupConversation")}
    </Button>
  );
}
