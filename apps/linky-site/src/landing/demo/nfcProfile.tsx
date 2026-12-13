import {
  Avatar,
  Button,
  Icon,
  QRCode,
  Stack,
  Text,
  Toast,
  ToastStack,
} from "@linky-fit/ui";
import { shadow } from "@linky-fit/ui/tokens";
import { DemoBody, DemoTabBar, DemoTopBar } from "./chrome";
import { fill } from "./fill";
import { Arrive, Tap } from "./flow";
import { nfcProfileCues } from "./nfcProfileCues";
import { noop } from "./noop";
import { avatarUri } from "./people";
import { useFlow } from "./playback";

const npub = "npub1dave8wpt9v4frpf3tkn0srd97pksgsxc5hs52lafxwru9kgeephvs7rq9x";

/** The phone held to a tag, as `NfcWriteDialog` draws it. */
function NfcWriteIllustration() {
  return (
    <Stack
      aria-hidden
      width="$qr"
      height="$qr"
      alignSelf="center"
      alignItems="center"
      justifyContent="center"
      borderRadius="$pill"
      backgroundColor="$infoSoft"
    >
      <Stack
        width="$controlLg"
        height="$hero"
        padding="$sm"
        borderRadius="$card"
        backgroundColor="$background"
      >
        <Stack flex={1} borderRadius="$sm" backgroundColor="$infoSoft" />
      </Stack>
      <Stack position="absolute">
        <Icon name="Radio" size="xl" color="$info" />
      </Stack>
    </Stack>
  );
}

/** Android's wait for a tag inside the phone, styled as the app's centered `Dialog`; `closing` fades it once the tag holds the link. */
function NfcWriteDialog({ closing }: { closing: boolean }) {
  return (
    <Stack
      {...fill}
      zIndex="$overlay"
      className={closing ? "flow-overlay-out" : "flow-fade-in"}
    >
      <Stack
        {...fill}
        justifyContent="center"
        alignItems="center"
        padding="$xxl"
        backgroundColor="$scrim"
      >
        <Stack
          className="flow-modal-in"
          gap="$md"
          width="$sheetWidth"
          maxWidth="100%"
          padding="$xl"
          borderRadius="$card"
          backgroundColor="$surface"
          boxShadow={shadow.floating}
        >
          <Text variant="title">Ready to Scan</Text>
          <Text variant="label" fontWeight="$regular" color="$colorSubtle">
            Approach an NFC Tag
          </Text>
          <Stack paddingVertical="$xxl">
            <NfcWriteIllustration />
          </Stack>
          <Stack alignItems="center" gap="$sm" paddingBottom="$lg">
            <Text eyebrow color="$infoText" textAlign="center">
              Writing profile
            </Text>
            <Text color="$colorMuted" textAlign="center">
              Your linky.fit profile link will be written to the tag.
            </Text>
          </Stack>
          <Button variant="secondary" onPress={noop}>
            Cancel
          </Button>
        </Stack>
      </Stack>
    </Stack>
  );
}

/** Dave writes his profile link to an NFC tag from the Profile tab, as Android shows it. */
export function NfcProfileScreen() {
  const at = useFlow(nfcProfileCues);
  return (
    <Stack flex={1} position="relative" backgroundColor="$background">
      <DemoTopBar title="Profile" leading="Pencil" trailing="ScanLine" />
      <DemoBody alignItems="center" gap="$sm" paddingTop="$lg">
        <Avatar name="Dave" uri={avatarUri("Dave")} size="lg" />
        <Text variant="display" textAlign="center">
          Dave
        </Text>
        <QRCode value={npub} accessibilityLabel="Copy" tooltip="Copy" />
        <Button variant="ghost" size="sm" icon="Zap" onPress={noop}>
          dave@linky.fit
        </Button>
        <Button icon="Share2" borderRadius="$pill" onPress={noop}>
          Share profile
        </Button>
        <Tap on={at("tapWrite")}>
          <Button variant="secondary" size="sm" icon="Radio" onPress={noop}>
            Write to tag
          </Button>
        </Tap>
        <Text color="$colorMuted" textAlign="center">
          Climbing on Thursdays 🧗
        </Text>
      </DemoBody>
      <DemoTabBar active="profile" />
      {at("ready") ? <NfcWriteDialog closing={at("written")} /> : null}
      {at("written") ? (
        <ToastStack>
          <Arrive>
            <Toast title="Profile link written to NFC." />
          </Arrive>
        </ToastStack>
      ) : null}
    </Stack>
  );
}
