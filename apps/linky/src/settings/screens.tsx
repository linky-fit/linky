import * as Linksync from "@linky-fit/linksync";
import { normalizeEvoluRelayUrl } from "@linky-fit/linksync/evolu";
import * as LR from "@linky-fit/linkstr-react";
import type { I18nKey as K } from "@linky-fit/linky-core/i18n/index";
import {
  LANGUAGES,
  LANGUAGE_LABEL_KEYS,
} from "@linky-fit/linky-core/i18n/languageLabels";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import * as CL from "@linky-fit/linky-core/lib/changelog";
import { toggleDisplayCurrency } from "@linky-fit/linky-core/lib/displayCurrenciesSetting";
import { deriveEvoluServerState } from "@linky-fit/linky-core/lib/evoluServerState";
import { writePendingEvoluWipe } from "@linky-fit/linky-core/lib/evoluWipe";
import { recurringAmountFromInput } from "@linky-fit/linky-core/lib/recurringAmount";
import { nextFullHourSec } from "@linky-fit/linky-core/lib/recurringPaymentDisplay";
import { readRowOwnerId } from "@linky-fit/linky-core/lib/rowOwnerId";
import * as ST from "@linky-fit/linky-core/lib/shardTables";
import type { WriteOutcome } from "@linky-fit/linky-core/lib/storeWrite";
import { allowTestMintsByDefault } from "@linky-fit/linky-core/lib/testMintGate";
import { usePassOnListings } from "@linky-fit/linky-core/react/collaboration/usePassOnListings";
import { useDedupeContacts } from "@linky-fit/linky-core/react/contacts/useDedupeContacts";
import { useLinkyContact } from "@linky-fit/linky-core/react/contacts/useLinkyContact";
import { useDisplayAmounts } from "@linky-fit/linky-core/react/displayAmounts";
import { useOwnAddressClaimStore } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import * as Evolu from "@linky-fit/linky-core/react/settings/evolu";
import { useAppDataTransfer } from "@linky-fit/linky-core/react/settings/useAppDataTransfer";
import { useAppPreferences } from "@linky-fit/linky-core/react/settings/useAppPreferences";
import * as DevSet from "@linky-fit/linky-core/react/settings/useDeviceSettings";
import * as ES from "@linky-fit/linky-core/react/settings/useEvoluSettings";
import { useRelayDomain } from "@linky-fit/linky-core/react/settings/useRelayDomain";
import * as RH from "@linky-fit/linky-core/react/settings/useRelayHealth";
import { useTiltSetting } from "@linky-fit/linky-core/react/settings/useTiltSetting";
import * as Shell from "@linky-fit/linky-core/react/shell";
import { useArmedAction } from "@linky-fit/linky-core/react/useArmedAction";
import * as Sync from "@linky-fit/linky-core/react/useLinksync";
import { useProvideOwnerCommands } from "@linky-fit/linky-core/react/useProvideOwnerCommands";
import {
  useSetLang,
  useTranslation,
} from "@linky-fit/linky-core/react/useTranslation";
import { useAllowTestMints } from "@linky-fit/linky-core/react/wallet/useAllowTestMints";
import { useAmountInputKeypad } from "@linky-fit/linky-core/react/wallet/useAmountInputKeypad";
import { useDefaultMintDisplay } from "@linky-fit/linky-core/react/wallet/useDefaultMint";
import { useRecurringPaymentsActions } from "@linky-fit/linky-core/react/wallet/useRecurringPaymentsActions";
import { useWalletInventory } from "@linky-fit/linky-core/react/wallet/useWalletInventory";
import { contactsOnboardingHasSupportedAtom } from "@linky-fit/linky-core/state/contacts/onboarding";
import * as Claim from "@linky-fit/linky-core/state/contacts/ownAddressClaim";
import { contactsAtom } from "@linky-fit/linky-core/state/contacts/readModel";
import * as Relays from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import * as EvState from "@linky-fit/linky-core/state/session/evoluSettings";
import * as Session from "@linky-fit/linky-core/state/session/session";
import { loadedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell/displayPrefs";
import * as CP from "@linky-fit/linky-core/state/wallet/contactPay";
import { walletOpRunningAtom } from "@linky-fit/linky-core/state/wallet/opQueue";
import * as WP from "@linky-fit/linky-core/state/wallet/prefs";
import type { JsonValue } from "@linky-fit/linky-core/types/json";
import * as Conn from "@linky-fit/linky-core/utils/connectionStatus";
import * as Disp from "@linky-fit/linky-core/utils/displayAmounts";
import { formatEvoluDebugValue } from "@linky-fit/linky-core/utils/evoluDebugValue";
import { formatEvoluRowCount } from "@linky-fit/linky-core/utils/evoluRowCount";
import * as Fmt from "@linky-fit/linky-core/utils/formatting";
import { makeNostrRelays } from "@linky-fit/linky-core/utils/nostrRelays";
import { RECEIVE_METHOD_LABEL_KEYS } from "@linky-fit/linky-core/utils/receiveMethod";
import { nowSeconds } from "@linky-fit/linky-core/utils/time";
import { getUnknownErrorMessage } from "@linky-fit/linky-core/utils/unknown";
import type { RecurringIntervalUnit } from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { Effect } from "effect";
import Constants from "expo-constants";
import { Redirect } from "expo-router";
import * as React from "react";
import { Platform } from "react-native";
import * as Color from "../colorMode";
import { readClipboardText } from "../contacts/clipboard";
import { AppScreen } from "../navigation/AppScreen";
import { deviceSaltAtom } from "../navigation/deviceSalt";
import * as Nav from "../navigation/navigate";
import * as R from "../navigation/routes";
import { appDataFiles } from "../platform/appDataFiles";
import { showAppLanguage } from "../platform/appLanguage";
import { isNightlyBuild, versionLabel } from "../platform/buildInfo";
import { isCancelledShareError } from "../platform/fileExport";
import * as Motion from "../platform/motionSensors";
import { requestPersistentStorage } from "../platform/storagePersistence";
import * as Push from "../push/useNotificationsSwitch";
import { useNetworkReady } from "../shell/useNetworkReady";
import { signOut } from "../signOut";
import { AmountKeypad } from "../wallet/screens";
import { useLinkshuCommands } from "../wallet/useLinkshuCommands";

const h = React.createElement;
const { useAtom, useAtomSet, useAtomValue: useV } = LR;
const {
  Button,
  Card,
  Chip,
  DataTable,
  DataValue,
  Dialog,
  EmptyState,
  Icon,
  ListRow,
  LoadingState,
  Notice,
  Pill,
  Row,
  Section,
  SegmentedControl,
  Spinner,
  Stack,
  Text,
} = UI;

type N = React.ReactNode;
type Ic = UI.IconName;
type LP = Partial<UI.ListRowProps>;
type BP = UI.ButtonProps;
type Cadence = "once" | Extract<RecurringIntervalUnit, "week" | "month">;

const same = (u: string) => u;
const colsOf = (r: Record<string, JsonValue>) =>
  Object.entries(r).filter(([c]) => c !== "createdAt");
const EVOLU_P = new Set<R.DestinationKind>([
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
  "evoluCurrentData",
  "evoluHistoryData",
]);
const PROBE_P = new Set<R.DestinationKind>([
  "settings",
  "advanced",
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
]);
const OPENS: Partial<Record<R.DestinationKind, string>> = {
  nostrRelays: "nostrRelays nostrRelay nostrRelayNew",
  evoluServers:
    "evoluServers evoluServer evoluServerNew evoluCurrentData evoluHistoryData chatStorage",
  mints: "mints mint mintNew",
  advanced:
    "advanced advancedInspector advancedInspectorTimeline advancedPushDebug advancedOtaUpdates cashuTokens cashuToken cashuTokenNew cashuTokenEmit cashuProofs",
};
const MODES: ReadonlyArray<Color.ColorModePreference> = [
  "auto",
  "light",
  "dark",
];
const CADENCES: ReadonlyArray<readonly [Cadence, K]> = [
  ["once", "supportOnce"],
  ["week", "recurringPresetWeekly"],
  ["month", "recurringPresetMonthly"],
];
const rawCl = Constants.expoConfig?.extra?.changelog;
const RELEASES = CL.parseChangelog(typeof rawCl === "string" ? rawCl : "");

const dot = (
  tone: React.ComponentProps<typeof UI.StatusDot>["tone"],
  label: string,
) => h(UI.StatusDot, { tone, accessibilityLabel: label });
const sw = (
  label: string,
  value: boolean,
  onValueChange: (v: boolean) => void,
  disabled?: boolean,
) =>
  h(UI.Switch, {
    accessibilityLabel: label,
    value,
    onValueChange,
    ...(disabled ? { disabled } : {}),
  });
const addBtn = (label: string, testID: string, onPress: () => void) =>
  h(UI.IconButton, {
    icon: "Plus",
    size: "sm",
    variant: "ghost",
    accessibilityLabel: label,
    testID,
    onPress,
  });
const scr = (route: R.Route, children: N, trailing?: N) => (
  <AppScreen route={route} trailing={trailing}>
    {children}
  </AppScreen>
);
const col = (gap: "$xs" | "$sm" | "$lg" | "$xl" | "$none", ...c: N[]) =>
  h(Stack, { gap }, ...c);
const sec = (title: string | undefined, ...c: N[]) => (
  <Section grouped title={title}>
    {c}
  </Section>
);
const lr = (title: N, p?: LP & { key?: string }) => h(ListRow, { title, ...p });
const valRow = (
  title: string,
  value: string | number,
  testID?: string,
  onPress?: () => void,
) => lr(title, { value, testID, onPress });
const btn = (label: string, onPress: () => void, p?: BP) =>
  h(Button, { onPress, ...p }, label);
const cap = (c: N, p?: React.ComponentProps<typeof Text>) =>
  h(Text, { variant: "caption", color: "$colorMuted", ...p }, c);
const mLbl = (c: N) => h(Text, { variant: "label", color: "$colorMuted" }, c);

function useSynced<A>(
  stored: A | undefined,
  write: (v: A) => Promise<WriteOutcome>,
): readonly [A | undefined, (v: A) => void] {
  const toast = Shell.usePushToast();
  const [pend, setPend] = React.useState<{ readonly v: A } | null>(null);
  const set = React.useCallback(
    (v: A) => {
      const c = { v };
      setPend(c);
      void write(v).then((r) => {
        setPend((cur) => (cur === c ? null : cur));
        if (!r.ok) toast(r.error);
      });
    },
    [toast, write],
  );
  return [stored === undefined ? undefined : (pend?.v ?? stored), set];
}

function useEnsureLinky(onReady: (id: Linksync.ContactId) => void) {
  const linky = useLinkyContact();
  const [pend, setPend] = React.useState<Linksync.ContactId | null>(null);
  const refs = React.useRef<{
    cb: (id: Linksync.ContactId) => void;
    fired: Linksync.ContactId | null;
  }>({ cb: onReady, fired: null });
  React.useEffect(() => void (refs.current.cb = onReady), [onReady]);
  const saved = pend !== null && linky.contact.id === pend;
  React.useEffect(() => {
    if (saved && refs.current.fired !== pend) {
      refs.current.fired = pend;
      refs.current.cb(pend);
    }
  }, [pend, saved]);
  const run = React.useCallback(() => {
    const id = linky.ensure();
    if (id === null) return;
    if (linky.saved) refs.current.cb(id);
    else {
      refs.current.fired = null;
      setPend(id);
    }
  }, [linky]);
  return { run, pending: pend !== null && !saved };
}

function useEndpointDetail(
  kind: "evoluServer" | "nostrRelay",
  fallback: R.Route,
  urls: ReadonlyArray<string>,
  render: (url: string) => N,
) {
  const { t } = useTranslation();
  const route = Nav.useRoute(kind);
  const item = Nav.useRouteItem(kind, "id", urls, same);
  const [found, setFound] = React.useState(false);
  if (item._tag === "Found" && !found) setFound(true);
  if (found && item._tag === "NotFound") return null;
  if (route === null || item._tag === "NotFound")
    return h(Redirect, {
      href: R.routePath((route && R.upOf(route)) ?? fallback),
    });
  return scr(
    route,
    item._tag === "Loading"
      ? h(LoadingState, { label: t("loading") })
      : render(item.value),
  );
}

const epNew = (
  kind: "evoluServerNew" | "nostrRelayNew",
  id: string,
  label: string,
  value: string,
  onChangeText: (v: string) => void,
  ok: boolean,
  saveLbl: string,
  tid: string,
  onSubmit: () => void,
) =>
  scr(
    { kind },
    h(
      UI.Form,
      { onSubmit },
      h(UI.TextField, {
        label,
        id,
        testID: `${tid}-url`,
        value,
        onChangeText,
        placeholder: "wss://...",
        autoCapitalize: "none",
        autoCorrect: false,
        spellCheck: false,
      }),
      h(UI.SubmitButton, { disabled: !ok, testID: `${tid}-save` }, saveLbl),
    ),
  );

export function AppLanguage() {
  const { lang } = useTranslation();
  React.useEffect(() => showAppLanguage(lang), [lang]);
  return null;
}

export function SettingsSync() {
  DevSet.useDisplayCurrencyGuard();
  useAppPreferences();
  return null;
}

export function EvoluSync() {
  const { t } = useTranslation();
  const toast = Shell.usePushToast();
  const { kv, lifecycle } = useV(platformAtom);
  const { evolu, memoryOnly } = Evolu.useOpenedEvolu();
  const kind = Nav.useCurrentRoute()?.kind;
  const { wide } = UI.useMedia();
  const net = useNetworkReady();
  const err = Evolu.useEvoluLastError({ logToConsole: true });
  const [busy, setBusy] = useAtom(EvState.evoluWipeBusyAtom);
  const probe =
    kind !== undefined &&
    (PROBE_P.has(kind) || (wide && R.routes[kind].section === "settings"));
  Evolu.useEvoluServerProbes({ enabled: probe, canRunNetworkWork: net.ready });
  Evolu.useEvoluDatabaseInfoState({
    enabled: kind !== undefined && EVOLU_P.has(kind),
  });
  React.useEffect(() => requestPersistentStorage(), []);
  const wipeEvoluStorage = React.useCallback(async () => {
    if (err?.type === "ProtocolQuotaError")
      return toast(t("evoluQuotaRecoveryHint"));
    if (busy) return;
    setBusy(true);
    if (memoryOnly || writePendingEvoluWipe(kv, evolu.appOwner.id))
      return lifecycle.reload();
    setBusy(false);
    toast(t("evoluWipeStorageFailed"));
  }, [evolu, kv, err, lifecycle, memoryOnly, toast, setBusy, t, busy]);
  useProvideOwnerCommands(EvState.evoluStorageCommandsAtom, {
    wipeEvoluStorage,
  });
  return null;
}

export function RelaySync(p: { networkEnabled: boolean }) {
  const { t } = useTranslation();
  const setStatus = Shell.useSetStatus();
  const { config } = useV(platformAtom);
  const urls = useV(Relays.nostrRelayUrlsAtom);
  const salt = useV(deviceSaltAtom);
  const route = Nav.useCurrentRoute();
  const { replace } = Nav.useNavigate();
  const nav = React.useRef({ route, replace });
  React.useEffect(
    () => void (nav.current = { route, replace }),
    [route, replace],
  );
  const openRelays = React.useCallback(() => {
    const rk = nav.current.route?.kind;
    if (rk === "nostrRelay" || rk === "nostrRelayNew")
      nav.current.replace({ kind: "nostrRelays" });
  }, []);
  const selectedRelayUrl =
    route?.kind === "nostrRelay"
      ? (urls.find(
          (u) => R.paramId("nostrRelay", "id", u, salt) === route.id,
        ) ?? null)
      : null;
  const usesEnvRelays =
    config.nostrRelays.pinnedRelays.length > 0 ||
    config.evoluRelayDefaults.length > 0;
  useRelayDomain({
    currentNpub: useV(Session.currentNpubAtom),
    currentNsec: useV(Session.currentNsecAtom),
    networkEnabled: p.networkEnabled,
    selectedRelayUrl,
    openRelays,
    usesEnvRelays,
    setStatus,
    t,
  });
  return null;
}

function ConnCount(p: {
  n: number;
  total: number;
  state: Conn.ConnectionState;
}) {
  const { t } = useTranslation();
  const st = Conn.connectionStatus[p.state];
  const lbl = h(
    Text,
    {
      variant: "label",
      fontWeight: "$regular",
      color: "$colorMuted",
      numberOfLines: 1,
    },
    `${p.n}/${p.total}`,
  );
  return h(Row, { gap: "$sm" }, lbl, dot(st.tone, t(st.labelKey)));
}

function NostrStatus() {
  const urls = useV(Relays.nostrRelayUrlsAtom);
  const rh = RH.useRelayHealth();
  return h(ConnCount, {
    n: RH.countConnectedRelays(urls, rh),
    total: urls.length,
    state: RH.overallRelayStatus(urls, rh),
  });
}

function SignOutRow(p: {
  evoluConnected: boolean;
  onBackUp: (() => void) | null;
}) {
  const { t } = useTranslation();
  const toast = Shell.usePushToast();
  const reg = React.useContext(LR.RegistryContext);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const { kv } = useV(platformAtom);
  const npub = useV(Session.currentNpubAtom);
  const active = useOwnAddressClaimStore().claim;
  const [others, setOthers] = React.useState<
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
  const body = t(
    p.evoluConnected ? "logoutConfirmBody" : "logoutConfirmUnsyncedBody",
  );
  const desc = [
    ...claims.map((c) =>
      t("logoutPendingAddressClaim")
        .replace("{address}", c.claim.lightningAddress)
        .replace("{identity}", Fmt.formatShortNpub(c.npub)),
    ),
    body,
  ].join("\n\n");
  const close = () => setOpen(false);
  const B = (
    k: K,
    on: () => void,
    variant: "danger" | "secondary" = "secondary",
    icon?: Ic,
    testID?: string,
  ) => btn(t(k), on, { variant, icon, testID });
  const acts = h(
    React.Fragment,
    null,
    B("logoutConfirmBackedUp", runOut, "danger", "LogOut", "logout-confirm"),
    active
      ? B(
          "profileReadRetry",
          () => nudge((c) => c + 1),
          "secondary",
          "RefreshCcw",
          "logout-retry-address-claim",
        )
      : null,
    p.onBackUp
      ? B(
          "logoutConfirmBackUpFirst",
          () => {
            close();
            p.onBackUp?.();
          },
          "secondary",
          "ShieldCheck",
        )
      : null,
    B("back", close),
  );
  const row = lr(t("logout"), {
    icon: "LogOut",
    testID: "logout",
    trailing: busy ? h(Spinner) : null,
    disabled: busy,
    onPress: openDlg,
  });
  return h(
    React.Fragment,
    null,
    row,
    h(Dialog, {
      open,
      onOpenChange: setOpen,
      title: t("logoutConfirmTitle"),
      description: desc,
      actions: acts,
    }),
  );
}

export function SettingsHome(p: { readonly inPane?: boolean }) {
  return p.inPane ? h(PaneSettings) : h(SettingsBody, { rk: undefined });
}
const PaneSettings = () => h(SettingsBody, { rk: Nav.useCurrentRoute()?.kind });

function SettingsBody({ rk }: { rk: R.DestinationKind | undefined }) {
  const { lang, t } = useTranslation();
  const { push } = Nav.useNavigate();
  const { config: cfg } = useV(platformAtom);
  const nsec = useV(Session.currentNsecAtom);
  const notif = Push.useNotificationsSwitch();
  const seed =
    Session.sessionSecrets(useV(Session.sessionAtom))?.slip39Seed ?? null;
  const cm = useV(Color.colorModePreferenceAtom);
  const rm = useV(WP.receiveMethodAtom);
  const autoPay = useV(WP.lightningInvoiceAutoPayLimitAtom);
  const [cashu, setCashu] = useAtom(WP.payWithCashuEnabledAtom);
  const { displayCurrency: cur, formatDisplayedAmountParts } =
    useDisplayAmounts();
  const mint = useDefaultMintDisplay();
  const { sendReadReceiptsEnabled: sr, toggleSendReadReceipts: tsr } =
    DevSet.useSeenReceiptsSetting();
  const { showProfileQrOnTiltEnabled: ti, toggleShowProfileQrOnTilt: tti } =
    useTiltSetting(Motion.requestDeviceMotionPermission);
  const sp = Sync.useLoadedSetting("passOnListings");
  const [po, setPo] = useSynced(
    sp === undefined ? undefined : (sp ?? true),
    usePassOnListings().setPassOnListings,
  );
  const st = Sync.useLoadedSetting("allowTestMints");
  const defTm = allowTestMintsByDefault(cfg.isDev, cfg.mainMintUrl);
  const [tm, setTm] = useSynced(
    st === undefined ? undefined : (st ?? defTm),
    useAllowTestMints().setAllowTestMints,
  );
  const openFb = useEnsureLinky(
    React.useCallback((id) => push({ kind: "chat", id }), [push]),
  ).run;
  const ev = ES.useEvoluStatusSummary();
  const L = (
    d: R.Destination,
    icon: Ic,
    title: string,
    extra?: string | LP,
  ) => {
    const o: LP = typeof extra === "string" ? { value: extra } : (extra ?? {});
    const active =
      rk !== undefined && (OPENS[d.kind]?.split(" ") ?? [d.kind]).includes(rk);
    return lr(title, {
      icon,
      active,
      testID: o.testID ?? `open-${d.kind}`,
      onPress: () => push(d),
      ...o,
    });
  };
  const T = (
    icon: Ic,
    key: K,
    val: boolean | undefined,
    on: (v: boolean) => void,
    id: string,
    dis?: boolean,
  ) =>
    lr(t(key), {
      icon,
      testID: `settings-${id}`,
      trailing: val === undefined ? h(Spinner) : sw(t(key), val, on, dis),
    });
  const ap = formatDisplayedAmountParts(autoPay);
  const apVal = `${ap.approxPrefix}${ap.amountText} ${ap.unitLabel}`;
  const unitVal =
    cur === "hidden" ? t("unitHidden") : Disp.getDisplayUnitLabel(cur, lang);
  const evTrail = h(ConnCount, {
    n: ev.evoluConnectedServerCount,
    total: ev.evoluServerUrls.length,
    state: ev.evoluOverallStatus,
  });
  const notifRow = Push.isNotificationsSwitchHidden()
    ? null
    : notif === null
      ? lr(t("notifications"), {
          icon: "Bell",
          value: t("notAvailableYet"),
          testID: "settings-notifications",
          disabled: true,
        })
      : T(
          "Bell",
          "notifications",
          notif.enabled,
          (v) => void notif.setEnabled(v),
          "notifications",
          !nsec || notif.isBusy,
        );
  const supLead = h(Icon, {
    name: "HeartHandshake",
    size: "sm",
    color: "$accentText",
  });
  const supRow = lr(
    h(Text, { bold: true, color: "$accentText" }, t("supportLinky")),
    {
      leading: supLead,
      testID: "open-support-linky",
      tourTarget: "open-support-linky",
      active: rk === "settingsSupport",
      onPress: () => push({ kind: "settingsSupport" }),
    },
  );
  const fbRow = lr(t("feedback"), {
    icon: "MessageCircle",
    testID: "settings-feedback",
    onPress: openFb,
  });
  const tiltRow = Motion.supportsDeviceMotion()
    ? T("Smartphone", "showProfileQrOnTilt", ti, () => void tti(), "tilt")
    : null;
  const backUp = seed?.trim()
    ? () => push({ kind: "settingsMasterKeys" })
    : null;
  const k = <T extends string>(kind: T) => ({ kind });
  const [langV, cmV, rmV] = [
    t(LANGUAGE_LABEL_KEYS[lang]),
    t(Color.COLOR_MODE_PREFERENCES[cm].label),
    t(RECEIVE_METHOD_LABEL_KEYS[rm]),
  ];
  const mk: LP = { disabled: !seed?.trim(), tourTarget: "open-master-keys" };
  return col(
    "$xl",
    sec(
      t("settingsGeneral"),
      L(k("settingsLanguage"), "Languages", t("language"), langV),
      L(k("settingsAppearance"), "Palette", t("appearance"), cmV),
      L(k("settingsUnits"), "Bitcoin", t("unit"), unitVal),
      notifRow,
      T("CheckCheck", "sendReadReceipts", sr, tsr, "read-receipts"),
      T("Share2", "passOnListings", po, setPo, "pass-on-listings"),
      L(k("settingsBlocked"), "Ban", t("blocked"), {
        testID: "settings-blocked",
      }),
      tiltRow,
    ),
    sec(
      t("settingsAbout"),
      L(k("settingsTutorial"), "Compass", t("tutorial")),
      fbRow,
      supRow,
      L(k("settingsWhatsNew"), "Newspaper", t("whatsNew"), cfg.appVersion),
    ),
    sec(
      t("settingsPayments"),
      L(k("settingsReceiveMethod"), "QrCode", t("receiveMethod"), rmV),
      T("Bean", "preferCashu", cashu, setCashu, "prefer-cashu"),
      L(
        k("advancedAutoPayLimit"),
        "Zap",
        t("lightningInvoiceAutoPayLimit"),
        apVal,
      ),
    ),
    sec(
      t("settingsNetwork"),
      L(k("nostrRelays"), "RadioTower", "Nostr", { trailing: h(NostrStatus) }),
      L(k("evoluServers"), "Cloud", "Evolu", { trailing: evTrail }),
      L(k("mints"), "Landmark", "Mint", mint || undefined),
      T("FlaskConical", "allowTestMints", tm, setTm, "allow-test-mints"),
    ),
    sec(
      t("settingsSecurity"),
      L(k("settingsMasterKeys"), "ShieldCheck", t("masterKeys"), mk),
      L(k("settingsNostrIdentity"), "KeyRound", t("nostrIdentity"), {
        disabled: !nsec?.trim(),
      }),
      h(SignOutRow, {
        evoluConnected: ev.evoluOverallStatus === "connected",
        onBackUp: backUp,
      }),
    ),
    sec(undefined, L(k("advanced"), "Bug", t("settingsAdvanced"))),
    cap(versionLabel(cfg.appVersion), {
      textAlign: "center",
      paddingTop: "$lg",
    }),
  );
}

export function AdvancedScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const kind = Nav.useCurrentRoute()?.kind;
  const { lifecycle } = useV(platformAtom);
  const { dedupeContacts, dedupeContactsIsBusy: busy } = useDedupeContacts();
  const { allProofs } = Sync.useWalletRepository();
  const lc = useLinkshuCommands()?.cashuTransferLifecycle ?? null;
  const loadCashuProofs = React.useCallback(
    () => Effect.runPromise(allProofs),
    [allProofs],
  );
  const saveFile = React.useCallback(
    async (f: Parameters<NonNullable<typeof appDataFiles>["save"]>[0]) => {
      await appDataFiles?.save(f);
    },
    [],
  );
  const { exportAppData, handleImportAppDataFilePicked: onPicked } =
    useAppDataTransfer({
      cashuOperations: useWalletInventory().operations,
      loadCashuProofs,
      contacts: useV(contactsAtom),
      contactsRepository: Sync.useContactsRepository(),
      currentNpub: useV(Session.currentNpubAtom),
      importCashuLegacyRows: lc?.importLegacyRows ?? null,
      importCashuOperation: lc?.importOperation ?? null,
      importCashuProofs: lc?.importProofs ?? null,
      pushToast: Shell.usePushToast(),
      t,
      saveFile,
      isCancelledShareError,
    });
  const noFiles = appDataFiles === null;
  const fEx: LP = {
    value: noFiles ? t("notBuiltYet") : undefined,
    disabled: noFiles,
  };
  const dEx: LP = { trailing: busy ? h(Spinner) : null, disabled: busy };
  const nav = (
    icon: Ic,
    tk: K,
    d:
      | "cashuTokens"
      | "advancedInspector"
      | "advancedOtaUpdates"
      | "evoluCurrentData",
    track = true,
  ) =>
    lr(t(tk), {
      icon,
      testID: `open-${d}`,
      active: track ? kind === d : undefined,
      onPress: () => push({ kind: d }),
    });
  const act = (icon: Ic, tk: K, testID: string, onPress: () => void, ex?: LP) =>
    lr(t(tk), { icon, testID, onPress, ...ex });
  const pick = () => void appDataFiles?.pickText().then(onPicked);
  const ota =
    Platform.OS !== "web"
      ? nav("Smartphone", "otaUpdates", "advancedOtaUpdates")
      : null;
  return scr(
    { kind: "advanced" },
    col(
      "$xl",
      sec(
        undefined,
        nav("Coins", "tokens", "cashuTokens"),
        act("Upload", "exportData", "advanced-export", exportAppData, fEx),
        act("Download", "importData", "advanced-import", pick, fEx),
        act(
          "BrushCleaning",
          "dedupeContacts",
          "advanced-dedupe",
          () => void dedupeContacts(),
          dEx,
        ),
        act("RotateCw", "reloadApp", "advanced-reload", lifecycle.reload),
      ),
      sec(
        undefined,
        nav("Bug", "nostrInspector", "advancedInspector"),
        ota,
        nav("Cloud", "evoluData", "evoluCurrentData", false),
      ),
    ),
  );
}

