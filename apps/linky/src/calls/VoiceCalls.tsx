import { Platform } from "react-native";
import type { Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { CallView } from "@linky-fit/linky-core/lib/voiceCalls";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useEffect, useState } from "react";
import { dialerAtom, useCallContact, voiceModeAtom, type Calls } from "./calls";
import { chooseAudio } from "./system";
import { ring } from "./media";
import {
  Avatar,
  Button,
  Dialog,
  IconButton,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
function PrivacyNote() {
  const { t } = useTranslation();
  const mode = useAtomValue(voiceModeAtom);
  return (
    <Text color="$colorSubtle" variant="label">
      {t(mode === "private" ? "callPrivateHint" : "callPrivacy")}
    </Text>
  );
}

export function VoiceCallButton({ peer }: { peer: Pubkey | null }) {
  const { t } = useTranslation();
  const calls = useAtomValue(dialerAtom);
  const contact = useCallContact();
  const [open, setOpen] = useState(false);
  const name = peer && contact(peer);
  if (!peer || !name || !calls) return null;
  return (
    <>
      <IconButton
        icon="Phone"
        size="sm"
        accessibilityLabel={t("voiceCall")}
        testID="voice-call"
        onPress={() => setOpen(true)}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={name}
        description={
          Platform.OS === "web" ? t("callForeground") : t("voiceCall")
        }
        actions={
          <Row gap="$sm">
            <Button flex={1} variant="secondary" onPress={() => setOpen(false)}>
              {t("cancel")}
            </Button>
            <Button
              flex={1}
              icon="Phone"
              testID="call-start"
              onPress={() => {
                setOpen(false);
                void calls.dial(peer);
              }}
            >
              {t("callStart")}
            </Button>
          </Row>
        }
      >
        <PrivacyNote />
      </Dialog>
    </>
  );
}

const phases = {
  incoming: "callIncoming",
  microphone: "callMicrophone",
  calling: "callCalling",
  ringing: "callRinging",
  connecting: "callConnecting",
  connected: "callConnected",
} as const;

export function CallDialog({
  calls,
  view,
  name,
}: {
  calls: Calls;
  view: CallView;
  name: string;
}) {
  const { t } = useTranslation();
  const incoming = view.phase === "incoming";
  useEffect(() => {
    if (incoming) return ring();
  }, [incoming]);
  return (
    <Dialog
      open
      title={t(phases[view.phase])}
      onOpenChange={(open) => {
        if (!open) calls.dismiss();
      }}
      testID="voice-dialog"
      actions={
        <Row gap="$sm">
          {incoming ? (
            <Button
              flex={1}
              icon="Phone"
              testID="call-answer"
              onPress={() => void calls.answer()}
            >
              {t("callAnswer")}
            </Button>
          ) : null}
          {view.phase === "connected" ? (
            <Button
              flex={1}
              variant="secondary"
              icon={view.muted ? "MicOff" : "Mic"}
              testID="call-mute"
              onPress={calls.toggleMute}
            >
              {t(view.muted ? "callUnmute" : "callMute")}
            </Button>
          ) : null}
          <Button
            flex={1}
            variant="danger"
            icon="PhoneOff"
            testID="call-end"
            onPress={calls.end}
          >
            {t(incoming ? "callDecline" : "callEnd")}
          </Button>
        </Row>
      }
    >
      <Stack alignItems="center" gap="$md" paddingVertical="$xl">
        <Avatar name={name} size="lg" />
        <Text variant="heading" numberOfLines={2}>
          {name}
        </Text>
        {incoming ? <PrivacyNote /> : null}
        {Platform.OS === "android" && view.phase === "connected" ? (
          <Button variant="secondary" onPress={chooseAudio}>
            {t("callAudio")}
          </Button>
        ) : null}
      </Stack>
    </Dialog>
  );
}
