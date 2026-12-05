import {
  Button,
  CodeBlock,
  Disclosure,
  Image,
  Screen,
  Stack,
  Text,
} from "@linky-fit/ui";
import { useState } from "react";
import type { BootStatus } from "./bootStatus";
import { getErrorName } from "./platform/benignErrors.web";
import {
  clearCacheAndReload,
  continueInTemporarySession,
  downloadBootDiagnostics,
  formatBootError,
  getBootDiagnosticSnapshot,
} from "./platform/bootGuard";
import {
  bootErrorText,
  evoluBootText,
  temporarySessionText,
} from "./platform/bootText.web";

// Boot speaks the browser's language: the app's own preference is not read yet.
const language = () => navigator.language;

const ACCOUNT_KEY_ERRORS = new Set([
  "AppMnemonicUnreadable",
  "InvalidAppMnemonic",
]);

/** A boot that waits on the user or on its data, or failed; the Vite app's boot screens. */
export function BootNotice({
  status,
}: {
  readonly status: Exclude<BootStatus, { readonly _tag: "Booted" }>;
}) {
  switch (status._tag) {
    case "Booting":
      return <BootLoading />;
    case "StorageIssue":
      return <StorageIssueScreen status={status} />;
    case "MovingData": {
      const text = evoluBootText(language());
      return (
        <Message title={text.movingTitle} body={text.movingDescription} busy />
      );
    }
    case "OtherTab": {
      const text = evoluBootText(language());
      return (
        <Message
          title={text.tabsTitle}
          body={text.tabsDescription}
          action={{
            label: text.reload,
            onPress: () => window.location.reload(),
          }}
        />
      );
    }
    case "Failed":
      return <BootFailure error={status.error} />;
  }
}

/** The page's own loading screen from index.html, kept until the app mounts. */
function BootLoading() {
  return (
    <Screen
      flex={1}
      justifyContent="center"
      alignItems="center"
      gap="$lg"
      role="status"
      testID="boot-loading"
    >
      <Image src="/icon-animated.svg" alt="Linky" width={220} height={220} />
      <Text variant="caption" opacity={0.85}>
        Loading…
      </Text>
    </Screen>
  );
}

function Message({
  title,
  body,
  action,
  busy = false,
}: {
  readonly title: string;
  readonly body: string;
  readonly action?: { readonly label: string; readonly onPress: () => void };
  readonly busy?: boolean;
}) {
  return (
    <Screen
      flex={1}
      justifyContent="center"
      alignItems="center"
      gap="$md"
      {...(busy ? { role: "status" } : {})}
    >
      <Text variant="title" role="heading" textAlign="center">
        {title}
      </Text>
      <Text color="$colorSubtle" textAlign="center" maxWidth={480}>
        {body}
      </Text>
      {action ? <Button onPress={action.onPress}>{action.label}</Button> : null}
    </Screen>
  );
}

function StorageIssueScreen({
  status,
}: {
  readonly status: Extract<BootStatus, { readonly _tag: "StorageIssue" }>;
}) {
  const text = temporarySessionText(status.issue, language());
  const [chosen, setChosen] = useState(false);
  return (
    <Message
      title={text.title}
      body={text.description}
      action={{
        label: text.action,
        onPress: () => {
          if (chosen) return;
          setChosen(true);
          status.continueTemporarily();
        },
      }}
    />
  );
}

function BootFailure({ error }: { readonly error: unknown }) {
  const text = bootErrorText(language());
  const snapshot = getBootDiagnosticSnapshot();
  const [leaving, setLeaving] = useState(false);
  const errorName = getErrorName(error);
  const offersTemporarySession =
    snapshot.currentStage === "open-evolu" &&
    (errorName === null || !ACCOUNT_KEY_ERRORS.has(errorName));
  const leave = (go: () => void) => () => {
    if (leaving) return;
    setLeaving(true);
    go();
  };
  return (
    <Screen flex={1} gap="$md">
      <Text variant="heading" role="heading">
        {text.title}
      </Text>
      <Text variant="label">{`${text.stage}: ${snapshot.currentStage}`}</Text>
      <CodeBlock>{formatBootError(error)}</CodeBlock>
      <Disclosure title={text.details}>
        <CodeBlock>{JSON.stringify(snapshot, null, 2)}</CodeBlock>
      </Disclosure>
      {offersTemporarySession ? (
        <Text color="$colorSubtle">{text.temporaryDescription}</Text>
      ) : null}
      <Stack flexDirection="row" flexWrap="wrap" gap="$sm">
        {offersTemporarySession ? (
          <Button onPress={leave(continueInTemporarySession)}>
            {text.temporary}
          </Button>
        ) : null}
        <Button onPress={() => void downloadBootDiagnostics()}>
          {text.download}
        </Button>
        <Button variant="secondary" onPress={leave(clearCacheAndReload)}>
          {text.reload}
        </Button>
      </Stack>
    </Screen>
  );
}
