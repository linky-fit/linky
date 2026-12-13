import type { I18nKey } from "@linky-fit/linky-core/i18n/index";
import { LANGUAGE_LABEL_KEYS } from "@linky-fit/linky-core/i18n/languageLabels";
import { allowTestMintsByDefault } from "@linky-fit/linky-core/lib/testMintGate";
import { usePassOnListings } from "@linky-fit/linky-core/react/collaboration/usePassOnListings";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useOwnAddressClaimStore } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useSeenReceiptsSetting } from "@linky-fit/linky-core/react/settings/useDeviceSettings";
import { useEvoluStatusSummary } from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import * as RH from "@linky-fit/linky-core/react/settings/useRelayHealth";
import { useTiltSetting } from "@linky-fit/linky-core/react/settings/useTiltSetting";
import { useLoadedSetting } from "@linky-fit/linky-core/react/useLinksync";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useDefaultMintDisplay } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import * as Claim from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import * as Session from "@linky-fit/linky-core/state/session/session";
import * as WP from "@linky-fit/linky-core/state/wallet/prefs";
import * as Conn from "@linky-fit/linky-core/utils/connectionStatus";
import { getDisplayUnitLabel } from "@linky-fit/linky-core/utils/displayAmounts";
import { formatShortNpub } from "@linky-fit/linky-core/utils/formatting";
import { RECEIVE_METHOD_LABEL_KEYS } from "@linky-fit/linky-core/utils/receiveMethod";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import { useCallback, useContext, useState, type ReactNode } from "react";
import * as Color from "../colorMode";
import { useCurrentRoute } from "../navigation/navigate";
import type { Destination, DestinationKind } from "../navigation/routes";
import { versionLabel } from "../platform/buildInfo";
import * as Motion from "../platform/motionSensors";
import * as Push from "../push/useNotificationsSwitch";
import { signOut } from "../signOut";
import * as S from "./shared";

const { Button, Dialog, Icon, ListRow, Row, Section, Spinner, Stack, Text } =
  S.UI;
const { RegistryContext, useAtom, useAtomSet, useAtomValue } = S.LReact;
const OPENS: Partial<Record<DestinationKind, string>> = {
  nostrRelays: "nostrRelays nostrRelay nostrRelayNew",
  evoluServers:
    "evoluServers evoluServer evoluServerNew evoluCurrentData evoluHistoryData chatStorage",
  mints: "mints mint mintNew",
  advanced:
    "advanced advancedInspector advancedInspectorTimeline advancedPushDebug advancedOtaUpdates cashuTokens cashuToken cashuTokenNew cashuTokenEmit cashuProofs",
};
const k = <T extends string>(kind: T) => ({ kind });

function ConnCount(p: {
  n: number;
  total: number;
  state: Conn.ConnectionState;
}) {
  const { t } = S.useTranslation();
  const st = Conn.connectionStatus[p.state];
  return (
    <Row gap="$sm">
      <Text
        variant="label"
        fontWeight="$regular"
        color="$colorMuted"
        numberOfLines={1}
      >{`${p.n}/${p.total}`}</Text>
      {S.dot(st.tone, t(st.labelKey))}
    </Row>
  );
}

function NostrStatus() {
  const urls = useAtomValue(nostrRelayUrlsAtom);
  const h = RH.useRelayHealth();
  return (
    <ConnCount
      n={RH.countConnectedRelays(urls, h)}
      total={urls.length}
      state={RH.overallRelayStatus(urls, h)}
    />
  );
}

