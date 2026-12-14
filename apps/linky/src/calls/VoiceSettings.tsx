import { useAtom } from "@linky-fit/linkstr-react";
import { voiceModeAtom } from "./calls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Dialog,
  ListRow,
  Section,
  Text,
  TextField,
} from "@linky-fit/ui";
import { useState } from "react";
import { voiceAvailable, sessionTurn, setSessionTurn } from "./media";

const modes = {
  automatic: "callAutomatic",
  direct: "callDirect",
  private: "callPrivate",
} as const;

export function VoiceSettings() {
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
        title={t("voiceCall")}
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
        title={t("voiceCall")}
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
