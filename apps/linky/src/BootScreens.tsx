import { translations } from "@linky-fit/linky-core/i18n/index";
import { readStoredLang } from "@linky-fit/linky-core/utils/lang";
import {
  Button,
  CodeBlock,
  Disclosure,
  Image,
  Row,
  Screen,
  ScrollView,
  Stack,
  Text,
  UIProvider,
} from "@linky-fit/ui";
import { useState } from "react";
import { useColorScheme } from "react-native";
import type { BootStatus } from "./bootStatus";
import { readColorModePreference } from "./colorMode";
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
import { getPrimaryBrowserLanguage } from "./platform/browserLanguage.web";
import { localStorageKv } from "./platform/browserStorage.web";

export function RenderFailure({ error }: { readonly error: unknown }) {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const pref = readColorModePreference(localStorageKv);
  const text =
    translations[readStoredLang(localStorageKv, getPrimaryBrowserLanguage())];
  return (
    <UIProvider mode={pref === "auto" ? systemMode : pref}>
      <ScrollView height="100%" backgroundColor="$background">
        <Stack padding="$xxxl">
          <Text variant="heading" role="heading">
            {text.appCrashed}
          </Text>
          <CodeBlock>{formatBootError(error)}</CodeBlock>
          <Row flexWrap="wrap" gap="$sm">
            <Button onPress={() => void downloadBootDiagnostics()}>
              {text.downloadBootDiagnostics}
            </Button>
            <Button variant="secondary" onPress={clearCacheAndReload}>
              {text.reloadApp}
            </Button>
          </Row>
        </Stack>
      </ScrollView>
    </UIProvider>
  );
}

const ACCOUNT_KEY_ERRORS = new Set([
  "AppMnemonicUnreadable",
  "InvalidAppMnemonic",
]);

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
  const text = temporarySessionText(status.issue, navigator.language);
  const [chosen, setChosen] = useState(false);
  return (
    <Message
      title={text.title}
      body={text.description}
      action={{
        label: text.action,
        onPress: () => {
          if (!chosen) {
            setChosen(true);
            status.continueTemporarily();
          }
        },
      }}
    />
  );
}

function BootFailure({ error }: { readonly error: unknown }) {
  const text = bootErrorText(navigator.language);
  const snapshot = getBootDiagnosticSnapshot();
  const [leaving, setLeaving] = useState(false);
  const errorName = getErrorName(error);
  const offersTemp =
    snapshot.currentStage === "open-evolu" &&
    (errorName === null || !ACCOUNT_KEY_ERRORS.has(errorName));
  const leave = (go: () => void) => () => {
    if (!leaving) {
      setLeaving(true);
      go();
    }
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
      {offersTemp ? (
        <Text color="$colorSubtle">{text.temporaryDescription}</Text>
      ) : null}
      <Stack flexDirection="row" flexWrap="wrap" gap="$sm">
        {offersTemp ? (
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

export function BootNotice({
  status,
}: {
  readonly status: Exclude<BootStatus, { readonly _tag: "Booted" }>;
}) {
  if (status._tag === "Booting")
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
  if (status._tag === "StorageIssue")
    return <StorageIssueScreen status={status} />;
  if (status._tag === "Failed") return <BootFailure error={status.error} />;
  const text = evoluBootText(navigator.language);
  return status._tag === "MovingData" ? (
    <Message title={text.movingTitle} body={text.movingDescription} busy />
  ) : (
    <Message
      title={text.tabsTitle}
      body={text.tabsDescription}
      action={{ label: text.reload, onPress: () => window.location.reload() }}
    />
  );
}
