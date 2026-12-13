import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactsGuideDoneByTask } from "@linky-fit/linky-core/lib/contactsGuideFollow";
import {
  useContactsGuideOverlay,
  useStartContactsGuide,
} from "@linky-fit/linky-core/react/guide/useContactsGuideControls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  contactsOnboardingHasSupportedAtom,
  hasLinkyNameAtom,
  hasListingsAtom,
} from "@linky-fit/linky-core/state/contacts/onboarding";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import {
  contactsOnboardingCelebratingAtom,
  contactsOnboardingDismissedAtom,
} from "@linky-fit/linky-core/state/shell/guide";
import type { ContactsGuideKey } from "@linky-fit/linky-core/types/appTypes";
import { isDeletedContact } from "@linky-fit/linky-core/utils/contactName";
import {
  Button,
  GuidedTour,
  Icon,
  IconButton,
  ListRow,
  Notice,
  Progress,
  Row,
  Section,
  Stack,
  Text,
  useTourTargetRect,
  type IconName,
} from "@linky-fit/ui";
import { useMemo } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useCurrentRoute } from "../navigation/navigate";
import {
  useContactsTour,
  useDismissChecklist,
  useOnboardingFlags,
  useOnboardingProgress,
  useOnboardingTasks,
} from "./guideState";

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

const progressOf = (
  t: (k: "contactsOnboardingProgress") => string,
  { done, total }: { done: number; total: number },
) =>
  t("contactsOnboardingProgress")
    .replace(/\{done\}/g, String(done))
    .replace(/\{total\}/g, String(total));

export function TutorialScreen() {
  const { t } = useTranslation();
  const tasks = useOnboardingTasks();
  const startGuide = useStartContactsGuide();
  const progressText = progressOf(t, tasks);
  const nextKey = tasks.tasks.find((x) => !x.done)?.key;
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
                <Icon
                  name={task.done ? "CircleCheck" : TASK_ICONS[task.key]}
                  size="sm"
                  color={task.done ? "$accent" : "$colorMuted"}
                />
              }
              title={task.label}
              testID={`tutorial-task-${task.key}`}
              trailing={
                <Button
                  size="sm"
                  variant={
                    task.key === nextKey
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

function ChecklistCard() {
  const { t } = useTranslation();
  const tasks = useOnboardingTasks();
  const celebrating = useAtomValue(contactsOnboardingCelebratingAtom);
  const dismiss = useDismissChecklist();
  const startGuide = useStartContactsGuide();
  const progressText = progressOf(t, tasks);
  const nextTask = tasks.tasks.find((x) => !x.done);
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

export function OnboardingChecklist() {
  const dismissed = useAtomValue(contactsOnboardingDismissedAtom);
  const onContacts = useCurrentRoute()?.kind === "contacts";
  return dismissed || !onContacts ? null : <ChecklistCard />;
}

export function ContactsTour() {
  useOnboardingProgress();
  const f = useOnboardingFlags();
  const hasLinkyName = useAtomValue(hasLinkyNameAtom);
  const hasListings = useAtomValue(hasListingsAtom);
  const hasSupported = useAtomValue(contactsOnboardingHasSupportedAtom);
  const doneByTask = useMemo(
    () =>
      contactsGuideDoneByTask({
        cashuBalance: f.cashuBalance,
        hasBackedUpKeys: f.contactsOnboardingHasBackedUpKeys,
        hasLinkyName,
        hasListings,
        hasPaid: f.contactsOnboardingHasPaid,
        hasSentMessage: f.contactsOnboardingHasSentMessage,
        hasSupported,
      }),
    [
      f.cashuBalance,
      f.contactsOnboardingHasBackedUpKeys,
      f.contactsOnboardingHasPaid,
      f.contactsOnboardingHasSentMessage,
      hasLinkyName,
      hasListings,
      hasSupported,
    ],
  );
  const contacts = useAtomValue(contactsAtom);
  const saved = useMemo(
    () => contacts.filter((c) => !isDeletedContact(c)),
    [contacts],
  );
  useContactsTour(saved, doneByTask);

  const { t } = useTranslation();
  const { activeStep, back, next, stop } = useContactsGuideOverlay();
  const step = activeStep?.step ?? null;
  const target = useTourTargetRect(step?.target ?? null);
  if (!activeStep || !step) return null;
  const n = activeStep.idx + 1;
  return (
    <GuidedTour
      adaptive
      title={t(step.titleKey)}
      description={t(step.bodyKey)}
      step={n}
      total={activeStep.total}
      target={target}
      back={{ label: t("guideBack"), onPress: back }}
      next={{
        label: n >= activeStep.total ? t("guideDone") : t("guideNext"),
        onPress: next,
      }}
      skip={{ label: t("guideSkip"), onPress: stop }}
    />
  );
}
