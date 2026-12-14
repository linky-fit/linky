import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { IconButton } from "@linky-fit/ui";
import { useNavigate } from "../navigation/navigate";

export function NewGroupButton() {
  const { t } = useTranslation();
  const { replace } = useNavigate();
  return (
    <IconButton
      icon="Users"
      size="sm"
      variant="ghost"
      accessibilityLabel={t("newGroupConversation")}
      testID="new-group"
      onPress={() => replace({ kind: "newGroup" })}
    />
  );
}
