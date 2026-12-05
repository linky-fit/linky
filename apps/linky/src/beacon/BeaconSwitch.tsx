import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import type { UseBeacon } from "@linky-fit/linky-core/react/beacon/useBeacon";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Dialog,
  Icon,
  ListRow,
  Row,
  Stack,
  Switch,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { beaconStatusText } from "./beaconStatusText";
import { useBeacon } from "./useBeacon";

/** Where the beacon is offered; the intro leads with what it does there. */
export type BeaconContext = "cash" | "contacts";

const beaconIntroPoints = (
  context: BeaconContext,
): ReadonlyArray<{ icon: IconName; key: I18nKey }> => [
  context === "contacts"
    ? { icon: "UserPlus", key: "beaconIntroAddContacts" }
    : { icon: "Users", key: "beaconIntroContacts" },
  { icon: "ShieldCheck", key: "beaconIntroNpub" },
  {
    icon: "Bell",
    key:
      Platform.OS === "ios"
        ? "beaconIntroBluetoothIos"
        : "beaconIntroBluetooth",
  },
];

function BeaconIntro({
  context,
  open,
  onClose,
  onTurnOn,
}: {
  readonly context: BeaconContext;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onTurnOn: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("beacon")}
      closeLabel={t("close")}
      fullScreen
      actions={
        <>
          <Button icon="Radio" onPress={onTurnOn}>
            {t("beaconTurnOn")}
          </Button>
          <Button variant="ghost" onPress={onClose}>
            {t("beaconNotNow")}
          </Button>
        </>
      }
    >
      <Stack flex={1} justifyContent="center" gap="$xxl">
        <Stack
          alignSelf="center"
          padding="$xl"
          borderRadius="$pill"
          backgroundColor="$accentSoft"
        >
          <Icon name="Radio" size="xl" color="$accentText" />
        </Stack>
        <Stack gap="$lg">
          {beaconIntroPoints(context).map(({ icon, key }) => (
            <Row key={key} gap="$md" alignItems="flex-start">
              <Icon name={icon} color="$accentText" />
              <Text flex={1} color="$colorSubtle">
                {t(key)}
              </Text>
            </Row>
          ))}
        </Stack>
      </Stack>
    </Dialog>
  );
}

// Each place offers to turn the beacon on once per app session, not on every visit.
const beaconOffered = new Set<BeaconContext>();

/** The intro's state: open when the screen offers the beacon, or before the first switch-on. */
const useBeaconIntro = (
  beacon: UseBeacon,
  context: BeaconContext,
  offerOnMount: boolean,
) => {
  const [introOpen, setIntroOpen] = useState(false);

  useEffect(() => {
    if (!offerOnMount || beacon.enabled || beaconOffered.has(context)) return;
    beaconOffered.add(context);
    setIntroOpen(true);
    // Only the first render decides; the switch itself reacts to later changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setEnabled = (enabled: boolean) => {
    if (enabled && !beacon.introSeen) {
      setIntroOpen(true);
      return;
    }
    void beacon.setEnabled(enabled);
  };
  const turnOn = () => {
    setIntroOpen(false);
    beacon.markIntroSeen();
    void beacon.setEnabled(true);
  };
  const close = () => setIntroOpen(false);
  return { introOpen, setEnabled, turnOn, close };
};

/** Offers the beacon once per session when the screen opens with it off; renders nothing besides the intro. */
export function BeaconOffer({ context }: { readonly context: BeaconContext }) {
  const intro = useBeaconIntro(useBeacon(), context, true);
  return (
    <BeaconIntro
      context={context}
      open={intro.introOpen}
      onClose={intro.close}
      onTurnOn={intro.turnOn}
    />
  );
}

/**
 * The beacon switch; the intro shows before the first switch-on, and with
 * `offerOnMount` also once per session when the screen opens with it off.
 * Permissions are asked only when the user turns it on.
 */
export function BeaconSwitchSection({
  offerOnMount = false,
}: {
  readonly offerOnMount?: boolean;
}) {
  const { t } = useTranslation();
  const beacon = useBeacon();
  const { introOpen, setEnabled, turnOn, close } = useBeaconIntro(
    beacon,
    "cash",
    offerOnMount,
  );
  return (
    <Stack gap="$sm">
      <Text variant="title" role="heading">
        {t("nearby")}
      </Text>
      <ListRow
        icon="Radio"
        title={t("beacon")}
        description={beaconStatusText(beacon, t)}
        tourTarget="beacon-switch"
        testID="beacon-switch"
        trailing={
          <Switch
            accessibilityLabel={t("beacon")}
            value={beacon.enabled}
            onValueChange={setEnabled}
          />
        }
      />
      <Text variant="label" fontWeight="$regular" color="$colorMuted">
        {t("beaconMutualOnly")}
      </Text>
      <BeaconIntro
        context="cash"
        open={introOpen}
        onClose={close}
        onTurnOn={turnOn}
      />
    </Stack>
  );
}
