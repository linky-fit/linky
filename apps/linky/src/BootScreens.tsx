import { translations } from "@linky-fit/linky-core/i18n/index";
import { readStoredLang } from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import { useState } from "react";
import { useColorScheme } from "react-native";
import type { BootStatus } from "./bootStatus";
import { readColorModePreference } from "./colorMode";
import { getErrorName } from "./platform/browserBoot.web";
import * as BootG from "./platform/bootGuard";
import * as BootH from "./platform/bootHelpers.web";
import {
  getPrimaryBrowserLanguage,
  localStorageKv,
} from "./platform/browserStorage.web";
export function RenderFailure({ error }: { readonly error: unknown }) {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const pref = readColorModePreference(localStorageKv);
  const text =
    translations[readStoredLang(localStorageKv, getPrimaryBrowserLanguage())];
  return (
    <UI.UIProvider mode={pref === "auto" ? systemMode : pref}>
      <UI.ScrollView height="100%" backgroundColor="$background">
        <UI.Stack padding="$xxxl">
          <UI.Text variant="heading" role="heading">
            {text.appCrashed}
          </UI.Text>
          <UI.CodeBlock>{BootG.formatBootError(error)}</UI.CodeBlock>
          <UI.Row flexWrap="wrap" gap="$sm">
            <UI.Button onPress={() => void BootG.downloadBootDiagnostics()}>
              {text.downloadBootDiagnostics}
            </UI.Button>
            <UI.Button variant="secondary" onPress={BootG.clearCacheAndReload}>
              {text.reloadApp}
            </UI.Button>
          </UI.Row>
        </UI.Stack>
      </UI.ScrollView>
    </UI.UIProvider>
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
    <UI.Screen
      flex={1}
      justifyContent="center"
      alignItems="center"
      gap="$md"
      {...(busy ? { role: "status" } : {})}
    >
      <UI.Text variant="title" role="heading" textAlign="center">
        {title}
      </UI.Text>
      <UI.Text color="$colorSubtle" textAlign="center" maxWidth={480}>
        {body}
      </UI.Text>
      {action ? (
        <UI.Button onPress={action.onPress}>{action.label}</UI.Button>
      ) : null}
    </UI.Screen>
  );
}
function StorageIssueScreen({
  status,
}: {
  readonly status: Extract<BootStatus, { readonly _tag: "StorageIssue" }>;
}) {
  const text = BootH.temporarySessionText(status.issue, navigator.language);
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
  const text = BootH.bootErrorText(navigator.language);
  const snapshot = BootG.getBootDiagnosticSnapshot();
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
    <UI.Screen flex={1} gap="$md">
      <UI.Text variant="heading" role="heading">
        {text.title}
      </UI.Text>
      <UI.Text variant="label">{`${text.stage}: ${snapshot.currentStage}`}</UI.Text>
      <UI.CodeBlock>{BootG.formatBootError(error)}</UI.CodeBlock>
      <UI.Disclosure title={text.details}>
        <UI.CodeBlock>{JSON.stringify(snapshot, null, 2)}</UI.CodeBlock>
      </UI.Disclosure>
      {offersTemp ? (
        <UI.Text color="$colorSubtle">{text.temporaryDescription}</UI.Text>
      ) : null}
      <UI.Stack flexDirection="row" flexWrap="wrap" gap="$sm">
        {offersTemp ? (
          <UI.Button onPress={leave(BootG.continueInTemporarySession)}>
            {text.temporary}
          </UI.Button>
        ) : null}
        <UI.Button onPress={() => void BootG.downloadBootDiagnostics()}>
          {text.download}
        </UI.Button>
        <UI.Button
          variant="secondary"
          onPress={leave(BootG.clearCacheAndReload)}
        >
          {text.reload}
        </UI.Button>
      </UI.Stack>
    </UI.Screen>
  );
}
export function BootNotice({
  status,
}: {
  readonly status: Exclude<BootStatus, { readonly _tag: "Booted" }>;
}) {
  if (status._tag === "Booting")
    return (
      <UI.Screen
        flex={1}
        justifyContent="center"
        alignItems="center"
        gap="$lg"
        role="status"
        testID="boot-loading"
      >
        <UI.Image
          src="/icon-animated.svg"
          alt="Linky"
          width={220}
          height={220}
        />
        <UI.Text variant="caption" opacity={0.85}>
          Loading…
        </UI.Text>
      </UI.Screen>
    );
  if (status._tag === "StorageIssue")
    return <StorageIssueScreen status={status} />;
  if (status._tag === "Failed") return <BootFailure error={status.error} />;
  const text = BootH.evoluBootText(navigator.language);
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