function SignOutRow({
  evoluConnected,
  onBackUp,
}: {
  evoluConnected: boolean;
  onBackUp: (() => void) | null;
}) {
  const { t } = S.useTranslation();
  const toast = S.usePushToast();
  const reg = useContext(RegistryContext);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const { kv } = useAtomValue(S.platformAtom);
  const npub = useAtomValue(Session.currentNpubAtom);
  const active = useOwnAddressClaimStore().claim;
  const [others, setOthers] = useState<
    ReadonlyArray<{ npub: string; claim: Claim.PendingOwnAddressClaim }>
  >([]);
  const nudge = useAtomSet(Claim.ownAddressClaimNudgeAtom);
  const claims = [
    ...(active && npub ? [{ npub, claim: active }] : []),
    ...others,
  ];
  const openDlg = () => {
    setOthers(
      Claim.readAllPendingOwnAddressClaims(kv).filter((c) => c.npub !== npub),
    );
    setOpen(true);
  };
  const runOut = () => {
    setOpen(false);
    setBusy(true);
    signOut(reg).catch((c: unknown) => {
      setBusy(false);
      toast(`${t("errorPrefix")}: ${getUnknownErrorMessage(c, "unknown")}`);
    });
  };
  const desc = [
    ...claims.map((c) =>
      t("logoutPendingAddressClaim")
        .replace("{address}", c.claim.lightningAddress)
        .replace("{identity}", formatShortNpub(c.npub)),
    ),
    t(evoluConnected ? "logoutConfirmBody" : "logoutConfirmUnsyncedBody"),
  ].join("\n\n");
  const close = () => setOpen(false);
  const B = (
    lbl: string,
    onPress: () => void,
    v: "danger" | "secondary" = "secondary",
    icon?: S.UI.IconName,
    testID?: string,
  ) => (
    <Button variant={v} icon={icon} testID={testID} onPress={onPress}>
      {lbl}
    </Button>
  );
  const acts = (
    <>
      {B(
        t("logoutConfirmBackedUp"),
        runOut,
        "danger",
        "LogOut",
        "logout-confirm",
      )}
      {active
        ? B(
            t("profileReadRetry"),
            () => nudge((c) => c + 1),
            "secondary",
            "RefreshCcw",
            "logout-retry-address-claim",
          )
        : null}
      {onBackUp
        ? B(
            t("logoutConfirmBackUpFirst"),
            () => {
              close();
              onBackUp();
            },
            "secondary",
            "ShieldCheck",
          )
        : null}
      {B(t("back"), close)}
    </>
  );
  return (
    <>
      <ListRow
        icon="LogOut"
        title={t("logout")}
        testID="logout"
        trailing={busy ? <Spinner /> : null}
        disabled={busy}
        onPress={openDlg}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("logoutConfirmTitle")}
        description={desc}
        actions={acts}
      />
    </>
  );
}

export function SettingsHome({
  inPane = false,
}: {
  readonly inPane?: boolean;
}) {
  return inPane ? <PaneSettings /> : <SettingsBody rk={undefined} />;
}
function PaneSettings() {
  return <SettingsBody rk={useCurrentRoute()?.kind} />;
}

type LExtra = {
  value?: string | undefined;
  trailing?: ReactNode;
  disabled?: boolean;
  testID?: string;
  tourTarget?: string;
};