export function ChatStorageScreen() {
  const { t } = useTranslation();
  const toast = Shell.usePushToast();
  const summaries = Sync.useShardSummaries();
  const store = Sync.useLinkyStore();
  const msg = summaries.find((s) => s.scope === "messages");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const arm = useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const canForget = summaries.some(
    (s) =>
      Linksync.messageScopes.some((sc) => sc === s.scope) &&
      s.visibleOwnerIds.length >
        Linksync.keepNewest(Linksync.linkyScopes[s.scope]),
  );
  const forget = () => {
    setBusy(true);
    setFailed(false);
    void Evolu.forgetChatShards(store)
      .then(
        () => toast(t("chatStorageForgotten")),
        () => setFailed(true),
      )
      .finally(() => setBusy(false));
  };
  const keep = String(Linksync.keepNewest(Linksync.linkyScopes.messages));
  const r1 = lr(t("chatStorageTotal"), {
    testID: "chat-storage-total",
    trailing: mLbl(msg ? msg.index + 1 : t("unknown")),
  });
  const r2 = lr(t("chatStorageSubscribed"), {
    testID: "chat-storage-subscribed",
    trailing: mLbl(msg ? msg.visibleOwnerIds.length : t("unknown")),
  });
  return scr(
    { kind: "chatStorage" },
    col(
      "$lg",
      h(
        Text,
        { color: "$colorSubtle" },
        t("chatStoragePolicy").replace("{count}", keep),
      ),
      sec(undefined, r1, r2),
      cap(t("chatStorageForgetHint"), { paddingHorizontal: "$md" }),
      btn(t("chatStorageForget"), () => arm.confirm(forget), {
        testID: "chat-storage-forget",
        variant: arm.armed ? "danger" : "secondary",
        loading: busy,
        disabled: !canForget,
      }),
      failed
        ? h(Notice, { tone: "danger", title: t("chatStorageFailed") })
        : null,
    ),
  );
}

