import { useAtomValue } from "@linky-fit/linkstr-react";
import { contactsGuideDoneByTask } from "@linky-fit/linky-core/lib/contacts";
import {
  useContactsGuideOverlay,
  useStartContactsGuide,
} from "@linky-fit/linky-core/react/contacts";
import { useTranslation } from "@linky-fit/linky-core/react/misc";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as SSh from "@linky-fit/linky-core/state/shell";
import {
  type ContactsGuideKey,
  isDeletedContact,
} from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { useMemo } from "react";
import { AppScreen } from "../navigation/AppScreen";
import { useCurrentRoute } from "../navigation/navigate";
import * as Guide from "./guideState";
const TASK_ICONS: Record<ContactsGuideKey, UI.IconName> = {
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
  const tasks = Guide.useOnboardingTasks();
  const startGuide = useStartContactsGuide();
  const progressText = progressOf(t, tasks);
  const nextKey = tasks.tasks.find((x) => !x.done)?.key;
  return (
    <AppScreen route={{ kind: "settingsTutorial" }}>
      <UI.Stack gap="$lg">
        <UI.Text color="$colorMuted">{t("tutorialIntro")}</UI.Text>
        <UI.Stack gap="$sm">
          <UI.Text variant="caption" bold color="$colorMuted">
            {progressText}
          </UI.Text>
          <UI.Progress
            value={tasks.percent}
            max={100}
            accessibilityLabel={progressText}
          />
        </UI.Stack>
        <UI.Section grouped>
          {tasks.tasks.map((task) => (
            <UI.ListRow
              key={task.key}
              leading={
                <UI.Icon
                  name={task.done ? "CircleCheck" : TASK_ICONS[task.key]}
                  size="sm"
                  color={task.done ? "$accent" : "$colorMuted"}
                />
              }
              title={task.label}
              testID={`tutorial-task-${task.key}`}
              trailing={
                <UI.Button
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
                </UI.Button>
              }
            />
          ))}
        </UI.Section>
      </UI.Stack>
    </AppScreen>
  );
}
function ChecklistCard() {
  const { t } = useTranslation();
  const tasks = Guide.useOnboardingTasks();
  const celebrating = useAtomValue(SSh.contactsOnboardingCelebratingAtom);
  const dismiss = Guide.useDismissChecklist();
  const startGuide = useStartContactsGuide();
  const progressText = progressOf(t, tasks);
  const nextTask = tasks.tasks.find((x) => !x.done);
  return (
    <UI.Stack
      gap="$sm"
      marginVertical="$sm"
      padding="$md"
      borderRadius="$card"
      backgroundColor="$surface"
      testID="onboarding-checklist"
    >
      <UI.Row gap="$sm">
        <UI.Text flex={1} variant="label" bold color="$colorSubtle">
          {t("contactsOnboardingTitle")}
        </UI.Text>
        <UI.Text variant="caption" bold color="$colorMuted">
          {progressText}
        </UI.Text>
        <UI.IconButton
          icon="X"
          size="sm"
          accessibilityLabel={t("contactsOnboardingDismiss")}
          onPress={dismiss}
        />
      </UI.Row>
      <UI.Progress
        value={tasks.percent}
        max={100}
        accessibilityLabel={progressText}
      />
      {celebrating || tasks.done === tasks.total ? (
        <UI.Notice
          tone="accent"
          title={t("contactsOnboardingCompletedTitle")}
          description={t("contactsOnboardingCompletedBody")}
        />
      ) : nextTask ? (
        <UI.Row gap="$sm">
          <UI.Text flex={1} bold>
            {nextTask.label}
          </UI.Text>
          <UI.Button size="sm" onPress={() => startGuide(nextTask.key)}>
            {t("contactsOnboardingShowHow")}
          </UI.Button>
        </UI.Row>
      ) : null}
    </UI.Stack>
  );
}
export function OnboardingChecklist() {
  const dismissed = useAtomValue(SSh.contactsOnboardingDismissedAtom);
  const kind = useCurrentRoute()?.kind;
  return dismissed || kind !== "contacts" ? null : <ChecklistCard />;
}
export function ContactsTour() {
  Guide.useOnboardingProgress();
  const f = Guide.useOnboardingFlags();
  const hasLinkyName = useAtomValue(SCon.hasLinkyNameAtom);
  const hasListings = useAtomValue(SCon.hasListingsAtom);
  const hasSupported = useAtomValue(SCon.contactsOnboardingHasSupportedAtom);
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
  const contacts = useAtomValue(SCon.contactsAtom);
  const saved = useMemo(
    () => contacts.filter((c) => !isDeletedContact(c)),
    [contacts],
  );
  Guide.useContactsTour(saved, doneByTask);
  const { t } = useTranslation();
  const { activeStep, back, next, stop } = useContactsGuideOverlay();
  const step = activeStep?.step ?? null;
  const target = UI.useTourTargetRect(step?.target ?? null);
  if (!activeStep || !step) return null;
  const n = activeStep.idx + 1;
  return (
    <UI.GuidedTour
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
