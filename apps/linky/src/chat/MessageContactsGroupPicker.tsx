import type { Translate } from "@linky-fit/linky-core/i18n/index";
import type { MessageContactsGroupAssignment } from "@linky-fit/linky-core/react/contacts/useNpubMessageContacts";
import { Button, Chip, IconButton, Row, Stack, TextField } from "@linky-fit/ui";
import { useState } from "react";

/** Under a message whose contacts were just saved: puts them into an existing group or a new one. */
export function MessageContactsGroupPicker({
  assignment,
  t,
}: {
  readonly assignment: MessageContactsGroupAssignment;
  readonly t: Translate;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [groupInput, setGroupInput] = useState("");
  const newGroup = groupInput.trim();
  const title = t(
    assignment.contactCount >= 2 && assignment.contactCount <= 4
      ? "addToGroupTitleFew"
      : "addToGroupTitle",
  ).replace("{count}", String(assignment.contactCount));
  return (
    <Stack gap="$sm" testID="chat-contacts-group-picker">
      <Row gap="$xs">
        <Button
          flex={1}
          size="sm"
          variant="ghost"
          icon="FolderPlus"
          aria-expanded={isExpanded}
          onPress={() => setIsExpanded(true)}
        >
          {isExpanded ? title : t("addToGroupAction")}
        </Button>
        <IconButton
          icon="X"
          size="sm"
          accessibilityLabel={t("close")}
          onPress={assignment.onDismiss}
        />
      </Row>
      {isExpanded ? (
        <>
          {assignment.groupNames.length > 0 ? (
            <Row gap="$xs" flexWrap="wrap">
              {assignment.groupNames.map((group) => (
                <Chip
                  key={group}
                  label={group}
                  onPress={() => assignment.onAssign(group)}
                />
              ))}
            </Row>
          ) : null}
          <Row gap="$xs" alignItems="flex-end">
            <Stack flex={1}>
              <TextField
                label={t("groupPlaceholder")}
                hideLabel
                autoFocus
                value={groupInput}
                onChangeText={setGroupInput}
                placeholder={t("groupPlaceholder")}
                onSubmitEditing={() => {
                  if (newGroup) assignment.onAssign(newGroup);
                }}
              />
            </Stack>
            <Button
              disabled={!newGroup}
              onPress={() => assignment.onAssign(newGroup)}
            >
              {t("add")}
            </Button>
          </Row>
        </>
      ) : null}
    </Stack>
  );
}