const picker = <V extends string>(
  kind: "settingsLanguage" | "settingsAppearance",
  pfx: string,
  val: V,
  opts: ReadonlyArray<readonly [V, string]>,
  onSel: (v: V) => void,
) =>
  scr(
    { kind },
    sec(
      undefined,
      ...opts.map(([v, title]) =>
        lr(title, {
          key: v,
          testID: `${pfx}-${v}`,
          selected: val === v,
          onPress: () => onSel(v),
          chevron: false,
        }),
      ),
    ),
  );
export const LanguageScreen = () => {
  const { lang, t } = useTranslation();
  return picker(
    "settingsLanguage",
    "language",
    lang,
    LANGUAGES.map((l) => [l.value, t(l.key)]),
    useSetLang(),
  );
};
export const AppearanceScreen = () => {
  const { t } = useTranslation();
  const [pref, setPref] = useAtom(Color.colorModePreferenceAtom);
  return picker(
    "settingsAppearance",
    "appearance",
    pref,
    MODES.map((o) => [o, t(Color.COLOR_MODE_PREFERENCES[o].label)]),
    setPref,
  );
};
export function UnitsScreen() {
  const { t } = useTranslation();
  const stored = useV(loadedDisplayCurrenciesAtom);
  return scr(
    { kind: "settingsUnits" },
    stored === undefined
      ? h(LoadingState, { label: t("loading") })
      : h(UnitsBody, { stored }),
  );
}
function UnitsBody({ stored }: { stored: Disp.DisplayCurrency[] }) {
  const { lang, t } = useTranslation();
  const s = DevSet.useDisplaySettings();
  const [shown, setShown] = useSynced(stored, s.setAllowedDisplayCurrencies);
  const allowed = shown ?? stored;
  const toggle = (c: Disp.DisplayCurrency) => {
    const next = toggleDisplayCurrency([...allowed], c);
    if (next.join() !== allowed.join()) setShown(next);
  };
  const rows = Disp.DISPLAY_CURRENCIES.map((c) => {
    const on = allowed.includes(c);
    const raw = Disp.getDisplayUnitLabel(c, lang);
    const lbl = c === "hidden" ? `${t("unitHidden")} (${raw})` : raw;
    const title = h(
      Row,
      { gap: "$sm" },
      h(Text, null, lbl),
      s.displayCurrency === c
        ? h(Pill, { size: "sm", label: t("unitCurrent") })
        : null,
    );
    return lr(title, {
      key: c,
      testID: `unit-${c}`,
      trailing: sw(
        `${t("unit")} ${lbl}`,
        on,
        () => toggle(c),
        on && allowed.length <= 1,
      ),
    });
  });
  const dec = lr(t("decimalInput"), {
    testID: "unit-decimal-input",
    trailing: sw(
      t("decimalInput"),
      s.decimalAmountInputEnabled,
      s.toggleDecimalAmountInput,
    ),
  });
  return col(
    "$lg",
    col(
      "$sm",
      sec(undefined, ...rows),
      cap(t("unitManageInfo"), { paddingHorizontal: "$md" }),
    ),
    sec(undefined, dec),
  );
}

