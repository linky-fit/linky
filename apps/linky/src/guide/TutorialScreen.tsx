import { useStartContactsGuide } from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import type { ContactsGuideKey } from "@linky-fit/linky-core/types/appTypes";
import {
  Button,
  Icon,
  ListRow,
  Progress,
  Section,
  Stack,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { AppScreen } from "../navigation/AppScreen";
import { useOnboardingTasks, useProgressText } from "./onboarding";

const TASK_ICONS: Record<ContactsGuideKey, IconName> = {
  add_contact: "UserPlus",
  backup_keys: "ShieldCheck",
  beacon: "Radio",
  groups: "Users",
  linky_name: "Zap",
  listings: "Package",
  message: "MessageCircleMore",
  pay: "HandCoins",
  proxy_payment: "Landmark",
  support: "HeartHandshake",
  topup: "ArrowDownRight",
};

/** The getting-started tasks, each replayable from its Show how. */
export function TutorialScreen() {
  const { t } = useTranslation();
  const tasks = useOnboardingTasks();
  const startGuide = useStartContactsGuide();
  const progressText = useProgressText()(tasks);
  const nextTaskKey = tasks.tasks.find((task) => !task.done)?.key;
  return (
    <AppScreen route={{ kind: "settingsTutorial" }}>
      <Stack gap="$lg">
        <Text color="$colorMuted">{t("tutorialIntro")}</Text>
        <Stack gap="$sm">
          <Text variant="caption" bold color="$colorMuted">
            {progressText}
          </Text>
          <Progress
            value={tasks.percent}
            max={100}
            accessibilityLabel={progressText}
          />
        </Stack>
        <Section grouped>
          {tasks.tasks.map((task) => (
            <ListRow
              key={task.key}
              leading={
                task.done ? (
                  <Icon name="CircleCheck" size="sm" color="$accent" />
                ) : (
                  <Icon
                    name={TASK_ICONS[task.key]}
                    size="sm"
                    color="$colorMuted"
                  />
                )
              }
              title={task.label}
              testID={`tutorial-task-${task.key}`}
              trailing={
                <Button
                  size="sm"
                  variant={
                    task.key === nextTaskKey
                      ? "primary"
                      : task.done
                        ? "ghost"
                        : "secondary"
                  }
                  onPress={() => startGuide(task.key, task.done)}
                >
                  {t("contactsOnboardingShowHow")}
                </Button>
              }
            />
          ))}
        </Section>
      </Stack>
    </AppScreen>
  );
}
