import type { ContactId } from "@linky-fit/linksync";
import { useAtomValue } from "@linky-fit/linkstr-react";
import type { I18nKey, Translate } from "@linky-fit/linky-core/i18n/index";
import type { UseBeacon } from "@linky-fit/linky-core/react/beacon/useBeacon";
import {
  useBeaconController,
  useBeaconKeyTable,
  type BeaconKeyTableSource,
} from "@linky-fit/linky-core/react/beacon/useBeaconController";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { currentNsecAtom } from "@linky-fit/linky-core/state/session/session";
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
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { useNavigate } from "../navigation/navigate";
import { beaconStore } from "./beaconStore";
import {
  isIdentityChanging,
  subscribeIdentityChanging,
} from "./identityChange";
import { useBeacon } from "./useBeacon";

export type BeaconContext = "cash" | "contacts";

const beaconStatusText = (
  { enabled, permission, status, keyCount }: UseBeacon,
  t: Translate,
): string => {
  if (!enabled) return t("beaconStatusOff");
  if (permission !== "granted") return t("beaconStatusPermissionNeeded");
  if (!status.bluetoothOn || status.error === "bluetooth_unavailable")
    return t("beaconStatusBluetoothOff");
  if (!status.running || status.error?.startsWith("advertise_failed_"))
    return t("beaconStatusNotBroadcasting");
  return keyCount === 1
    ? t("beaconStatusBroadcastingOne")
    : t("beaconStatusBroadcastingOther").replace("{count}", String(keyCount));
};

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

const beaconOffered = new Set<BeaconContext>();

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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return {
    introOpen,
    setEnabled: (enabled: boolean) => {
      if (enabled && !beacon.introSeen) setIntroOpen(true);
      else void beacon.setEnabled(enabled);
    },
    turnOn: () => {
      setIntroOpen(false);
      beacon.markIntroSeen();
      void beacon.setEnabled(true);
    },
    close: () => setIntroOpen(false),
  };
};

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

const LIFETIME = { keepRunningOnUnmount: true } as const;

function BeaconKeyTable({ source }: { readonly source: BeaconKeyTableSource }) {
  useBeaconKeyTable(beaconStore, source, LIFETIME);
  return null;
}

export function BeaconController() {
  const currentNsec = useAtomValue(currentNsecAtom) ?? "";
  const { push } = useNavigate();
  const openChat = useCallback(
    (id: ContactId) => push({ kind: "chat", id }),
    [push],
  );
  const keyTable = useBeaconController(
    beaconStore,
    currentNsec,
    openChat,
    LIFETIME,
  );
  const identityChanging = useSyncExternalStore(
    subscribeIdentityChanging,
    isIdentityChanging,
  );
  return keyTable && !identityChanging ? (
    <BeaconKeyTable source={keyTable} />
  ) : null;
}