export function SupportScreen() {
  const ref = UI.useTourTarget("support-submit");
  const { t } = useTranslation();
  const displayAmounts = useDisplayAmounts();
  const toast = Shell.usePushToast();
  const { push } = Nav.useNavigate();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const walletBusy = useV(walletOpRunningAtom);
  const { createRecurringPayment } = useRecurringPaymentsActions(
    useV(platformAtom).config.mainMintUrl,
  );
  const setPayAmount = useAtomSet(CP.payAmountAtom);
  const setIntent = useAtomSet(CP.contactPaymentIntentAtom);
  const setSupported = useAtomSet(contactsOnboardingHasSupportedAtom);
  const [cadence, setCadence] = React.useState<Cadence>("month");
  const [amount, setAmount] = React.useState("10000");
  const [saving, setSaving] = React.useState(false);
  const input = useAmountInputKeypad({
    amount,
    displayAmounts,
    onAmountChange: setAmount,
    readClipboardText,
  });
  const sat = Number.parseInt(amount.trim(), 10);
  const recAmount = recurringAmountFromInput({
    amountSat: amount,
    displayCurrency: displayAmounts.displayCurrency,
    displayValue: input.inputDisplayValue,
    fiatRates: displayAmounts.fiatRates,
  });
  const once = cadence === "once";
  const canSubmit =
    Number.isFinite(sat) &&
    sat > 0 &&
    (once || recAmount !== null) &&
    !walletBusy;
  const submitFor = async (contactId: Linksync.ContactId) => {
    if (once) {
      setPayAmount(String(sat));
      setIntent("pay");
      return push({ kind: "contactPay", id: contactId });
    }
    if (recAmount === null) return;
    setSaving(true);
    const saved = await createRecurringPayment({
      amount: recAmount,
      contactId,
      firstDueAtSec: nextFullHourSec(nowSeconds()),
      interval: { unit: cadence, count: 1 },
      note: null,
    }).finally(() => setSaving(false));
    if (!saved) return;
    setSupported(true);
    toast(t("supportThanks"));
    Nav.openTab("wallet", tabsAtBottom);
  };
  const { run: submit, pending } = useEnsureLinky((id) => void submitFor(id));
  const waiting = saving || pending;
  const freq = t("supportFrequencyLabel");
  const seg = (
    <SegmentedControl
      accessibilityLabel={freq}
      value={cadence}
      options={CADENCES.map(([value, key]) => ({ value, label: t(key) }))}
      onValueChange={setCadence}
    />
  );
  const kp = h(AmountKeypad, {
    amount,
    input,
    below: once
      ? null
      : cap(t("supportRecurringHint"), { textAlign: "center" }),
  });
  const go = h(
    Button,
    {
      icon: once ? "HeartHandshake" : "Repeat",
      loading: waiting,
      disabled: !canSubmit || waiting,
      onPress: submit,
      testID: "support-submit",
      ref,
    },
    t(once ? "supportSubmitOnce" : "supportSubmitRecurring"),
  );
  return scr(
    { kind: "settingsSupport" },
    h(
      Stack,
      { flexGrow: 1, gap: "$lg" },
      h(Text, { color: "$colorMuted" }, t("supportLinkyIntro")),
      col("$xs", h(Text, { variant: "label" }, freq), seg),
      kp,
      go,
    ),
  );
}

