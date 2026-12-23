import {
  RegistryContext,
  useAtom,
  useAtomSet,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { useLoadedSetting } from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNpubAtom } from "@linky-fit/linky-core/state/session/session";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import {
  Button,
  Disclosure,
  ListRow,
  Spinner,
  Text,
  TextField,
} from "@linky-fit/ui";
import { Atom } from "effect/reactivity";
import { useContext, useRef, useState, type ReactNode } from "react";
import { Platform } from "react-native";
import { deleteAccount } from "./accountDeletion";
import { SignOutRow } from "./settings/SignOutRow";
import { LaneMigrationGate } from "./shell/LaneMigrationGate";
import { OnboardingStep, StepHeading } from "./onboarding/OnboardingChrome";

const reviewingAtom = Atom.keepAlive(
  Atom.make(
    Platform.OS === "web" &&
      globalThis.location?.pathname.replace(/\/$/, "") === "/restore" &&
      new URLSearchParams(globalThis.location.search).has("delete-account"),
  ),
);

export function DeleteAccountRow() {
  const { t } = useTranslation();
  const open = useAtomSet(reviewingAtom);
  return (
    <ListRow
      icon="Trash2"
      title={t("deleteAccount")}
      testID="delete-account"
      onPress={() => open(true)}
    />
  );
}

export function AccountDeletionGate({
  children,
}: {
  readonly children: ReactNode;
}) {
  const deleted = useLoadedSetting("linkyAccountDeleted");
  const [reviewing, setReviewing] = useAtom(reviewingAtom);
  if (deleted === undefined) return <Spinner />;
  if (!reviewing && !deleted) return children;
  const screen = (
    <DeletionScreen marked={!!deleted} cancel={() => setReviewing(false)} />
  );
  return reviewing ? <LaneMigrationGate>{screen}</LaneMigrationGate> : screen;
}

function DeletionScreen({
  marked,
  cancel,
}: {
  readonly marked: boolean;
  readonly cancel: () => void;
}) {
  const { t } = useTranslation();
  const registry = useContext(RegistryContext);
  const npub = useAtomValue(currentNpubAtom);
  const [input, setInput] = useState("");
  const [error, setError] = useState<I18nKey | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const submit = async () => {
    if (running.current || (!marked && input !== "DELETE")) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await deleteAccount(registry);
      if (result === null) return;
      setError(result);
    } catch {
      setError("deleteRetry");
    }
    running.current = false;
    setBusy(false);
  };
  return (
    <OnboardingStep
      busy={busy}
      onBack={marked ? undefined : cancel}
      actions={
        <>
          <Button
            variant="danger"
            loading={busy}
            disabled={busy || (!marked && input !== "DELETE")}
            testID="delete-confirm"
            onPress={() => void submit()}
          >
            {t(marked ? "deleteFinish" : "deleteAccount")}
          </Button>
          {marked && !busy && error && (
            <SignOutRow evoluConnected={false} onBackUpKeys={null} />
          )}
          {!marked && (
            <Button variant="secondary" disabled={busy} onPress={cancel}>
              {t("cancel")}
            </Button>
          )}
        </>
      }
    >
      <StepHeading
        title={t(marked ? "deleteMarked" : "deleteAccount")}
        hint={npub ? formatShortNpub(npub) : undefined}
      />
      <Text>{t(marked ? "deletePending" : "deleteConsequences")}</Text>
      <Disclosure title={t("deleteDetails")}>
        <Text color="$colorMuted">{t("deleteRetention")}</Text>
      </Disclosure>
      {!marked && (
        <TextField
          label={t("deleteType")}
          value={input}
          onChangeText={setInput}
          autoCorrect={false}
          autoComplete="off"
          testID="delete-word"
        />
      )}
      {error && (
        <Text color="$dangerText" role="status">
          {t(error)}
        </Text>
      )}
    </OnboardingStep>
  );
}