function SettingsBody({ rk }: { rk: DestinationKind | undefined }) {
  const { lang, t } = S.useTranslation();
  const { push } = S.useNavigate();
  const { config: cfg } = useAtomValue(S.platformAtom);
  const nsec = useAtomValue(Session.currentNsecAtom);
  const notif = Push.useNotificationsSwitch();
  const seed =
    Session.sessionSecrets(useAtomValue(Session.sessionAtom))?.slip39Seed ??
    null;
  const cm = useAtomValue(Color.colorModePreferenceAtom);
  const rm = useAtomValue(WP.receiveMethodAtom);
  const autoPay = useAtomValue(WP.lightningInvoiceAutoPayLimitAtom);
  const [cashu, setCashu] = useAtom(WP.payWithCashuEnabledAtom);
  const { displayCurrency: cur, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const mint = useDefaultMintDisplay();
  const { sendReadReceiptsEnabled: sr, toggleSendReadReceipts: tsr } =
    useSeenReceiptsSetting();
  const { showProfileQrOnTiltEnabled: ti, toggleShowProfileQrOnTilt: tti } =
    useTiltSetting(Motion.requestDeviceMotionPermission);
  const sp = useLoadedSetting("passOnListings");
  const [po, setPo] = S.useSyncedValue(
    sp === undefined ? undefined : (sp ?? true),
    usePassOnListings().setPassOnListings,
  );
  const st = useLoadedSetting("allowTestMints");
  const defTm = allowTestMintsByDefault(cfg.isDev, cfg.mainMintUrl);
  const [tm, setTm] = S.useSyncedValue(
    st === undefined ? undefined : (st ?? defTm),
    useAllowTestMints().setAllowTestMints,
  );
  const openFb = S.useEnsureLinkyContact(
    useCallback((id) => push({ kind: "chat", id }), [push]),
  ).run;
  const ev = useEvoluStatusSummary();

  const L = (
    d: Destination,
    icon: S.UI.IconName,
    title: string,
    extra?: string | LExtra,
  ) => {
    const o: LExtra =
      typeof extra === "string" ? { value: extra } : (extra ?? {});
    const act =
      rk !== undefined && (OPENS[d.kind]?.split(" ") ?? [d.kind]).includes(rk);
    return (
      <ListRow
        icon={icon}
        title={title}
        active={act}
        testID={o.testID ?? `open-${d.kind}`}
        onPress={() => push(d)}
        {...o}
      />
    );
  };
  const T = (
    icon: S.UI.IconName,
    key: I18nKey,
    val: boolean | undefined,
    on: (v: boolean) => void,
    id: string,
    dis?: boolean,
  ) => (
    <ListRow
      icon={icon}
      title={t(key)}
      testID={`settings-${id}`}
      trailing={val === undefined ? <Spinner /> : S.sw(t(key), val, on, dis)}
    />
  );

  const ap = formatDisplayedAmountParts(autoPay);
  const apVal = `${ap.approxPrefix}${ap.amountText} ${ap.unitLabel}`;
  const unitVal =
    cur === "hidden" ? t("unitHidden") : getDisplayUnitLabel(cur, lang);
  const evTrail = (
    <ConnCount
      n={ev.evoluConnectedServerCount}
      total={ev.evoluServerUrls.length}
      state={ev.evoluOverallStatus}
    />
  );
  const backUp = seed?.trim() ? () => push(k("settingsMasterKeys")) : null;
  const nOff = (
    <ListRow
      icon="Bell"
      title={t("notifications")}
      value={t("notAvailableYet")}
      testID="settings-notifications"
      disabled
    />
  );
  const notifRow = Push.isNotificationsSwitchHidden()
    ? null
    : notif === null
      ? nOff
      : T(
          "Bell",
          "notifications",
          notif.enabled,
          (v) => void notif.setEnabled(v),
          "notifications",
          !nsec || notif.isBusy,
        );
  const supL = <Icon name="HeartHandshake" size="sm" color="$accentText" />;
  const supT = (
    <Text bold color="$accentText">
      {t("supportLinky")}
    </Text>
  );
  const supRow = (
    <ListRow
      leading={supL}
      title={supT}
      testID="open-support-linky"
      tourTarget="open-support-linky"
      active={rk === "settingsSupport"}
      onPress={() => push(k("settingsSupport"))}
    />
  );
  const fbRow = (
    <ListRow
      icon="MessageCircle"
      title={t("feedback")}
      testID="settings-feedback"
      onPress={openFb}
    />
  );
  const tiltRow = Motion.supportsDeviceMotion()
    ? T("Smartphone", "showProfileQrOnTilt", ti, () => void tti(), "tilt")
    : null;
  const mk = { disabled: !seed?.trim(), tourTarget: "open-master-keys" };
  const ni = { disabled: !nsec?.trim() };
  const apLbl = t("lightningInvoiceAutoPayLimit");
  const langVal = t(LANGUAGE_LABEL_KEYS[lang]);
  const cmVal = t(Color.COLOR_MODE_PREFERENCES[cm].label);
  const rmVal = t(RECEIVE_METHOD_LABEL_KEYS[rm]);

  return (
    <Stack gap="$xl">
      <Section grouped title={t("settingsGeneral")}>
        {L(k("settingsLanguage"), "Languages", t("language"), langVal)}
        {L(k("settingsAppearance"), "Palette", t("appearance"), cmVal)}
        {L(k("settingsUnits"), "Bitcoin", t("unit"), unitVal)}
        {notifRow}
        {T("CheckCheck", "sendReadReceipts", sr, tsr, "read-receipts")}
        {T("Share2", "passOnListings", po, setPo, "pass-on-listings")}
        {L(k("settingsBlocked"), "Ban", t("blocked"), {
          testID: "settings-blocked",
        })}
        {tiltRow}
      </Section>
      <Section grouped title={t("settingsAbout")}>
        {L(k("settingsTutorial"), "Compass", t("tutorial"))}
        {fbRow}
        {supRow}
        {L(k("settingsWhatsNew"), "Newspaper", t("whatsNew"), cfg.appVersion)}
      </Section>
      <Section grouped title={t("settingsPayments")}>
        {L(k("settingsReceiveMethod"), "QrCode", t("receiveMethod"), rmVal)}
        {T("Bean", "preferCashu", cashu, setCashu, "prefer-cashu")}
        {L(k("advancedAutoPayLimit"), "Zap", apLbl, apVal)}
      </Section>
      <Section grouped title={t("settingsNetwork")}>
        {L(k("nostrRelays"), "RadioTower", "Nostr", {
          trailing: <NostrStatus />,
        })}
        {L(k("evoluServers"), "Cloud", "Evolu", { trailing: evTrail })}
        {L(k("mints"), "Landmark", "Mint", mint || undefined)}
        {T("FlaskConical", "allowTestMints", tm, setTm, "allow-test-mints")}
      </Section>
      <Section grouped title={t("settingsSecurity")}>
        {L(k("settingsMasterKeys"), "ShieldCheck", t("masterKeys"), mk)}
        {L(k("settingsNostrIdentity"), "KeyRound", t("nostrIdentity"), ni)}
        <SignOutRow
          evoluConnected={ev.evoluOverallStatus === "connected"}
          onBackUp={backUp}
        />
      </Section>
      <Section grouped>
        {L(k("advanced"), "Bug", t("settingsAdvanced"))}
      </Section>
      <Text
        variant="caption"
        color="$colorMuted"
        textAlign="center"
        paddingTop="$lg"
      >
        {versionLabel(cfg.appVersion)}
      </Text>
    </Stack>
  );
}