export function WhatsNewScreen() {
  const { lang, t } = useTranslation();
  const { config } = useV(platformAtom);
  const showAll = config.isDev || isNightlyBuild();
  const fmt = React.useMemo(
    () =>
      new Intl.DateTimeFormat(Fmt.normalizeLocale(lang), { dateStyle: "long" }),
    [lang],
  );
  const shown = RELEASES.filter(
    (r) =>
      (r.version !== null || showAll) &&
      CL.changelogNotesFor(r, lang).length > 0,
  );
  const block = (r: (typeof shown)[number]) => {
    const hdr = h(
      Row,
      { gap: "$sm", alignItems: "center" },
      h(Text, { variant: "title" }, r.version ?? t("whatsNewUnreleased")),
      r.version === config.appVersion
        ? h(Pill, { size: "sm", tone: "accent", label: t("whatsNewInstalled") })
        : null,
      h(Stack, { flex: 1 }),
      r.date ? cap(fmt.format(new Date(`${r.date}T00:00:00`))) : null,
    );
    const notes = CL.changelogNotesFor(r, lang).map((n) =>
      h(
        Row,
        { key: n, gap: "$sm", alignItems: "flex-start" },
        h(Text, { color: "$colorMuted" }, "•"),
        h(Text, { flex: 1 }, n),
      ),
    );
    return h(
      Stack,
      { key: r.version ?? "unreleased", gap: "$sm" },
      hdr,
      sec(
        undefined,
        h(Stack, { gap: "$sm", paddingVertical: "$sm" }, ...notes),
      ),
    );
  };
  return scr({ kind: "settingsWhatsNew" }, col("$xl", ...shown.map(block)));
}

