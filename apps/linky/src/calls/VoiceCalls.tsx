import { SafetyButton } from "../contacts/Moderation";
import { Platform } from "react-native";
import { StatusBar } from "expo-status-bar";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import { acceptsVoiceCalls, encodeNpub, type Pubkey } from "@linky-fit/linkstr";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { CallView } from "@linky-fit/linky-core/lib/voiceCalls";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { useNostrPictureByNpub } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useEffect, useState } from "react";
import { dialerAtom, useCallContact, voiceModeAtom, type Calls } from "./calls";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chooseAudio, useCallSession } from "./system";
import { ring } from "./media";
import {
  Avatar,
  Button,
  Dialog,
  CallControl,
  Icon,
  Theme,
  Pressable,
  IconButton,
  Row,
  Stack,
  Text,
} from "@linky-fit/ui";
function PrivacyNote() {
  const { t } = useTranslation();
  const mode = useAtomValue(voiceModeAtom);
  return (
    <Text color="$colorSubtle" variant="label" textAlign="center">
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
  const available = useAtomValue(
    profileCacheAtom,
    (cache) =>
      peer && acceptsVoiceCalls(cache.metadataByNpub[encodeNpub(peer)]),
  );
  if (!peer || !name || !calls || !available) return null;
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
  reconnecting: "callReconnecting",
} as const;

function Duration({
  since,
  banner = false,
}: {
  since: number;
  banner?: boolean;
}) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    const timer = setInterval(() => setNow(nowSeconds()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, now - since);
  return (
    <Text mono color={banner ? "$onAccent" : "$accentText"}>
      {String(Math.floor(elapsed / 60)).padStart(2, "0")}:
      {String(elapsed % 60).padStart(2, "0")}
    </Text>
  );
}

export function ActiveCall() {
  const session = useCallSession();
  const contact = useCallContact();
  const name = session && contact(session.view.peer);
  return session && name ? (
    <CallDialog key={session.view.callId} {...session} name={name} />
  ) : null;
}

function CallDialog({
  calls,
  view,
  name,
}: {
  calls: Calls;
  view: CallView;
  name: string;
}) {
  const { t } = useTranslation();
  const { top } = useSafeAreaInsets();
  const incoming = view.phase === "incoming";
  const pictures = useNostrPictureByNpub();
  const avatar =
    contactPictureUrl(encodeNpub(view.peer), pictures) ?? undefined;
  const [minimized, minimize] = useState(false);
  const ringing = incoming || view.phase === "ringing";
  useEffect(() => {
    if (ringing) return ring();
  }, [ringing]);
  if (minimized)
    return (
      <Row
        paddingTop={top}
        paddingHorizontal="$lg"
        backgroundColor="$accent"
        gap="$sm"
        flexShrink={0}
      >
        <Pressable
          testID="call-return"
          aria-label={t("callReturn")}
          onPress={() => minimize(false)}
          flex={1}
          minHeight="$control"
          gap="$sm"
        >
          <Avatar name={name} uri={avatar} size="sm" />
          <Text
            variant="label"
            bold
            color="$onAccent"
            numberOfLines={1}
            flexShrink={1}
          >
            {name}
          </Text>
          {view.phase === "connected" && view.connectedAt !== null ? (
            <Duration since={view.connectedAt} banner />
          ) : (
            <Text variant="label" numberOfLines={1} color="$onAccent">
              {t(phases[view.phase])}
            </Text>
          )}
          <Icon name="ChevronUp" color="$onAccent" size="sm" />
        </Pressable>
        {view.connectedAt !== null ? (
          <Pressable
            testID="call-banner-mute"
            aria-label={t(view.muted ? "callUnmute" : "callMute")}
            onPress={calls.toggleMute}
            width="$control"
            height="$control"
            justifyContent="center"
          >
            <Icon name={view.muted ? "MicOff" : "Mic"} color="$onAccent" />
          </Pressable>
        ) : null}
      </Row>
    );
  return (
    <Theme name="dark">
      <StatusBar style="light" />
      <Dialog
        open
        fullScreen
        hideTitle
        title={t(phases[view.phase])}
        onOpenChange={(open) => {
          if (!open) {
            if (incoming) calls.dismiss();
            else minimize(true);
          }
        }}
        testID="voice-dialog"
      >
        <Row justifyContent="center" height="$control">
          <Stack position="absolute" right="$none">
            <SafetyButton
              compact
              peer={view.peer}
              onOpen={() => (incoming ? calls.dismiss() : minimize(true))}
            />
          </Stack>
          {!incoming ? (
            <Stack position="absolute" left="$none">
              <IconButton
                icon="ChevronDown"
                accessibilityLabel={t("callMinimize")}
                testID="call-minimize"
                onPress={() => minimize(true)}
              />
            </Stack>
          ) : null}
          <Row gap="$sm">
            <Icon name="Lock" color="$colorSubtle" size="sm" />
            <Text variant="label" color="$colorSubtle">
              Linky · {t("voiceCall")}
            </Text>
          </Row>
        </Row>
        <Stack flex={1} alignItems="center" justifyContent="center" gap="$xl">
          <Stack
            padding="$lg"
            backgroundColor="$accentSoft"
            borderRadius="$pill"
          >
            <Stack
              padding="$sm"
              backgroundColor="$accentSoft"
              borderRadius="$pill"
            >
              <Avatar name={name} uri={avatar} size="lg" />
            </Stack>
          </Stack>
          <Stack gap="$sm" alignItems="center">
            <Text variant="display" textAlign="center" numberOfLines={2}>
              {name}
            </Text>
            {view.phase !== "connected" ? (
              <Text color="$accentText" textAlign="center">
                {t(phases[view.phase])}
              </Text>
            ) : null}
            {view.connectedAt !== null ? (
              <Duration since={view.connectedAt} />
            ) : null}
          </Stack>
        </Stack>
        <Stack
          width="100%"
          maxWidth="$form"
          alignSelf="center"
          gap="$xxxl"
          paddingBottom="$xxl"
        >
          {incoming ? <PrivacyNote /> : null}
          <Row alignItems="flex-start">
            {view.connectedAt !== null ? (
              <CallControl
                icon={view.muted ? "MicOff" : "Mic"}
                variant={view.muted ? "primary" : "secondary"}
                label={t(view.muted ? "callUnmute" : "callMute")}
                testID="call-mute"
                onPress={calls.toggleMute}
              />
            ) : null}
            <CallControl
              icon="PhoneOff"
              variant="danger"
              label={t(incoming ? "callDecline" : "callEnd")}
              testID="call-end"
              onPress={calls.end}
            />
            {incoming ? (
              <CallControl
                icon="Phone"
                variant="primary"
                label={t("callAnswer")}
                testID="call-answer"
                onPress={() => void calls.answer()}
              />
            ) : null}
            {Platform.OS !== "web" && view.connectedAt !== null ? (
              <CallControl
                icon="Volume2"
                label={t(Platform.OS === "ios" ? "callSpeaker" : "callAudio")}
                onPress={chooseAudio}
              />
            ) : null}
          </Row>
        </Stack>
      </Dialog>
    </Theme>
  );
}
