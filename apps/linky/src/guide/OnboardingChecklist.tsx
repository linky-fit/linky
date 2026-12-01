import { useAtomValue } from "@linky-fit/linkstr-react";
import { useStartContactsGuide } from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsOnboardingCelebratingAtom,
  contactsOnboardingDismissedAtom,
} from "@linky-fit/linky-core/state/shell/guide";
import {
  Button,
  IconButton,
  Notice,
  Progress,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useCurrentRoute } from "../navigation/navigate";
import {
  useDismissChecklist,
  useOnboardingTasks,
  useProgressText,
} from "./onboarding";

/** The "Getting started" card: progress, the next task with its tour, and dismissing it. */
export function ChecklistCard() {
  const { t } = useTranslation();
  const tasks = useOnboardingTasks();
  const celebrating = useAtomValue(contactsOnboardingCelebratingAtom);
  const dismiss = useDismissChecklist();
  const startGuide = useStartContactsGuide();
  const progressText = useProgressText()(tasks);
  const nextTask = tasks.tasks.find((task) => !task.done);
  return (
    <Stack
      gap="$sm"
      marginVertical="$sm"
      padding="$md"
      borderRadius="$card"
      backgroundColor="$surface"
      testID="onboarding-checklist"
    >
      <Row gap="$sm">
        <Text flex={1} variant="label" bold color="$colorSubtle">
          {t("contactsOnboardingTitle")}
        </Text>
        <Text variant="caption" bold color="$colorMuted">
          {progressText}
        </Text>
        <IconButton
          icon="X"
          size="sm"
          accessibilityLabel={t("contactsOnboardingDismiss")}
          onPress={dismiss}
        />
      </Row>
      <Progress
        value={tasks.percent}
        max={100}
        accessibilityLabel={progressText}
      />
      {celebrating || tasks.done === tasks.total ? (
        <Notice
          tone="accent"
          title={t("contactsOnboardingCompletedTitle")}
          description={t("contactsOnboardingCompletedBody")}
        />
      ) : nextTask ? (
        <Row gap="$sm">
          <Text flex={1} bold>
            {nextTask.label}
          </Text>
          <Button size="sm" onPress={() => startGuide(nextTask.key)}>
            {t("contactsOnboardingShowHow")}
          </Button>
        </Row>
      ) : null}
    </Stack>
  );
}

/** The checklist above the contacts while the user has not dismissed it and the contacts tab is on screen. */
export function OnboardingChecklist() {
  const dismissed = useAtomValue(contactsOnboardingDismissedAtom);
  const onContacts = useCurrentRoute()?.kind === "contacts";
  return dismissed || !onContacts ? null : <ChecklistCard />;
}
