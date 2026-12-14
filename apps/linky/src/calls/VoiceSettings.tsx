import { useSyncedValue } from "../settings/useSyncedValue";
import { useSettingsRepository } from "@linky-fit/linky-core/react/useLinksync";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useCallPreferences } from "./preferences";
import { useAtom } from "@linky-fit/linkstr-react";
import { voiceModeAtom } from "./calls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Dialog,
  ListRow,
  Section,
  Switch,
  Text,
  TextField,
} from "@linky-fit/ui";
import { useState, useEffect } from "react";
import { AppState, Linking } from "react-native";
import { androidCalls } from "./system";
import { voiceAvailable, sessionTurn, setSessionTurn } from "./media";

const modes = {
  automatic: "callAutomatic",
  direct: "callDirect",
  private: "callPrivate",
} as const;

export function VoiceSettings() {
  const { t } = useTranslation();
  const repo = useSettingsRepository();
  const stored = useCallPreferences();
  const [prefs, set] = useSyncedValue(stored, (next) => {
    reportAppLog({
      tag: "voice.call",
      summary: "Voice call · settings changed",
      payload: next,
    });
    return runWrite(repo.set("voiceCalls", next));
  });
  return (
    <Section grouped>
      <ListRow
        icon="Phone"
        title={t("voiceCalls")}
        trailing={
          <Switch
            accessibilityLabel={t("voiceCalls")}
            value={!!prefs?.enabled}
            disabled={!prefs}
            onValueChange={(enabled) => {
              if (prefs) set({ ...prefs, enabled });
            }}
          />
        }
      />
      {prefs?.enabled ? (
        <>
          <ListRow
            title={t("callAccept")}
            trailing={
              <Switch
                accessibilityLabel={t("callAccept")}
                value={prefs.accept}
                onValueChange={(accept) => set({ ...prefs, accept })}
              />
            }
          />
          {prefs.accept && androidCalls ? (
            <AndroidCalls controls={androidCalls} />
          ) : null}
          <CallRouting />
        </>
      ) : null}
    </Section>
  );
}

function AndroidCalls({
  controls,
}: {
  controls: NonNullable<typeof androidCalls>;
}) {
  const { t } = useTranslation();
  const [fullScreen, setFullScreen] = useState(true);
  useEffect(() => {
    const refresh = () =>
      void controls.canShowFullScreen().then(setFullScreen, () => undefined);
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => listener.remove();
  }, [controls]);
  const open = (system: boolean) => {
    reportAppLog({
      tag: "voice.call",
      summary: "Voice call · open Android settings",
      payload: { system },
    });
    void controls
      .settings(system)
      .catch(() => Linking.openSettings())
      .catch(() => undefined);
  };
  return (
    <>
      <ListRow title={t("callSystem")} onPress={() => open(true)} />
      {!fullScreen ? (
        <ListRow
          title={t("callFullScreen")}
          value={t("enable")}
          onPress={() => open(false)}
        />
      ) : null}
    </>
  );
}

function CallRouting() {
  const { t } = useTranslation();
  const [savedMode, saveMode] = useAtom(voiceModeAtom);
  const [mode, setMode] = useState(savedMode);
  const [open, setOpen] = useState(false);
  const [urls, setUrls] = useState("");
  const [username, setUsername] = useState("");
  const [credential, setCredential] = useState("");
  if (!voiceAvailable()) return null;
  const valid =
    mode === "direct" ||
    !urls ||
    (/^turns?:(?:[a-zA-Z0-9.-]+|\[[0-9a-fA-F:]+\])(?::[0-9]{1,5})?(\?transport=(udp|tcp))?$/.test(
      urls,
    ) &&
      username &&
      credential);
  return (
    <>
      <ListRow
        icon="Phone"
        title={t("callRouting")}
        value={t(modes[savedMode])}
        onPress={() => {
          const custom = sessionTurn();
          setMode(savedMode);
          setUrls(custom?.urls ?? "");
          setUsername(custom?.username ?? "");
          setCredential(custom?.credential ?? "");
          setOpen(true);
        }}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("callRouting")}
        closeLabel={t("close")}
        actions={
          <Button
            disabled={!valid}
            onPress={() => {
              saveMode(mode);
              setSessionTurn(
                mode !== "direct" && urls
                  ? { urls, username, credential }
                  : null,
              );
              setOpen(false);
            }}
          >
            {t("done")}
          </Button>
        }
      >
        <Section grouped>
          {(["automatic", "direct", "private"] as const).map((value) => (
            <ListRow
              key={value}
              title={t(modes[value])}
              selected={mode === value}
              chevron={false}
              onPress={() => setMode(value)}
            />
          ))}
        </Section>
        <Text variant="label">
          {t(mode === "private" ? "callPrivateHint" : "callPrivacy")}
        </Text>
        {mode !== "direct" ? (
          <>
            <TextField
              label={t("callCustom")}
              hint={t("callCustomHint")}
              placeholder="turn:turn.linky.fit:3478"
              value={urls}
              onChangeText={setUrls}
              autoCapitalize="none"
            />
            {urls ? (
              <>
                <TextField
                  label={t("callUsername")}
                  value={username}
                  onChangeText={setUsername}
                  autoCapitalize="none"
                />
                <TextField
                  secureTextEntry
                  label={t("callPassword")}
                  value={credential}
                  onChangeText={setCredential}
                />
              </>
            ) : null}
          </>
        ) : null}
      </Dialog>
    </>
  );
}