function EvoluNotices() {
  const err = ES.useEvoluErrorType();
  const rel = ES.useEvoluReloadRequired();
  const { evolu, run } = Evolu.useOpenedEvolu();
  const { lifecycle } = useV(platformAtom);
  const { t } = useTranslation();
  const onPress = () => {
    if (rel) {
      reportAppLog({
        tag: "EvoluSyncRetry",
        summary: "Reloading to apply Evolu server changes",
        payload: { errorType: err, settingsChanged: true },
      });
      return lifecycle.reload();
    }
    const owners = Evolu.retryQuotaSync(evolu, run.deps.syncState.get());
    reportAppLog({
      tag: "EvoluSyncRetry",
      summary: `Requested sync retry for ${owners.length} quota-blocked owners`,
      payload: { errorType: err, settingsChanged: false, owners },
    });
  };
  const n1 = err
    ? h(Notice, {
        tone: "danger",
        title: t(
          err === "ProtocolQuotaError"
            ? "evoluQuotaExceeded"
            : "evoluSyncError",
        ),
      })
    : null;
  const n2 =
    rel || err === "ProtocolQuotaError"
      ? h(Notice, {
          tone: "accent",
          title: t(rel ? "evoluServersReloadHint" : "evoluQuotaRecoveryHint"),
          action: {
            label: t(rel ? "evoluServersReloadButton" : "evoluRetrySync"),
            onPress,
          },
        })
      : null;
  return h(React.Fragment, null, n1, n2);
}

const evSt = (s: ReturnType<typeof ES.useEvoluSettings>, url: string) =>
  Conn.evoluSyncStatus[
    deriveEvoluServerState({
      evoluHasError: s.evoluHasError,
      isOffline: s.isEvoluServerOffline(url),
      state: s.evoluServerStatusByUrl[url],
      syncOwnerId: s.syncOwnerId,
    })
  ];

export function EvoluServersScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const s = ES.useEvoluSettings();
  const counts = Object.values(s.evoluTableCounts);
  const total = counts.reduce<number | null>(
    (a, n) => (a === null || n === null ? null : a + n),
    counts.length ? 0 : null,
  );
  const visWord = t("evoluShardVisibleCount").toLowerCase();
  const urls = s.evoluServerUrls;
  const recPill = h(Pill, { size: "sm", label: t("relayRecommended") });
  const list =
    urls.length === 0
      ? h(EmptyState, { title: t("evoluServersEmpty") })
      : sec(
          undefined,
          h(
            Stack,
            { testID: "evolu-server-list", gap: "$none" },
            ...urls.map((url) => {
              const st = evSt(s, url);
              const lbl = t(st.labelKey);
              return lr(url, {
                key: url,
                testID: "open-evoluServer",
                description: s.isEvoluServerRecommended(url)
                  ? recPill
                  : undefined,
                value: lbl,
                trailing: dot(st.tone, lbl),
                onPress: () => push({ kind: "evoluServer", id: url }),
              });
            }),
          ),
        );
  const shSec = sec(
    t("evoluShards"),
    ...s.evoluShards.map((sh) =>
      lr(sh.scope, {
        key: sh.scope,
        value: `${sh.index} · ${sh.visibleOwnerIds.length} ${visWord}`,
      }),
    ),
    valRow(
      t("evoluSyncedOwners"),
      s.evoluSyncOwnerIds.length,
      "evoluSyncedOwners",
    ),
  );
  const rcSec = sec(
    t("evoluRowCounts"),
    valRow(t("evoluData"), formatEvoluRowCount(t, total), "evoluData", () =>
      push({ kind: "evoluCurrentData" }),
    ),
    valRow(
      t("evoluHistory"),
      formatEvoluRowCount(t, s.evoluHistoryCount),
      "evoluHistory",
      () => push({ kind: "evoluHistoryData" }),
    ),
    lr(t("chatStorage"), {
      icon: "MessageCircle",
      testID: "open-chat-storage",
      onPress: () => push({ kind: "chatStorage" }),
    }),
  );
  const clr = btn(t("evoluClearDatabase"), s.requestClearDatabase, {
    testID: "evolu-clear-database",
    disabled: s.evoluErrorType === "ProtocolQuotaError",
    loading: s.evoluWipeStorageIsBusy,
    variant: s.clearDatabaseArmed ? "danger" : "secondary",
  });
  return scr(
    { kind: "evoluServers" },
    col(
      "$lg",
      h(EvoluNotices),
      urls.every(s.isEvoluServerOffline)
        ? h(Notice, { tone: "accent", title: t("evoluNoBackupWarning") })
        : null,
      list,
      shSec,
      rcSec,
      clr,
    ),
    addBtn(t("evoluAddServerLabel"), "evolu-server-add", () =>
      push({ kind: "evoluServerNew" }),
    ),
  );
}

