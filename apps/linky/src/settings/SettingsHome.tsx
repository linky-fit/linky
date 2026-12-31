import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { newMintPaymentCountAtom } from "@linky-fit/linky-core/state/wallet/untrustedReceipts";
import { Platform } from "react-native";
import { shareSuggestionsAtom } from "../sharing/preferences";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { useTiltSetting } from "@linky-fit/linky-core/react/settings/useTiltSetting";
import {
  requestDeviceMotionPermission,
  supportsDeviceMotion,
} from "../platform/motionSensors";
import { useAtom, useAtomValue } from "@linky-fit/linkstr-react";
import { LANGUAGE_LABEL_KEYS } from "@linky-fit/linky-core/i18n/languageLabels";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { usePassOnListings } from "@linky-fit/linky-core/react/collaboration/usePassOnListings";
import { useSeenReceiptsSetting } from "@linky-fit/linky-core/react/settings/useDeviceSettings";
import { runWrite } from "@linky-fit/linky-core/lib/storeWrite";
import {
  useLoadedSetting,
  useSettingsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useDefaultMintDisplay } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { allowTestMintsByDefault } from "@linky-fit/linky-core/lib/testMintGate";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import {
  currentNsecAtom,
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import {
  lightningInvoiceAutoPayLimitAtom,
  payWithCashuEnabledAtom,
  receiveMethodAtom,
} from "@linky-fit/linky-core/state/wallet/prefs";
import { getDisplayUnitLabel } from "@linky-fit/linky-core/utils/displayAmounts";
import { RECEIVE_METHOD_LABEL_KEYS } from "@linky-fit/linky-core/utils/receiveMethod";
import {
  Icon,
  Pill,
  ListRow,
  Section,
  Stack,
  Text,
  type IconName,
} from "@linky-fit/ui";
import { Link } from "expo-router";
import type { ReactNode } from "react";
import { COLOR_MODE_PREFERENCES, colorModePreferenceAtom } from "../colorMode";
import { useCurrentRoute, useNavigate } from "../navigation/navigate";
import { versionLabel } from "../platform/buildInfo";
import type { Destination, DestinationKind } from "../navigation/routes";
import {
  isNotificationsSwitchHidden,
  useNotificationsSwitch,
} from "../push/useNotificationsSwitch";
import { useOpenFeedbackContact } from "./useOpenFeedbackContact";
import { useSyncedValue } from "./useSyncedValue";
import { useEvoluStatusSummary } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { EvoluStatus, NostrRelaysStatus } from "./NetworkStatus";
import { ToggleRow } from "./ToggleRow";
import { DeleteAccountRow } from "../AccountDeletionGate";
import { SignOutRow } from "./SignOutRow";

/** The destinations each settings row stands for, so the row stays highlighted while one is open beside the list. */
const OPENS = {
  nostrRelays: ["nostrRelays", "nostrRelay", "nostrRelayNew"],
  evoluServers: [
    "evoluServers",
    "evoluServer",
    "evoluServerNew",
    "evoluCurrentData",
    "evoluHistoryData",
    "chatStorage",
  ],
  mints: ["mints", "mint", "mintNew"],
  advanced: [
    "advanced",
    "advancedInspector",
    "advancedInspectorTimeline",
    "advancedPushDebug",
    "advancedOtaUpdates",
    "cashuTokens",
    "cashuToken",
    "cashuTokenNew",
    "cashuTokenEmit",
    "cashuProofs",
  ],
} as const satisfies Partial<
  Record<DestinationKind, ReadonlyArray<DestinationKind>>
>;

/** The settings list: preferences, payments, network, security and the way to the advanced tools. */
export function SettingsHome({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) {
  return inPane ? (
    <PaneSettingsHome />
  ) : (
    <SettingsHomeBody routeKind={undefined} />
  );
}

function PaneSettingsHome() {
  return <SettingsHomeBody routeKind={useCurrentRoute()?.kind} />;
}

function SettingsHomeBody({
  routeKind,
}: {
  readonly routeKind: DestinationKind | undefined;
}) {
  const { lang, t } = useTranslation();
  const { push } = useNavigate();
  const { config } = useAtomValue(platformAtom);
  const version = versionLabel(config.appVersion);
  const nsec = useAtomValue(currentNsecAtom);
  const [suggestions, setSuggestions] = useAtom(shareSuggestionsAtom);
  const notifications = useNotificationsSwitch();
  const seed = sessionSecrets(useAtomValue(sessionAtom))?.slip39Seed ?? null;
  const colorMode = useAtomValue(colorModePreferenceAtom);
  const receiveMethod = useAtomValue(receiveMethodAtom);
  const autoPayLimit = useAtomValue(lightningInvoiceAutoPayLimitAtom);
  const [payWithCashu, setPayWithCashu] = useAtom(payWithCashuEnabledAtom);
  const { displayCurrency, formatDisplayedAmountParts } = useDisplayAmounts();
  const defaultMint = useDefaultMintDisplay();
  const paymentCount = useAtomValue(newMintPaymentCountAtom);
  const { sendReadReceiptsEnabled, toggleSendReadReceipts } =
    useSeenReceiptsSetting();
  const { showProfileQrOnTiltEnabled, toggleShowProfileQrOnTilt } =
    useTiltSetting(requestDeviceMotionPermission);
  const settings = useSettingsRepository();
  const storedContacts = useLoadedSetting("publishPrivateContacts");
  const [publishContacts, changePublishContacts] = useSyncedValue(
    storedContacts === undefined ? undefined : (storedContacts ?? true),
    (enabled) => {
      reportAppLog({
        tag: "settings.publishPrivateContacts",
        summary: "Changed encrypted contact publishing on Nostr",
        payload: { enabled },
      });
      return runWrite(settings.set("publishPrivateContacts", enabled));
    },
  );
  const { setPassOnListings } = usePassOnListings();
  const storedPassOn = useLoadedSetting("passOnListings");
  const [passOnListings, changePassOnListings] = useSyncedValue(
    storedPassOn === undefined ? undefined : (storedPassOn ?? true),
    setPassOnListings,
  );
  const { setAllowTestMints } = useAllowTestMints();
  const storedTestMints = useLoadedSetting("allowTestMints");
  const [allowTestMints, changeAllowTestMints] = useSyncedValue(
    storedTestMints === undefined
      ? undefined
      : (storedTestMints ??
          allowTestMintsByDefault(config.isDev, config.mainMintUrl)),
    setAllowTestMints,
  );
  const openFeedback = useOpenFeedbackContact();
  const evoluConnected =
    useEvoluStatusSummary().evoluOverallStatus === "connected";

  const linkRow = (
    destination: Destination,
    icon: IconName,
    title: string,
    options: {
      readonly value?: string | undefined;
      readonly trailing?: ReactNode;
      readonly opens?: ReadonlyArray<DestinationKind>;
      readonly disabled?: boolean;
      readonly testID?: string;
      readonly tourTarget?: string;
    } = {},
  ) => (
    <ListRow
      icon={icon}
      title={title}
      wrapTitle
      value={options.value}
      trailing={options.trailing}
      disabled={options.disabled}
      active={
        routeKind !== undefined &&
        (options.opens ?? [destination.kind]).includes(routeKind)
      }
      testID={options.testID ?? `open-${destination.kind}`}
      tourTarget={options.tourTarget}
      onPress={() => push(destination)}
    />
  );
  const autoPayParts = formatDisplayedAmountParts(autoPayLimit);
  const unitLabel =
    displayCurrency === "hidden"
      ? t("unitHidden")
      : getDisplayUnitLabel(displayCurrency, lang);

  return (
    <Stack gap="$xl">
      <Section grouped title={t("settingsGeneral")}>
        {linkRow({ kind: "settingsLanguage" }, "Languages", t("language"), {
          value: t(LANGUAGE_LABEL_KEYS[lang]),
        })}
        {linkRow({ kind: "settingsAppearance" }, "Palette", t("appearance"), {
          value: t(COLOR_MODE_PREFERENCES[colorMode].label),
        })}
        {linkRow({ kind: "settingsUnits" }, "Bitcoin", t("unit"), {
          value: unitLabel,
        })}
        {isNotificationsSwitchHidden() ? null : notifications === null ? (
          <ListRow
            icon="Bell"
            title={t("notifications")}
            value={t("notAvailableYet")}
            testID="settings-notifications"
            disabled
          />
        ) : (
          <ToggleRow
            icon="Bell"
            title={t(
              Platform.OS === "ios"
                ? "messageAndPaymentAlerts"
                : "notifications",
            )}
            value={notifications.enabled}
            onValueChange={(checked) => void notifications.setEnabled(checked)}
            disabled={!nsec || notifications.isBusy}
            testID="settings-notifications"
          />
        )}
        {Platform.OS !== "web" && (
          <ToggleRow
            icon="Share2"
            title={t("shareSuggestions")}
            value={suggestions}
            onValueChange={(enabled) => {
              setSuggestions(enabled);
              reportAppLog({
                tag: "sharing.suggestions",
                summary: "Changed contact suggestions when sharing",
                payload: { enabled },
              });
            }}
            testID="settings-share-suggestions"
          />
        )}
        <ToggleRow
          icon="CheckCheck"
          title={t("sendReadReceipts")}
          value={sendReadReceiptsEnabled}
          onValueChange={toggleSendReadReceipts}
          testID="settings-read-receipts"
        />
        <ToggleRow
          icon="Share2"
          title={t("passOnListings")}
          value={passOnListings}
          onValueChange={changePassOnListings}
          testID="settings-pass-on-listings"
        />
        <ToggleRow
          icon="Lock"
          title={t("publishPrivateContacts")}
          value={publishContacts}
          onValueChange={changePublishContacts}
          testID="settings-private-contacts"
        />
        {linkRow({ kind: "settingsBlocked" }, "ShieldCheck", t("safetyTitle"), {
          testID: "settings-blocked",
        })}
        {supportsDeviceMotion() ? (
          <ToggleRow
            icon="Smartphone"
            title={t("showProfileQrOnTilt")}
            value={showProfileQrOnTiltEnabled}
            onValueChange={() => void toggleShowProfileQrOnTilt()}
            testID="settings-tilt"
          />
        ) : null}
      </Section>

      <Section grouped title={t("settingsAbout")}>
        {linkRow({ kind: "settingsTutorial" }, "Compass", t("tutorial"))}
        <ListRow
          icon="MessageCircle"
          title={t("feedback")}
          testID="settings-feedback"
          onPress={openFeedback}
        />
        {linkRow({ kind: "settingsLegal" }, "FileText", t("settingsLegal"))}
        {isFeatureEnabled("supportLinky") && (
          <ListRow
            leading={
              <Icon name="HeartHandshake" size="sm" color="$accentText" />
            }
            title={
              <Text bold color="$accentText">
                {t("supportLinky")}
              </Text>
            }
            testID="open-support-linky"
            tourTarget="open-support-linky"
            active={routeKind === "settingsSupport"}
            onPress={() => push({ kind: "settingsSupport" })}
          />
        )}
        {linkRow({ kind: "settingsWhatsNew" }, "Newspaper", t("whatsNew"), {
          value: isFeatureEnabled("otaUpdateSettings")
            ? config.appVersion
            : version,
        })}
      </Section>

      <Section grouped title={t("settingsPayments")}>
        {linkRow(
          { kind: "settingsReceiveMethod" },
          "QrCode",
          t("receiveMethod"),
          { value: t(RECEIVE_METHOD_LABEL_KEYS[receiveMethod]) },
        )}
        <ToggleRow
          icon="Bean"
          title={t("preferCashu")}
          value={payWithCashu}
          onValueChange={setPayWithCashu}
          testID="settings-prefer-cashu"
        />
        {linkRow(
          { kind: "advancedAutoPayLimit" },
          "Zap",
          t("lightningInvoiceAutoPayLimit"),
          {
            value: `${autoPayParts.approxPrefix}${autoPayParts.amountText} ${autoPayParts.unitLabel}`,
          },
        )}
      </Section>

      <Section grouped title={t("settingsNetwork")}>
        {linkRow({ kind: "nostrRelays" }, "RadioTower", "Nostr", {
          trailing: <NostrRelaysStatus />,
          opens: OPENS.nostrRelays,
        })}
        {linkRow({ kind: "evoluServers" }, "Cloud", "Evolu", {
          trailing: <EvoluStatus />,
          opens: OPENS.evoluServers,
        })}
        {linkRow({ kind: "mints" }, "Landmark", t("mints"), {
          value: defaultMint || undefined,
          trailing: paymentCount ? (
            <Pill
              size="sm"
              tone="danger"
              label={String(paymentCount)}
              accessibilityLabel={t("mintWaiting") + " (" + paymentCount + ")"}
            />
          ) : undefined,
          opens: OPENS.mints,
        })}
        <ToggleRow
          icon="FlaskConical"
          title={t("allowTestMints")}
          value={allowTestMints}
          onValueChange={changeAllowTestMints}
          testID="settings-allow-test-mints"
        />
      </Section>

      <Section grouped title={t("settingsSecurity")}>
        {linkRow(
          { kind: "settingsMasterKeys" },
          "ShieldCheck",
          t("masterKeys"),
          { disabled: !seed?.trim(), tourTarget: "open-master-keys" },
        )}
        {linkRow(
          { kind: "settingsNostrIdentity" },
          "KeyRound",
          t("nostrIdentity"),
        )}
        <DeleteAccountRow />
        <SignOutRow
          evoluConnected={evoluConnected}
          onBackUpKeys={
            seed?.trim() ? () => push({ kind: "settingsMasterKeys" }) : null
          }
        />
      </Section>

      <Section grouped>
        {isFeatureEnabled("voiceCalls")
          ? linkRow(
              { kind: "settingsExperimental" },
              "FlaskConical",
              t("experimental"),
            )
          : null}
        {linkRow({ kind: "advanced" }, "Bug", t("settingsAdvanced"), {
          opens: OPENS.advanced,
        })}
      </Section>

      <Stack alignItems="center" gap="$none" paddingTop="$lg">
        <Text variant="caption" color="$colorMuted" textAlign="center">
          {version}
        </Text>
        <Link
          href="https://yadio.io"
          asChild
          target="_blank"
          rel="noopener noreferrer"
        >
          <Text
            render="a"
            variant="caption"
            color="$colorMuted"
            textDecorationLine="underline"
            paddingVertical="$sm"
            onPress={() =>
              reportAppLog({
                tag: "settings.exchangeRates",
                summary: "Requested the exchange rate source",
                payload: {},
              })
            }
          >
            {t("settingsExchangeRates")}
          </Text>
        </Link>
      </Stack>
    </Stack>
  );
}
