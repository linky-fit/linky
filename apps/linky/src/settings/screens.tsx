import * as Linksync from "@linky-fit/linksync";
import { normalizeEvoluRelayUrl } from "@linky-fit/linksync/evolu";
import * as LR from "@linky-fit/linkstr-react";
import type { I18nKey as K } from "@linky-fit/linky-core/i18n/index";
import {
  LANGUAGES,
  LANGUAGE_LABEL_KEYS,
} from "@linky-fit/linky-core/i18n/languageLabels";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import * as LMig from "@linky-fit/linky-core/lib/migrations";
import * as LMisc from "@linky-fit/linky-core/lib/misc";
import * as LWal from "@linky-fit/linky-core/lib/wallet";
import { usePassOnListings } from "@linky-fit/linky-core/react/collaboration";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import * as RMisc from "@linky-fit/linky-core/react/misc";
import { useOwnAddressClaimStore } from "@linky-fit/linky-core/react/profile";
import * as RSet from "@linky-fit/linky-core/react/settings";
import * as RWal from "@linky-fit/linky-core/react/wallet";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as SMsg from "@linky-fit/linky-core/state/messages";
import * as SSes from "@linky-fit/linky-core/state/session";
import { loadedDisplayCurrenciesAtom } from "@linky-fit/linky-core/state/shell";
import * as SWal from "@linky-fit/linky-core/state/wallet";
import * as U from "@linky-fit/linky-core/utils";
import type { RecurringIntervalUnit } from "@linky-fit/recurring-payment";
import * as UI from "@linky-fit/ui";
import { Effect } from "effect";
import Constants from "expo-constants";
import { Redirect } from "expo-router";
import * as React from "react";
import { Platform } from "react-native";
import * as Color from "../colorMode";
import { readClipboardText } from "../contacts/helpers";
import { AppScreen } from "../navigation/AppScreen";
import * as Nav from "../navigation/navigate";
import { isNightlyBuild, versionLabel } from "../platform/buildInfo";
import * as Dev from "../platform/device";
import { appDataFiles, isCancelledShareError } from "../platform/files";
import { requestPersistentStorage } from "../platform/storage";
import * as Push from "../push/pushPlatform";
import { useNetworkReady } from "../shell/shellHooks";
import { signOut } from "../signOut";
import { useLinkshuCommands } from "../wallet/hooks";
import { AmountKeypad } from "../wallet/screens";
const h = React.createElement;
const { useAtom, useAtomSet, useAtomValue: useV } = LR;
type N = React.ReactNode;
type Ic = UI.IconName;
type LP = Partial<UI.ListRowProps>;
type BP = UI.ButtonProps;
type Cadence = "once" | Extract<RecurringIntervalUnit, "week" | "month">;
const same = (u: string) => u;
const k = <T extends string>(kind: T) => ({ kind });
const colsOf = (r: Record<string, U.JsonValue>) =>
  Object.entries(r).filter(([c]) => c !== "createdAt");