export function EvoluServerScreen() {
  const { replace } = Nav.useNavigate();
  return useEndpointDetail(
    "evoluServer",
    { kind: "evoluServers" },
    useV(EvState.evoluServersAtom).configuredUrls,
    (url) =>
      h(EvoluServerBody, {
        url,
        onRemoved: () => replace({ kind: "evoluServers" }),
      }),
  );
}

function EvoluServerBody({
  url,
  onRemoved,
}: {
  url: string;
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const s = ES.useEvoluSettings();
  const setStatus = Shell.useSetStatus();
  const arm = useArmedAction(() => setStatus(t("deleteArmedHint")));
  const st = evSt(s, url);
  const lbl = t(st.labelKey);
  const offLbl = t("evoluServerOfflineLabel");
  const remove = () => {
    s.setEvoluServerOffline(url, false);
    s.saveEvoluServerUrls(
      s.evoluServerUrls.filter((u) => u.toLowerCase() !== url.toLowerCase()),
    );
    onRemoved();
  };
  const act = s.isEvoluServerRecommended(url)
    ? mLbl(t("relayRecommendedNote"))
    : btn(t("evoluServerRemove"), () => arm.confirm(remove), {
        testID: "evolu-server-remove",
        variant: arm.armed ? "danger" : "secondary",
      });
  return col(
    "$lg",
    h(EvoluNotices),
    lr(url, { trailing: dot(st.tone, lbl) }),
    valRow(t("evoluSyncLabel"), lbl, "evoluSyncLabel"),
    lr(offLbl, {
      testID: "evoluServerOfflineLabel",
      trailing: sw(offLbl, s.isEvoluServerOffline(url), (v) =>
        s.setEvoluServerOffline(url, v),
      ),
    }),
    act,
  );
}

export function EvoluServerNewScreen() {
  const { t } = useTranslation();
  const toast = Shell.usePushToast();
  const { replace } = Nav.useNavigate();
  const s = ES.useEvoluSettings();
  const add = () => {
    const url = normalizeEvoluRelayUrl(s.newEvoluServerUrl);
    if (!url) return toast(t("evoluAddServerInvalid"));
    if (s.evoluServerUrls.some((u) => u.toLowerCase() === url.toLowerCase()))
      toast(t("evoluAddServerAlready"));
    else {
      s.saveEvoluServerUrls([...s.evoluServerUrls, url]);
      s.setNewEvoluServerUrl("");
      s.setStatus(t("evoluAddServerSaved"));
    }
    replace({ kind: "evoluServers" });
  };
  return epNew(
    "evoluServerNew",
    "evoluServerUrl",
    t("evoluAddServerLabel"),
    s.newEvoluServerUrl,
    s.setNewEvoluServerUrl,
    Boolean(normalizeEvoluRelayUrl(s.newEvoluServerUrl)),
    t("evoluAddServerButton"),
    "evolu-server",
    add,
  );
}

const useIsRecRelay = () => {
  const { config } = useV(platformAtom);
  const rec = useV(Relays.recommendedRelaysAtom);
  const nr = React.useMemo(
    () => makeNostrRelays(config.nostrRelays),
    [config.nostrRelays],
  );
  return (url: string) => nr.isRecommendedNostrRelay(url, rec);
};

export function NostrRelaysScreen() {
  const { t } = useTranslation();
  const { push } = Nav.useNavigate();
  const urls = useV(Relays.nostrRelayUrlsAtom);
  const health = RH.useRelayHealth();
  const isRec = useIsRecRelay();
  const rowOf = (url: string) => {
    const r = health.get(url);
    const st = Conn.connectionStatus[RH.relayDotState(r)];
    const det = r?.state === "unreachable" ? r.detail : null;
    const lbl = isRec(url) ? t("relayRecommended") : null;
    const description =
      lbl || det
        ? h(
            Stack,
            { gap: "$xxs" },
            lbl ? h(Pill, { size: "sm", label: lbl }) : null,
            det ? cap(det) : null,
          )
        : undefined;
    return lr(url, {
      key: url,
      testID: "open-nostrRelay",
      description,
      trailing: dot(st.tone, t(st.labelKey)),
      onPress: () => push({ kind: "nostrRelay", id: url }),
    });
  };
  const body =
    urls.length === 0
      ? h(EmptyState, { title: t("nostrRelaysEmpty") })
      : h(
          Stack,
          { gap: "$none", testID: "nostr-relay-list" },
          ...urls.map(rowOf),
        );
  return scr(
    { kind: "nostrRelays" },
    body,
    addBtn(t("addRelay"), "nostr-relay-add", () =>
      push({ kind: "nostrRelayNew" }),
    ),
  );
}

export function NostrRelayScreen() {
  return useEndpointDetail(
    "nostrRelay",
    { kind: "nostrRelays" },
    useV(Relays.nostrRelayUrlsAtom),
    (url) => h(NostrRelayBody, { url }),
  );
}

function NostrRelayBody({ url }: { url: string }) {
  const { lang, t } = useTranslation();
  const rh = RH.useRelayHealth().get(url);
  const isRec = useIsRecRelay();
  const cmds = useV(Relays.relayCommandsAtom);
  const pendingDel = useV(Relays.pendingRelayDeleteUrlAtom);
  const st = Conn.connectionStatus[RH.relayDotState(rh)];
  const lbl = t(st.labelKey);
  const last = rh?.lastPublish ?? null;
  const lastV = last
    ? `${t(last.accepted ? "relayPublishAccepted" : "relayPublishRejected")} · ${Fmt.formatTimeAgo(last.at, lang)}`
    : "";
  const act = isRec(url)
    ? mLbl(t("relayRecommendedNote"))
    : btn(t("delete"), () => cmds?.read().requestDeleteSelectedRelay(), {
        testID: "nostr-relay-delete",
        variant: pendingDel === url ? "danger" : "secondary",
      });
  return col(
    "$lg",
    lr(url, { trailing: dot(st.tone, lbl) }),
    valRow(t("relayStatusLabel"), lbl, "relayStatusLabel"),
    rh?.state === "unreachable" && rh.detail
      ? h(Notice, { tone: "danger", title: rh.detail })
      : null,
    last ? valRow(t("relayLastPublish"), lastV, "relayLastPublish") : null,
    act,
  );
}

export function NostrRelayNewScreen() {
  const { t } = useTranslation();
  const { config } = useV(platformAtom);
  const [url, setUrl] = useAtom(Relays.newRelayUrlAtom);
  const cmds = useV(Relays.relayCommandsAtom);
  const ok = React.useMemo(
    () => makeNostrRelays(config.nostrRelays).isRelayUrl(url.trim()),
    [config.nostrRelays, url],
  );
  return epNew(
    "nostrRelayNew",
    "relayUrl",
    t("relayUrl"),
    url,
    setUrl,
    ok,
    t("saveChanges"),
    "nostr-relay",
    () => cmds?.read().saveNewRelay(),
  );
}

export function EvoluCurrentDataScreen() {
  const { t } = useTranslation();
  const evolu = Evolu.useLinkyEvolu();
  const {
    evoluShards: shards,
    requestRotateShard: rotShard,
    rotatingShardScope: rot,
  } = ES.useEvoluSettings();
  const [data, setData] = React.useState<Awaited<
    ReturnType<typeof Evolu.loadEvoluCurrentData>
  > | null>(null);
  const [exp, setExp] = React.useState<Record<string, boolean>>({});
  React.useEffect(
    () => void Evolu.loadEvoluCurrentData(evolu).then(setData),
    [evolu],
  );
  const sections = React.useMemo(
    () =>
      Object.entries(data ?? {})
        .map(([n, rows]) => ({
          n,
          scope: ST.scopeOfTable(n),
          rows: ST.filterRowsToVisibleShards(n, rows, shards, readRowOwnerId),
        }))
        .filter(({ scope, rows }) => scope !== null || rows.length > 0),
    [data, shards],
  );
  const smBtn = (
    lbl: string,
    onPress: () => void,
    loading?: boolean,
    disabled?: boolean,
  ) =>
    btn(lbl, onPress, { size: "sm", variant: "secondary", loading, disabled });
  const shardCard = (sh: (typeof shards)[number]) => {
    const act = sh.rotates
      ? smBtn(
          t("evoluShardRotate").replace("{scope}", sh.scope),
          () => void rotShard(sh.scope),
          rot === sh.scope,
          rot !== null,
        )
      : mLbl(t("evoluShardFixed"));
    const head = h(
      Row,
      { justifyContent: "space-between", flexWrap: "wrap", gap: "$sm" },
      h(Text, { variant: "label", flexShrink: 1 }, sh.scope),
      act,
    );
    return h(
      Card,
      { key: sh.scope, gap: "$xs" },
      head,
      valRow(t("evoluShardIndex"), sh.index),
      valRow(t("evoluShardVisibleCount"), sh.visibleOwnerIds.length),
      lr(t("evoluShardOwner"), {
        trailing: h(DataValue, { value: sh.ownerId }),
      }),
    );
  };
  const tableSec = ({ n, scope, rows }: (typeof sections)[number]) => {
    const sh = shards.find((e) => e.scope === scope);
    const open = exp[n] === true;
    const shown = open ? rows : rows.slice(0, 2);
    const cols = colsOf(shown[0] ?? {}).map(([key]) => ({ key, label: key }));
    const tRows = shown.map((r, i) => ({
      key: String(i),
      cells: colsOf(r).map(([key, v]) =>
        h(DataValue, { key, value: formatEvoluDebugValue(n, key, v) }),
      ),
    }));
    const tbl =
      rows.length > 0
        ? h(DataTable, { accessibilityLabel: n, columns: cols, rows: tRows })
        : h(EmptyState, { title: t("evoluNoDataYet") });
    const more =
      rows.length > 2
        ? h(
            Row,
            { flexWrap: "wrap", justifyContent: "space-between" },
            mLbl(
              open
                ? t("evoluShowingAllRows")
                : t("evoluShowingPreviewRows").replace(
                    "{count}",
                    String(shown.length),
                  ),
            ),
            smBtn(
              open
                ? t("evoluHideSectionDetail")
                : t("evoluShowSectionDetail").replace(
                    "{count}",
                    String(rows.length - shown.length),
                  ),
              () => setExp((c) => ({ ...c, [n]: !open })),
            ),
          )
        : null;
    return (
      <Section key={n} title={n}>
        <Card gap="$xs">
          {valRow(t("evoluTotalRows"), rows.length)}
          {sh
            ? valRow(t("evoluShardIndex"), `${sh.scope} / ${sh.index}`)
            : null}
          {tbl}
          {more}
        </Card>
      </Section>
    );
  };
  const body =
    data === null ? (
      h(LoadingState, { label: t("loading") })
    ) : (
      <Stack gap="$lg" testID="evolu-current-data">
        <Section title={t("evoluShards")}>{shards.map(shardCard)}</Section>
        {sections.map(tableSec)}
      </Stack>
    );
  return scr({ kind: "evoluCurrentData" }, body);
}

export function EvoluHistoryDataScreen() {
  const { t } = useTranslation();
  const evolu = Evolu.useLinkyEvolu();
  const owners = Sync.useSyncOwnerIds();
  const [rows, setRows] = React.useState<Evolu.EvoluHistoryRow[] | null>(null);
  const [moreBusy, setMoreBusy] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(true);
  const [table, setTable] = React.useState<string | null>(null);
  React.useEffect(() => {
    void Evolu.loadEvoluHistoryData(evolu, 50, 0).then((f) => {
      setRows(f);
      setHasMore(f.length === 50);
    });
  }, [evolu]);
  const visible = React.useMemo(
    () => Evolu.historyRowsOfOwners(rows ?? [], owners),
    [rows, owners],
  );
  const tables = React.useMemo(
    () => [...new Set(visible.map((r) => r.table).filter(Boolean))].sort(),
    [visible],
  );
  const shown = table ? visible.filter((r) => r.table === table) : visible;
  const loadMore = () => {
    if (moreBusy || !hasMore || rows === null) return;
    setMoreBusy(true);
    void Evolu.loadEvoluHistoryData(evolu, 50, rows.length)
      .then((m) => {
        setRows([...rows, ...m]);
        setHasMore(m.length === 50);
      })
      .finally(() => setMoreBusy(false));
  };
  const cols = [
    { key: "table", label: t("evoluTable") },
    { key: "column", label: t("evoluColumn") },
    { key: "id", label: t("evoluId") },
    { key: "value", label: t("evoluValue"), span: 2 },
    { key: "timestamp", label: t("evoluTimestamp") },
  ];
  const tRows = shown.map((r, i) => ({
    key: String(i),
    cells: [
      r.table,
      r.column,
      h(DataValue, { key: "id", value: r.id, previewLength: r.id.length }),
      h(DataValue, {
        key: "value",
        value: formatEvoluDebugValue(r.table, r.column, r.value),
      }),
      r.timestamp,
    ],
  }));
  const foot = hasMore
    ? btn(t("loadMore"), loadMore, {
        alignSelf: "center",
        variant: "secondary",
        loading: moreBusy,
      })
    : rows && rows.length > 0
      ? h(
          Text,
          { textAlign: "center", color: "$colorMuted" },
          t("allRecordsLoaded"),
        )
      : null;
  const chips =
    tables.length > 0
      ? h(
          Row,
          { flexWrap: "wrap", gap: "$sm", "aria-label": t("filterByTable") },
          h(Chip, {
            label: t("all"),
            selected: table === null,
            onPress: () => setTable(null),
          }),
          ...tables.map((n) =>
            h(Chip, {
              key: n,
              label: n,
              selected: table === n,
              onPress: () => setTable(n),
            }),
          ),
        )
      : null;
  const tbl =
    shown.length > 0
      ? h(DataTable, {
          accessibilityLabel: t("evoluHistory"),
          columns: cols,
          rows: tRows,
        })
      : h(EmptyState, { title: t("evoluNoDataYet") });
  return scr(
    { kind: "evoluHistoryData" },
    rows === null
      ? h(LoadingState, { label: t("loading") })
      : h(
          Stack,
          { gap: "$lg", testID: "evolu-history-data" },
          chips,
          tbl,
          foot,
        ),
  );
}
