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
import { openSettings } from "../platform/openSettings";
import { useBeacon } from "./useBeacon";

/** Where the beacon is offered; the intro leads with what it does there. */
type BeaconContext = "cash" | "contacts";

const beaconIntroPoints = (
  context: BeaconContext,
): ReadonlyArray<{ icon: IconName; key: I18nKey }> => [
  ...(context === "contacts"
    ? [{ icon: "UserPlus", key: "beaconIntroAddContacts" } as const]
    : []),
  { icon: "Users", key: "beaconIntroContacts" },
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

const useBeaconIntro = (beacon: UseBeacon, initiallyOpen = false) => {
  const [introOpen, setIntroOpen] = useState(initiallyOpen);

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

let offeredOnAddContact = false;

export function BeaconOffer() {
  const beacon = useBeacon();
  const { introOpen, close, turnOn } = useBeaconIntro(
    beacon,
    !beacon.enabled && !offeredOnAddContact,
  );

  useEffect(() => {
    if (introOpen) offeredOnAddContact = true;
  }, [introOpen]);

  return (
    <BeaconIntro
      context="contacts"
      open={introOpen}
      onClose={close}
      onTurnOn={turnOn}
    />
  );
}

export function BeaconSwitchSection() {
  const { t } = useTranslation();
  const beacon = useBeacon();
  const { introOpen, setEnabled, turnOn, close } = useBeaconIntro(beacon);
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
      {Platform.OS === "ios" &&
        beacon.enabled &&
        beacon.permission === "denied" && (
          <Button variant="secondary" onPress={openSettings}>
            {t("settings")}
          </Button>
        )}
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