const EVOLU_P = new Set<Nav.DestinationKind>([
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
  "evoluCurrentData",
  "evoluHistoryData",
]);
const PROBE_P = new Set<Nav.DestinationKind>([
  "settings",
  "advanced",
  "evoluServers",
  "evoluServer",
  "evoluServerNew",
]);
const OPENS: Partial<Record<Nav.DestinationKind, string>> = {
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
const RELEASES = LMisc.parseChangelog(typeof rawCl === "string" ? rawCl : "");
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
const scr = (route: Nav.Route, children: N, trailing?: N) =>
  h(AppScreen, { route, trailing }, children);
const col = (
  gap: "$xxs" | "$xs" | "$sm" | "$lg" | "$xl" | "$none",
  ...c: N[]
) => h(UI.Stack, { gap }, ...c);
const row = (p: React.ComponentProps<typeof UI.Row>, ...c: N[]) =>
  h(UI.Row, p, ...c);
const sec = (title: string | undefined, ...c: N[]) =>
  h(UI.Section, { grouped: true, title }, ...c);
const lr = (title: N, p?: LP & { key?: string }) =>
  h(UI.ListRow, { title, ...p });
const valRow = (
  title: string,
  value: string | number,
  testID?: string,
  onPress?: () => void,
) => lr(title, { value, testID, onPress });
const btn = (label: string, onPress: () => void, p?: BP) =>
  h(UI.Button, { onPress, ...p }, label);
const cap = (c: N, p?: React.ComponentProps<typeof UI.Text>) =>
  h(UI.Text, { variant: "caption", color: "$colorMuted", ...p }, c);
const mLbl = (c: N) =>
  h(UI.Text, { variant: "label", color: "$colorMuted" }, c);
const pill = (
  label: string,
  tone?: React.ComponentProps<typeof UI.Pill>["tone"],
) => h(UI.Pill, { size: "sm", label, ...(tone ? { tone } : {}) });
const notice = (
  tone: "danger" | "accent",
  title: string,
  action?: { label: string; onPress: () => void },
) => h(UI.Notice, { tone, title, ...(action ? { action } : {}) });
const loading = (label: string) => h(UI.LoadingState, { label });
const empty = (title: string) => h(UI.EmptyState, { title });
function useSynced<A>(
  stored: A | undefined,
  write: (v: A) => Promise<LMisc.WriteOutcome>,
): readonly [A | undefined, (v: A) => void] {
  const toast = RMisc.usePushToast();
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
  const linky = RCon.useLinkyContact();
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
  fallback: Nav.Route,
  urls: ReadonlyArray<string>,
  render: (url: string) => N,
) {
  const { t } = RMisc.useTranslation();
  const route = Nav.useRoute(kind);
  const item = Nav.useRouteItem(kind, "id", urls, same);
  const [found, setFound] = React.useState(false);
  if (item._tag === "Found" && !found) setFound(true);
  if (found && item._tag === "NotFound") return null;
  if (route === null || item._tag === "NotFound") {
    const href = Nav.routePath((route && Nav.upOf(route)) ?? fallback);
    return h(Redirect, { href });
  }
  return scr(
    route,
    item._tag === "Loading" ? loading(t("loading")) : render(item.value),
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
  const { lang } = RMisc.useTranslation();
  React.useEffect(() => Dev.showAppLanguage(lang), [lang]);
  return null;
}
export function SettingsSync() {
  RSet.useDisplayCurrencyGuard();
  RSet.useAppPreferences();
  return null;
}
export function EvoluSync() {
  const { t } = RMisc.useTranslation();
  const toast = RMisc.usePushToast();
  const { kv, lifecycle } = useV(SSes.platformAtom);
  const { evolu, memoryOnly } = RSet.useOpenedEvolu();
  const kind = Nav.useCurrentRoute()?.kind;
  const { wide } = UI.useMedia();
  const net = useNetworkReady();
  const err = RSet.useEvoluLastError({ logToConsole: true });
  const [busy, setBusy] = useAtom(SSes.evoluWipeBusyAtom);
  const probe =
    kind !== undefined &&
    (PROBE_P.has(kind) || (wide && Nav.routes[kind].section === "settings"));
  RSet.useEvoluServerProbes({ enabled: probe, canRunNetworkWork: net.ready });
  const inEv = kind !== undefined && EVOLU_P.has(kind);
  RSet.useEvoluDatabaseInfoState({ enabled: inEv });
  React.useEffect(() => requestPersistentStorage(), []);
  const wipeEvoluStorage = React.useCallback(async () => {
    if (err?.type === "ProtocolQuotaError")
      return toast(t("evoluQuotaRecoveryHint"));
    if (busy) return;
    setBusy(true);
    if (memoryOnly || LMig.writePendingEvoluWipe(kv, evolu.appOwner.id))
      return lifecycle.reload();
    setBusy(false);
    toast(t("evoluWipeStorageFailed"));
  }, [evolu, kv, err, lifecycle, memoryOnly, toast, setBusy, t, busy]);
  RMisc.useProvideOwnerCommands(SSes.evoluStorageCommandsAtom, {
    wipeEvoluStorage,
  });
  return null;
}
export function RelaySync(p: { networkEnabled: boolean }) {
  const { t } = RMisc.useTranslation();
  const setStatus = RMisc.useSetStatus();
  const { config } = useV(SSes.platformAtom);
  const urls = useV(SMsg.nostrRelayUrlsAtom);
  const salt = useV(Nav.deviceSaltAtom);
  const route = Nav.useCurrentRoute();
  const { replace } = Nav.useNavigate();
  const nav = React.useRef({ route, replace });
  React.useEffect(() => {
    nav.current = { route, replace };
  }, [route, replace]);
  const openRelays = React.useCallback(() => {
    const rk = nav.current.route?.kind;
    if (rk === "nostrRelay" || rk === "nostrRelayNew")
      nav.current.replace({ kind: "nostrRelays" });
  }, []);
  const selectedRelayUrl =
    route?.kind === "nostrRelay"
      ? (urls.find(
          (u) => Nav.paramId("nostrRelay", "id", u, salt) === route.id,
        ) ?? null)
      : null;
  const usesEnvRelays =
    config.nostrRelays.pinnedRelays.length > 0 ||
    config.evoluRelayDefaults.length > 0;
  RSet.useRelayDomain({
    currentNpub: useV(SSes.currentNpubAtom),
    currentNsec: useV(SSes.currentNsecAtom),
    networkEnabled: p.networkEnabled,
    selectedRelayUrl,
    openRelays,
    usesEnvRelays,
    setStatus,
    t,
  });
  return null;
}
function ConnCount(p: { n: number; total: number; state: U.ConnectionState }) {
  const { t } = RMisc.useTranslation();
  const st = U.connectionStatus[p.state];
  const txt = h(
    UI.Text,
    {
      variant: "label",
      fontWeight: "$regular",
      color: "$colorMuted",
      numberOfLines: 1,
    },
    `${p.n}/${p.total}`,
  );
  return row({ gap: "$sm" }, txt, dot(st.tone, t(st.labelKey)));
}
function NostrStatus() {
  const urls = useV(SMsg.nostrRelayUrlsAtom);
  const rh = RSet.useRelayHealth();
  return h(ConnCount, {
    n: RSet.countConnectedRelays(urls, rh),
    total: urls.length,
    state: RSet.overallRelayStatus(urls, rh),
  });
}
function SignOutRow(p: {
  evoluConnected: boolean;
  onBackUp: (() => void) | null;
}) {
  const { t } = RMisc.useTranslation();
  const toast = RMisc.usePushToast();
  const reg = React.useContext(LR.RegistryContext);
  const [open, setOpen] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const { kv } = useV(SSes.platformAtom);
  const npub = useV(SSes.currentNpubAtom);
  const active = useOwnAddressClaimStore().claim;
  const [others, setOthers] = React.useState<
    ReadonlyArray<{ npub: string; claim: SCon.PendingOwnAddressClaim }>
  >([]);
  const nudge = useAtomSet(SCon.ownAddressClaimNudgeAtom);
  const claims = [
    ...(active && npub ? [{ npub, claim: active }] : []),
    ...others,
  ];
  const openDlg = () => {
    setOthers(
      SCon.readAllPendingOwnAddressClaims(kv).filter((c) => c.npub !== npub),
    );
    setOpen(true);
  };
  const runOut = () => {
    setOpen(false);
    setBusy(true);
    signOut(reg).catch((c: unknown) => {
      setBusy(false);
      toast(`${t("errorPrefix")}: ${U.getUnknownErrorMessage(c, "unknown")}`);
    });
  };
  const desc = [
    ...claims.map((c) =>
      t("logoutPendingAddressClaim")
        .replace("{address}", c.claim.lightningAddress)
        .replace("{identity}", U.formatShortNpub(c.npub)),
    ),
    t(p.evoluConnected ? "logoutConfirmBody" : "logoutConfirmUnsyncedBody"),
  ].join("\n\n");
  const close = () => setOpen(false);
  const backUp = () => {
    close();
    p.onBackUp?.();
  };
  const B = (
    key: K,
    on: () => void,
    variant: "danger" | "secondary" = "secondary",
    icon?: Ic,
    testID?: string,
  ) => btn(t(key), on, { variant, icon, testID });
  const retry = () => nudge((c) => c + 1);
  const actions = h(
    React.Fragment,
    null,
    B("logoutConfirmBackedUp", runOut, "danger", "LogOut", "logout-confirm"),
    active
      ? B(
          "profileReadRetry",
          retry,
          "secondary",
          "RefreshCcw",
          "logout-retry-address-claim",
        )
      : null,
    p.onBackUp
      ? B("logoutConfirmBackUpFirst", backUp, "secondary", "ShieldCheck")
      : null,
    B("back", close),
  );
  return h(
    React.Fragment,
    null,
    lr(t("logout"), {
      icon: "LogOut",
      testID: "logout",
      trailing: busy ? h(UI.Spinner) : null,
      disabled: busy,
      onPress: openDlg,
    }),
    h(UI.Dialog, {
      open,
      onOpenChange: setOpen,
      title: t("logoutConfirmTitle"),
      description: desc,
      actions,
    }),
  );
}
export function SettingsHome(p: { readonly inPane?: boolean }) {
  return p.inPane ? h(PaneSettings) : h(SettingsBody, { rk: undefined });
}
const PaneSettings = () => h(SettingsBody, { rk: Nav.useCurrentRoute()?.kind });
function SettingsBody({ rk }: { rk: Nav.DestinationKind | undefined }) {
  const { lang, t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const { config: cfg } = useV(SSes.platformAtom);
  const nsec = useV(SSes.currentNsecAtom);
  const notif = Push.useNotificationsSwitch();
  const seed = SSes.sessionSecrets(useV(SSes.sessionAtom))?.slip39Seed ?? null;
  const cm = useV(Color.colorModePreferenceAtom);
  const rm = useV(SWal.receiveMethodAtom);
  const autoPay = useV(SWal.lightningInvoiceAutoPayLimitAtom);
  const [cashu, setCashu] = useAtom(SWal.payWithCashuEnabledAtom);
  const { displayCurrency: cur, formatDisplayedAmountParts } =
    RMisc.useDisplayAmounts();
  const mint = RWal.useDefaultMintDisplay();
  const { sendReadReceiptsEnabled: sr, toggleSendReadReceipts: tsr } =
    RSet.useSeenReceiptsSetting();
  const { showProfileQrOnTiltEnabled: ti, toggleShowProfileQrOnTilt: tti } =
    RSet.useTiltSetting(Dev.requestDeviceMotionPermission);
  const sp = RMisc.useLoadedSetting("passOnListings");
  const [po, setPo] = useSynced(
    sp === undefined ? undefined : (sp ?? true),
    usePassOnListings().setPassOnListings,
  );
  const st = RMisc.useLoadedSetting("allowTestMints");
  const defTm = LWal.allowTestMintsByDefault(cfg.isDev, cfg.mainMintUrl);
  const [tm, setTm] = useSynced(
    st === undefined ? undefined : (st ?? defTm),
    RWal.useAllowTestMints().setAllowTestMints,
  );
  const openFb = useEnsureLinky(
    React.useCallback((id) => push({ kind: "chat", id }), [push]),
  ).run;
  const ev = RSet.useEvoluStatusSummary();
  const L = (
    d: Nav.Destination,
    icon: Ic,
    title: string,
    extra?: string | LP,
  ) => {
    const o: LP = typeof extra === "string" ? { value: extra } : (extra ?? {});
    const opens = OPENS[d.kind]?.split(" ") ?? [d.kind];
    return lr(title, {
      icon,
      active: rk !== undefined && opens.includes(rk),
      testID: o.testID ?? `open-${d.kind}`,
      onPress: () => push(d),
      ...o,
    });
  };
  const LK = (d: Nav.Destination, ic: Ic, key: K, ex?: string | LP) =>
    L(d, ic, t(key), ex);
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
      trailing: val === undefined ? h(UI.Spinner) : sw(t(key), val, on, dis),
    });
  const langV = t(LANGUAGE_LABEL_KEYS[lang]);
  const cmV = t(Color.COLOR_MODE_PREFERENCES[cm].label);
  const unitV =
    cur === "hidden" ? t("unitHidden") : U.getDisplayUnitLabel(cur, lang);
  const rmV = t(U.RECEIVE_METHOD_LABEL_KEYS[rm]);
  const ap = formatDisplayedAmountParts(autoPay);
  const apV = `${ap.approxPrefix}${ap.amountText} ${ap.unitLabel}`;
  const setNotif = (v: boolean) => void notif?.setEnabled(v);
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
          setNotif,
          "notifications",
          !nsec || notif.isBusy,
        );
  const evTrail = h(ConnCount, {
    n: ev.evoluConnectedServerCount,
    total: ev.evoluServerUrls.length,
    state: ev.evoluOverallStatus,
  });
  const supIcon = h(UI.Icon, {
    name: "HeartHandshake",
    size: "sm",
    color: "$accentText",
  });
  const supTitle = h(
    UI.Text,
    { bold: true, color: "$accentText" },
    t("supportLinky"),
  );
  const backUp = seed?.trim() ? () => push(k("settingsMasterKeys")) : null;
  const tilt = () => void tti();
  return col(
    "$xl",
    sec(
      t("settingsGeneral"),
      LK(k("settingsLanguage"), "Languages", "language", langV),
      LK(k("settingsAppearance"), "Palette", "appearance", cmV),
      LK(k("settingsUnits"), "Bitcoin", "unit", unitV),
      notifRow,
      T("CheckCheck", "sendReadReceipts", sr, tsr, "read-receipts"),
      T("Share2", "passOnListings", po, setPo, "pass-on-listings"),
      LK(k("settingsBlocked"), "Ban", "blocked", {
        testID: "settings-blocked",
      }),
      Dev.supportsDeviceMotion()
        ? T("Smartphone", "showProfileQrOnTilt", ti, tilt, "tilt")
        : null,
    ),
    sec(
      t("settingsAbout"),
      LK(k("settingsTutorial"), "Compass", "tutorial"),
      lr(t("feedback"), {
        icon: "MessageCircle",
        testID: "settings-feedback",
        onPress: openFb,
      }),
      lr(supTitle, {
        leading: supIcon,
        testID: "open-support-linky",
        tourTarget: "open-support-linky",
        active: rk === "settingsSupport",
        onPress: () => push(k("settingsSupport")),
      }),
      LK(k("settingsWhatsNew"), "Newspaper", "whatsNew", cfg.appVersion),
    ),
    sec(
      t("settingsPayments"),
      LK(k("settingsReceiveMethod"), "QrCode", "receiveMethod", rmV),
      T("Bean", "preferCashu", cashu, setCashu, "prefer-cashu"),
      LK(k("advancedAutoPayLimit"), "Zap", "lightningInvoiceAutoPayLimit", apV),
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
      LK(k("settingsMasterKeys"), "ShieldCheck", "masterKeys", {
        disabled: !seed?.trim(),
        tourTarget: "open-master-keys",
      }),
      LK(k("settingsNostrIdentity"), "KeyRound", "nostrIdentity", {
        disabled: !nsec?.trim(),
      }),
      h(SignOutRow, {
        evoluConnected: ev.evoluOverallStatus === "connected",
        onBackUp: backUp,
      }),
    ),
    sec(undefined, LK(k("advanced"), "Bug", "settingsAdvanced")),
    cap(versionLabel(cfg.appVersion), {
      textAlign: "center",
      paddingTop: "$lg",
    }),
  );
}
export function AdvancedScreen() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const kind = Nav.useCurrentRoute()?.kind;
  const { lifecycle } = useV(SSes.platformAtom);
  const { dedupeContacts, dedupeContactsIsBusy: busy } =
    RCon.useDedupeContacts();
  const { allProofs } = RMisc.useWalletRepository();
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
    RSet.useAppDataTransfer({
      cashuOperations: RWal.useWalletInventory().operations,
      loadCashuProofs,
      contacts: useV(SCon.contactsAtom),
      contactsRepository: RMisc.useContactsRepository(),
      currentNpub: useV(SSes.currentNpubAtom),
      importCashuLegacyRows: lc?.importLegacyRows ?? null,
      importCashuOperation: lc?.importOperation ?? null,
      importCashuProofs: lc?.importProofs ?? null,
      pushToast: RMisc.usePushToast(),
      t,
      saveFile,
      isCancelledShareError,
    });
  const noFiles = appDataFiles === null;
  const fEx: LP = {
    value: noFiles ? t("notBuiltYet") : undefined,
    disabled: noFiles,
  };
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
  const doImp = () => void appDataFiles?.pickText().then(onPicked);
  const doDed = () => void dedupeContacts();
  const dedEx: LP = { trailing: busy ? h(UI.Spinner) : null, disabled: busy };
  return scr(
    k("advanced"),
    col(
      "$xl",
      sec(
        undefined,
        nav("Coins", "tokens", "cashuTokens"),
        act("Upload", "exportData", "advanced-export", exportAppData, fEx),
        act("Download", "importData", "advanced-import", doImp, fEx),
        act("BrushCleaning", "dedupeContacts", "advanced-dedupe", doDed, dedEx),
        act("RotateCw", "reloadApp", "advanced-reload", lifecycle.reload),
      ),
      sec(
        undefined,
        nav("Bug", "nostrInspector", "advancedInspector"),
        Platform.OS !== "web"
          ? nav("Smartphone", "otaUpdates", "advancedOtaUpdates")
          : null,
        nav("Cloud", "evoluData", "evoluCurrentData", false),
      ),
    ),
  );
}
export function ChatStorageScreen() {
  const { t } = RMisc.useTranslation();
  const toast = RMisc.usePushToast();
  const summaries = RMisc.useShardSummaries();
  const store = RMisc.useLinkyStore();
  const msg = summaries.find((s) => s.scope === "messages");
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const arm = RMisc.useArmedAction(() => toast(t("sensitiveActionArmedHint")));
  const canForget = summaries.some(
    (s) =>
      Linksync.messageScopes.some((sc) => sc === s.scope) &&
      s.visibleOwnerIds.length >
        Linksync.keepNewest(Linksync.linkyScopes[s.scope]),
  );
  const forget = () => {
    setBusy(true);
    setFailed(false);
    void RSet.forgetChatShards(store)
      .then(
        () => toast(t("chatStorageForgotten")),
        () => setFailed(true),
      )
      .finally(() => setBusy(false));
  };
  const keep = String(Linksync.keepNewest(Linksync.linkyScopes.messages));
  const pol = t("chatStoragePolicy").replace("{count}", keep);
  const tot = msg ? msg.index + 1 : t("unknown");
  const sub = msg ? msg.visibleOwnerIds.length : t("unknown");
  return scr(
    k("chatStorage"),
    col(
      "$lg",
      h(UI.Text, { color: "$colorSubtle" }, pol),
      sec(
        undefined,
        lr(t("chatStorageTotal"), {
          testID: "chat-storage-total",
          trailing: mLbl(tot),
        }),
        lr(t("chatStorageSubscribed"), {
          testID: "chat-storage-subscribed",
          trailing: mLbl(sub),
        }),
      ),
      cap(t("chatStorageForgetHint"), { paddingHorizontal: "$md" }),
      btn(t("chatStorageForget"), () => arm.confirm(forget), {
        testID: "chat-storage-forget",
        variant: arm.armed ? "danger" : "secondary",
        loading: busy,
        disabled: !canForget,
      }),
      failed ? notice("danger", t("chatStorageFailed")) : null,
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
  const { lang, t } = RMisc.useTranslation();
  return picker(
    "settingsLanguage",
    "language",
    lang,
    LANGUAGES.map((l) => [l.value, t(l.key)]),
    RMisc.useSetLang(),
  );
};
export const AppearanceScreen = () => {
  const { t } = RMisc.useTranslation();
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
  const { t } = RMisc.useTranslation();
  const stored = useV(loadedDisplayCurrenciesAtom);
  return scr(
    k("settingsUnits"),
    stored === undefined ? loading(t("loading")) : h(UnitsBody, { stored }),
  );
}
function UnitsBody({ stored }: { stored: U.DisplayCurrency[] }) {
  const { lang, t } = RMisc.useTranslation();
  const s = RSet.useDisplaySettings();
  const [shown, setShown] = useSynced(stored, s.setAllowedDisplayCurrencies);
  const allowed = shown ?? stored;
  const toggle = (c: U.DisplayCurrency) => {
    const next = LMisc.toggleDisplayCurrency([...allowed], c);
    if (next.join() !== allowed.join()) setShown(next);
  };
  const dec = t("decimalInput");
  const curPill = pill(t("unitCurrent"));
  return col(
    "$lg",
    col(
      "$sm",
      sec(
        undefined,
        ...U.DISPLAY_CURRENCIES.map((c) => {
          const on = allowed.includes(c);
          const raw = U.getDisplayUnitLabel(c, lang);
          const lbl = c === "hidden" ? `${t("unitHidden")} (${raw})` : raw;
          const title = row(
            { gap: "$sm" },
            h(UI.Text, null, lbl),
            s.displayCurrency === c ? curPill : null,
          );
          const ctrl = sw(
            `${t("unit")} ${lbl}`,
            on,
            () => toggle(c),
            on && allowed.length <= 1,
          );
          return lr(title, { key: c, testID: `unit-${c}`, trailing: ctrl });
        }),
      ),
      cap(t("unitManageInfo"), { paddingHorizontal: "$md" }),
    ),
    sec(
      undefined,
      lr(dec, {
        testID: "unit-decimal-input",
        trailing: sw(
          dec,
          s.decimalAmountInputEnabled,
          s.toggleDecimalAmountInput,
        ),
      }),
    ),
  );
}
export function SupportScreen() {
  const ref = UI.useTourTarget("support-submit");
  const { t } = RMisc.useTranslation();
  const displayAmounts = RMisc.useDisplayAmounts();
  const toast = RMisc.usePushToast();
  const { push } = Nav.useNavigate();
  const tabsAtBottom = Nav.useTabsAtBottom();
  const walletBusy = useV(SWal.walletOpRunningAtom);
  const { createRecurringPayment } = RWal.useRecurringPaymentsActions(
    useV(SSes.platformAtom).config.mainMintUrl,
  );
  const setPayAmount = useAtomSet(SWal.payAmountAtom);
  const setIntent = useAtomSet(SWal.contactPaymentIntentAtom);
  const setSupported = useAtomSet(SCon.contactsOnboardingHasSupportedAtom);
  const [cadence, setCadence] = React.useState<Cadence>("month");
  const [amount, setAmount] = React.useState("10000");
  const [saving, setSaving] = React.useState(false);
  const input = RWal.useAmountInputKeypad({
    amount,
    displayAmounts,
    onAmountChange: setAmount,
    readClipboardText,
  });
  const sat = Number.parseInt(amount.trim(), 10);
  const recAmount = LWal.recurringAmountFromInput({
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
      firstDueAtSec: LWal.nextFullHourSec(U.nowSeconds()),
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
  const below = once
    ? null
    : cap(t("supportRecurringHint"), { textAlign: "center" });
  return scr(
    k("settingsSupport"),
    h(
      UI.Stack,
      { flexGrow: 1, gap: "$lg" },
      h(UI.Text, { color: "$colorMuted" }, t("supportLinkyIntro")),
      col(
        "$xs",
        h(UI.Text, { variant: "label" }, freq),
        <UI.SegmentedControl
          accessibilityLabel={freq}
          value={cadence}
          options={CADENCES.map(([value, key]) => ({ value, label: t(key) }))}
          onValueChange={setCadence}
        />,
      ),
      h(AmountKeypad, { amount, input, below }),
      btn(t(once ? "supportSubmitOnce" : "supportSubmitRecurring"), submit, {
        icon: once ? "HeartHandshake" : "Repeat",
        loading: waiting,
        disabled: !canSubmit || waiting,
        testID: "support-submit",
        ref,
      }),
    ),
  );
}
export function WhatsNewScreen() {
  const { lang, t } = RMisc.useTranslation();
  const { config } = useV(SSes.platformAtom);
  const showAll = config.isDev || isNightlyBuild();
  const fmt = React.useMemo(
    () =>
      new Intl.DateTimeFormat(U.normalizeLocale(lang), { dateStyle: "long" }),
    [lang],
  );
  const shown = RELEASES.filter(
    (r) =>
      (r.version !== null || showAll) &&
      LMisc.changelogNotesFor(r, lang).length > 0,
  );
  const instPill = pill(t("whatsNewInstalled"), "accent");
  const noteRow = (n: string) =>
    h(
      UI.Row,
      { key: n, gap: "$sm", alignItems: "flex-start" },
      h(UI.Text, { color: "$colorMuted" }, "•"),
      h(UI.Text, { flex: 1 }, n),
    );
  return scr(
    k("settingsWhatsNew"),
    col(
      "$xl",
      ...shown.map((r) => {
        const dt = r.date ? fmt.format(new Date(`${r.date}T00:00:00`)) : null;
        const head = row(
          { gap: "$sm", alignItems: "center" },
          h(
            UI.Text,
            { variant: "title" },
            r.version ?? t("whatsNewUnreleased"),
          ),
          r.version === config.appVersion ? instPill : null,
          h(UI.Stack, { flex: 1 }),
          dt ? cap(dt) : null,
        );
        const notes = h(
          UI.Stack,
          { gap: "$sm", paddingVertical: "$sm" },
          ...LMisc.changelogNotesFor(r, lang).map(noteRow),
        );
        return h(
          UI.Stack,
          { key: r.version ?? "unreleased", gap: "$sm" },
          head,
          sec(undefined, notes),
        );
      }),
    ),
  );
}
function EvoluNotices() {
  const err = RSet.useEvoluErrorType();
  const rel = RSet.useEvoluReloadRequired();
  const { evolu, run } = RSet.useOpenedEvolu();
  const { lifecycle } = useV(SSes.platformAtom);
  const { t } = RMisc.useTranslation();
  const onPress = () => {
    if (rel) {
      reportAppLog({
        tag: "EvoluSyncRetry",
        summary: "Reloading to apply Evolu server changes",
        payload: { errorType: err, settingsChanged: true },
      });
      return lifecycle.reload();
    }
    const owners = RSet.retryQuotaSync(evolu, run.deps.syncState.get());
    reportAppLog({
      tag: "EvoluSyncRetry",
      summary: `Requested sync retry for ${owners.length} quota-blocked owners`,
      payload: { errorType: err, settingsChanged: false, owners },
    });
  };
  const errT = t(
    err === "ProtocolQuotaError" ? "evoluQuotaExceeded" : "evoluSyncError",
  );
  const act = {
    label: t(rel ? "evoluServersReloadButton" : "evoluRetrySync"),
    onPress,
  };
  const recT = t(rel ? "evoluServersReloadHint" : "evoluQuotaRecoveryHint");
  return h(
    React.Fragment,
    null,
    err ? notice("danger", errT) : null,
    rel || err === "ProtocolQuotaError" ? notice("accent", recT, act) : null,
  );
}
const evSt = (s: ReturnType<typeof RSet.useEvoluSettings>, url: string) =>
  U.evoluSyncStatus[
    LMig.deriveEvoluServerState({
      evoluHasError: s.evoluHasError,
      isOffline: s.isEvoluServerOffline(url),
      state: s.evoluServerStatusByUrl[url],
      syncOwnerId: s.syncOwnerId,
    })
  ];
export function EvoluServersScreen() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const s = RSet.useEvoluSettings();
  const counts = Object.values(s.evoluTableCounts);
  const total = counts.reduce<number | null>(
    (a, n) => (a === null || n === null ? null : a + n),
    counts.length ? 0 : null,
  );
  const visWord = t("evoluShardVisibleCount").toLowerCase();
  const urls = s.evoluServerUrls;
  const recPill = pill(t("relayRecommended"));
  const fmt = (n: number | null) => U.formatEvoluRowCount(t, n);
  const serverList =
    urls.length === 0
      ? empty(t("evoluServersEmpty"))
      : sec(
          undefined,
          h(
            UI.Stack,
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
  const shardRows = s.evoluShards.map((sh) =>
    lr(sh.scope, {
      key: sh.scope,
      value: `${sh.index} · ${sh.visibleOwnerIds.length} ${visWord}`,
    }),
  );
  const openCur = () => push(k("evoluCurrentData"));
  const openHis = () => push(k("evoluHistoryData"));
  return scr(
    k("evoluServers"),
    col(
      "$lg",
      h(EvoluNotices),
      urls.every(s.isEvoluServerOffline)
        ? notice("accent", t("evoluNoBackupWarning"))
        : null,
      serverList,
      sec(
        t("evoluShards"),
        ...shardRows,
        valRow(
          t("evoluSyncedOwners"),
          s.evoluSyncOwnerIds.length,
          "evoluSyncedOwners",
        ),
      ),
      sec(
        t("evoluRowCounts"),
        valRow(t("evoluData"), fmt(total), "evoluData", openCur),
        valRow(
          t("evoluHistory"),
          fmt(s.evoluHistoryCount),
          "evoluHistory",
          openHis,
        ),
        lr(t("chatStorage"), {
          icon: "MessageCircle",
          testID: "open-chat-storage",
          onPress: () => push(k("chatStorage")),
        }),
      ),
      btn(t("evoluClearDatabase"), s.requestClearDatabase, {
        testID: "evolu-clear-database",
        disabled: s.evoluErrorType === "ProtocolQuotaError",
        loading: s.evoluWipeStorageIsBusy,
        variant: s.clearDatabaseArmed ? "danger" : "secondary",
      }),
    ),
    addBtn(t("evoluAddServerLabel"), "evolu-server-add", () =>
      push(k("evoluServerNew")),
    ),
  );
}
export function EvoluServerScreen() {
  const { replace } = Nav.useNavigate();
  const onRemoved = () => replace(k("evoluServers"));
  return useEndpointDetail(
    "evoluServer",
    k("evoluServers"),
    useV(SSes.evoluServersAtom).configuredUrls,
    (url) => h(EvoluServerBody, { url, onRemoved }),
  );
}
function EvoluServerBody(p: { url: string; onRemoved: () => void }) {
  const { url } = p;
  const { t } = RMisc.useTranslation();
  const s = RSet.useEvoluSettings();
  const setStatus = RMisc.useSetStatus();
  const arm = RMisc.useArmedAction(() => setStatus(t("deleteArmedHint")));
  const st = evSt(s, url);
  const lbl = t(st.labelKey);
  const offLbl = t("evoluServerOfflineLabel");
  const remove = () => {
    s.setEvoluServerOffline(url, false);
    s.saveEvoluServerUrls(
      s.evoluServerUrls.filter((u) => u.toLowerCase() !== url.toLowerCase()),
    );
    p.onRemoved();
  };
  const offSw = sw(offLbl, s.isEvoluServerOffline(url), (v) =>
    s.setEvoluServerOffline(url, v),
  );
  return col(
    "$lg",
    h(EvoluNotices),
    lr(url, { trailing: dot(st.tone, lbl) }),
    valRow(t("evoluSyncLabel"), lbl, "evoluSyncLabel"),
    lr(offLbl, { testID: "evoluServerOfflineLabel", trailing: offSw }),
    s.isEvoluServerRecommended(url)
      ? mLbl(t("relayRecommendedNote"))
      : btn(t("evoluServerRemove"), () => arm.confirm(remove), {
          testID: "evolu-server-remove",
          variant: arm.armed ? "danger" : "secondary",
        }),
  );
}
export function EvoluServerNewScreen() {
  const { t } = RMisc.useTranslation();
  const toast = RMisc.usePushToast();
  const { replace } = Nav.useNavigate();
  const s = RSet.useEvoluSettings();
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
    replace(k("evoluServers"));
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
  const { config } = useV(SSes.platformAtom);
  const rec = useV(SMsg.recommendedRelaysAtom);
  const nr = React.useMemo(
    () => U.makeNostrRelays(config.nostrRelays),
    [config.nostrRelays],
  );
  return (url: string) => nr.isRecommendedNostrRelay(url, rec);
};
export function NostrRelaysScreen() {
  const { t } = RMisc.useTranslation();
  const { push } = Nav.useNavigate();
  const urls = useV(SMsg.nostrRelayUrlsAtom);
  const health = RSet.useRelayHealth();
  const isRec = useIsRecRelay();
  const rowOf = (url: string) => {
    const r = health.get(url);
    const st = U.connectionStatus[RSet.relayDotState(r)];
    const det = r?.state === "unreachable" ? r.detail : null;
    const lbl = isRec(url) ? t("relayRecommended") : null;
    const desc =
      lbl || det
        ? col("$xxs", lbl ? pill(lbl) : null, det ? cap(det) : null)
        : undefined;
    return lr(url, {
      key: url,
      testID: "open-nostrRelay",
      description: desc,
      trailing: dot(st.tone, t(st.labelKey)),
      onPress: () => push({ kind: "nostrRelay", id: url }),
    });
  };
  return scr(
    k("nostrRelays"),
    urls.length === 0
      ? empty(t("nostrRelaysEmpty"))
      : h(
          UI.Stack,
          { gap: "$none", testID: "nostr-relay-list" },
          ...urls.map(rowOf),
        ),
    addBtn(t("addRelay"), "nostr-relay-add", () => push(k("nostrRelayNew"))),
  );
}
export function NostrRelayScreen() {
  return useEndpointDetail(
    "nostrRelay",
    k("nostrRelays"),
    useV(SMsg.nostrRelayUrlsAtom),
    (url) => h(NostrRelayBody, { url }),
  );
}
function NostrRelayBody({ url }: { url: string }) {
  const { lang, t } = RMisc.useTranslation();
  const rh = RSet.useRelayHealth().get(url);
  const isRec = useIsRecRelay();
  const cmds = useV(SMsg.relayCommandsAtom);
  const pendingDel = useV(SMsg.pendingRelayDeleteUrlAtom);
  const st = U.connectionStatus[RSet.relayDotState(rh)];
  const lbl = t(st.labelKey);
  const last = rh?.lastPublish ?? null;
  const lastV = last
    ? `${t(last.accepted ? "relayPublishAccepted" : "relayPublishRejected")} · ${U.formatTimeAgo(last.at, lang)}`
    : "";
  const del = () => cmds?.read().requestDeleteSelectedRelay();
  return col(
    "$lg",
    lr(url, { trailing: dot(st.tone, lbl) }),
    valRow(t("relayStatusLabel"), lbl, "relayStatusLabel"),
    rh?.state === "unreachable" && rh.detail
      ? notice("danger", rh.detail)
      : null,
    last ? valRow(t("relayLastPublish"), lastV, "relayLastPublish") : null,
    isRec(url)
      ? mLbl(t("relayRecommendedNote"))
      : btn(t("delete"), del, {
          testID: "nostr-relay-delete",
          variant: pendingDel === url ? "danger" : "secondary",
        }),
  );
}
export function NostrRelayNewScreen() {
  const { t } = RMisc.useTranslation();
  const { config } = useV(SSes.platformAtom);
  const [url, setUrl] = useAtom(SMsg.newRelayUrlAtom);
  const cmds = useV(SMsg.relayCommandsAtom);
  const ok = React.useMemo(
    () => U.makeNostrRelays(config.nostrRelays).isRelayUrl(url.trim()),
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
  const { t } = RMisc.useTranslation();
  const evolu = RSet.useLinkyEvolu();
  const {
    evoluShards: shards,
    requestRotateShard: rotShard,
    rotatingShardScope: rot,
  } = RSet.useEvoluSettings();
  const [data, setData] = React.useState<Awaited<
    ReturnType<typeof RSet.loadEvoluCurrentData>
  > | null>(null);
  const [exp, setExp] = React.useState<Record<string, boolean>>({});
  React.useEffect(
    () => void RSet.loadEvoluCurrentData(evolu).then(setData),
    [evolu],
  );
  const sections = React.useMemo(
    () =>
      Object.entries(data ?? {})
        .map(([n, rows]) => ({
          n,
          scope: LMig.scopeOfTable(n),
          rows: LMig.filterRowsToVisibleShards(
            n,
            rows,
            shards,
            LMig.readRowOwnerId,
          ),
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
    const rotLbl = t("evoluShardRotate").replace("{scope}", sh.scope);
    const act = sh.rotates
      ? smBtn(
          rotLbl,
          () => void rotShard(sh.scope),
          rot === sh.scope,
          rot !== null,
        )
      : mLbl(t("evoluShardFixed"));
    return h(
      UI.Card,
      { key: sh.scope, gap: "$xs" },
      row(
        { justifyContent: "space-between", flexWrap: "wrap", gap: "$sm" },
        h(UI.Text, { variant: "label", flexShrink: 1 }, sh.scope),
        act,
      ),
      valRow(t("evoluShardIndex"), sh.index),
      valRow(t("evoluShardVisibleCount"), sh.visibleOwnerIds.length),
      lr(t("evoluShardOwner"), {
        trailing: h(UI.DataValue, { value: sh.ownerId }),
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
        h(UI.DataValue, { key, value: U.formatEvoluDebugValue(n, key, v) }),
      ),
    }));
    const prevLbl = open
      ? t("evoluShowingAllRows")
      : t("evoluShowingPreviewRows").replace("{count}", String(shown.length));
    const moreLbl = open
      ? t("evoluHideSectionDetail")
      : t("evoluShowSectionDetail").replace(
          "{count}",
          String(rows.length - shown.length),
        );
    const toggle = () => setExp((c) => ({ ...c, [n]: !open }));
    return h(
      UI.Section,
      { key: n, title: n },
      h(
        UI.Card,
        { gap: "$xs" },
        valRow(t("evoluTotalRows"), rows.length),
        sh ? valRow(t("evoluShardIndex"), `${sh.scope} / ${sh.index}`) : null,
        rows.length > 0
          ? h(UI.DataTable, {
              accessibilityLabel: n,
              columns: cols,
              rows: tRows,
            })
          : empty(t("evoluNoDataYet")),
        rows.length > 2
          ? row(
              { flexWrap: "wrap", justifyContent: "space-between" },
              mLbl(prevLbl),
              smBtn(moreLbl, toggle),
            )
          : null,
      ),
    );
  };
  return scr(
    k("evoluCurrentData"),
    data === null
      ? loading(t("loading"))
      : h(
          UI.Stack,
          { gap: "$lg", testID: "evolu-current-data" },
          h(UI.Section, { title: t("evoluShards") }, ...shards.map(shardCard)),
          ...sections.map(tableSec),
        ),
  );
}
export function EvoluHistoryDataScreen() {
  const { t } = RMisc.useTranslation();
  const evolu = RSet.useLinkyEvolu();
  const owners = RMisc.useSyncOwnerIds();
  const [rows, setRows] = React.useState<RSet.EvoluHistoryRow[] | null>(null);
  const [moreBusy, setMoreBusy] = React.useState(false);
  const [hasMore, setHasMore] = React.useState(true);
  const [table, setTable] = React.useState<string | null>(null);
  React.useEffect(() => {
    void RSet.loadEvoluHistoryData(evolu, 50, 0).then((f) => {
      setRows(f);
      setHasMore(f.length === 50);
    });
  }, [evolu]);
  const visible = React.useMemo(
    () => RSet.historyRowsOfOwners(rows ?? [], owners),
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
    void RSet.loadEvoluHistoryData(evolu, 50, rows.length)
      .then((m) => {
        setRows([...rows, ...m]);
        setHasMore(m.length === 50);
      })
      .finally(() => setMoreBusy(false));
  };
  const chip = (label: string, val: string | null) =>
    h(UI.Chip, {
      key: val ?? "__all",
      label,
      selected: table === val,
      onPress: () => setTable(val),
    });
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
      h(UI.DataValue, { key: "id", value: r.id, previewLength: r.id.length }),
      h(UI.DataValue, {
        key: "value",
        value: U.formatEvoluDebugValue(r.table, r.column, r.value),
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
          UI.Text,
          { textAlign: "center", color: "$colorMuted" },
          t("allRecordsLoaded"),
        )
      : null;
  return scr(
    k("evoluHistoryData"),
    rows === null
      ? loading(t("loading"))
      : h(
          UI.Stack,
          { gap: "$lg", testID: "evolu-history-data" },
          tables.length > 0
            ? row(
                {
                  flexWrap: "wrap",
                  gap: "$sm",
                  "aria-label": t("filterByTable"),
                },
                chip(t("all"), null),
                ...tables.map((n) => chip(n, n)),
              )
            : null,
          shown.length > 0
            ? h(UI.DataTable, {
                accessibilityLabel: t("evoluHistory"),
                columns: cols,
                rows: tRows,
              })
            : empty(t("evoluNoDataYet")),
          foot,
        ),
  );
}
