import * as Links from "@linky-fit/linkstr-react";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics";
import { reportAppLog } from "@linky-fit/linky-core/inspector";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/contacts";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/misc";
import type * as Plat from "@linky-fit/linky-core/platform";
import * as RCon from "@linky-fit/linky-core/react/contacts";
import * as R from "@linky-fit/linky-core/react/misc";
import * as RPro from "@linky-fit/linky-core/react/profile";
import * as RSet from "@linky-fit/linky-core/react/settings";
import * as SCon from "@linky-fit/linky-core/state/contacts";
import * as SMsg from "@linky-fit/linky-core/state/messages";
import * as SS from "@linky-fit/linky-core/state/session";
import * as SSh from "@linky-fit/linky-core/state/shell";
import * as U from "@linky-fit/linky-core/utils";
import * as UI from "@linky-fit/ui";
import * as React from "react";
import * as BId from "../beacon/identityChange";
import { MessagesSync } from "../chat/MessagesSync";
import { ListingsSync } from "../collaboration/screens";
import { useDiagnosticsState } from "../diagnostics/diagnostics";
import { useInspectorPrefs } from "../inspector/inspector";
import { LinkstrInspectorBridge } from "../inspector/InspectorScreens";
import * as Nav from "../navigation/navigate";
import * as Dev from "../platform/device";
import { linkstrStorage, withTabLock } from "../platform/storage";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";
import { RelaySync } from "../settings/screens";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";
import { useNetworkReady } from "./shellHooks";
const { useAtomValue: useV } = Links;
const memoryKv = (): Plat.KeyValuePort => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
    trySetItem: (k, v) => (m.set(k, v), true),
  };
};
function ProfileSync({ enabled }: { enabled: boolean }) {
  const { kv } = useV(SS.platformAtom);
  const currentNpub = useV(SS.currentNpubAtom);
  const p = RCon.useProfileCache();
  R.useLinkstrProfileSync({
    avatarCache: null,
    kv,
    contacts: RCon.useContacts(),
    contactsRepository: R.useContactsRepository(),
    currentNpub,
    enabled,
    routeKind: Nav.useCurrentRoute()?.kind ?? "",
    setNostrMetadataByNpub: p.setMetadataByNpub,
    setNostrPictureByNpub: p.setPictureByNpub,
    setNostrStatusByNpub: p.setStatusByNpub,
  });
  RPro.useOwnProfileFromWatch({ currentNpub, ...p.cache });
  return null;
}
export function PeopleSync() {
  const { kv, config } = useV(SS.platformAtom);
  const nsec = useV(SS.currentNsecAtom);
  const pubkey = useV(SS.currentPubkeyAtom);
  const fetchRelays = useV(SMsg.nostrRelayUrlsAtom);
  const inboxCursors = R.useInboxCursorsRepository();
  const setConfig = Links.useAtomSet(Links.linkstrConfigAtom);
  const inspector = useInspectorPrefs().emitting || diagnosticsEnabled();
  const hydrated = R.useAccountHydrated();
  const toAdopt = R.useSyncedNostrIdentityToAdopt(nsec ?? "");
  const net = useNetworkReady();
  const enabled = Boolean(nsec) && hydrated && !toAdopt && net.ready;
  const mem = useV(SS.evoluAtom)?.memoryOnly === true;
  const handledWraps = React.useMemo(() => (mem ? memoryKv() : kv), [kv, mem]);
  const { nostrRelays } = config;
  React.useEffect(() => {
    setConfig(
      buildLinkstrConfig({
        nsec,
        fetchRelays,
        inboxCursors,
        storage: linkstrStorage,
        nostrRelays,
        inspector,
        handledWraps,
      }),
    );
  }, [
    nostrRelays,
    handledWraps,
    inboxCursors,
    inspector,
    nsec,
    fetchRelays,
    setConfig,
  ]);
  const mute = R.useMuteListSync({ enabled, pubkey, retryKey: net.readyCount });
  RPro.useOwnLightningAddressClaimDriver(enabled);
  return (
    <>
      <ProfileSync enabled={enabled} />
      <RelaySync networkEnabled={enabled} />
      <LinkstrInspectorBridge />
      <React.Suspense fallback={null}>
        <MessagesSync
          networkEnabled={enabled}
          muteListSynced={mute.muteListSynced}
        />
      </React.Suspense>
      <React.Suspense fallback={null}>
        <ListingsSync
          networkEnabled={enabled}
          muteListSettled={mute.startSyncSettled}
        />
      </React.Suspense>
    </>
  );
}
export function MigrationsSync() {
  const { kv } = useV(SS.platformAtom);
  const { t } = R.useTranslation();
  const hydrated = R.useAccountHydrated();
  const appOwnerId = Links.useAtomSuspense(SS.appOwnerIdAtom).value;
  const chatWrites = Links.useAtomSuspense(SMsg.chatWritesAtom).value;
  RSet.useConversationArchiveMigration({
    contactRows: useV(SCon.contactRowsAtom),
    contactsRepository: R.useContactsRepository(),
    conversationRows: useV(SCon.conversationRowsAtom),
    hydrated,
  });
  RSet.useUnknownSenderOverlayMigration({
    appOwnerId,
    hydrated,
    kv,
    unknownSenders: R.useUnknownSendersRepository(),
  });
  RSet.useLegacyLocalMessagesImport({
    chatWrites,
    hydrated,
    kv,
    loadedMessageRows: useV(SMsg.messageRowsAtom),
    nostrMessagesLocal: useV(SMsg.localMessagesAtom),
  });
  RSet.useOfflinePaymentQueueDrain({
    appOwnerId,
    failedNotice: `${t("payFailed")}: ${t("payNetworkError")}`,
    hydrated,
    kv,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    withTabLock,
  });
  return null;
}
const lanePlatform = (p: Plat.PlatformPorts): RSet.LaneMigrationPlatform => ({
  keyValueStore: p.wallet.keyValueStore,
  kv: p.kv,
  readSlip39Seed: async () => {
    const s = await p.secrets.read(U.NOSTR_SLIP39_SEED_STORAGE_KEY);
    return s._tag === "Found" ? s.value : null;
  },
});
function MigratingScreen() {
  const { t } = R.useTranslation();
  return (
    <UI.Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <UI.LoadingState label={t("migratingDataTitle")} />
      <UI.Text color="$colorMuted" textAlign="center">
        {t("migratingDataBody")}
      </UI.Text>
    </UI.Screen>
  );
}
function LaneGateInner({ children }: { children: React.ReactNode }) {
  const p = useV(SS.platformAtom);
  const migrating = RSet.useLaneToShardMigration(
    React.useMemo(() => lanePlatform(p), [p]),
  );
  useDiagnosticsState("ui.laneMigrationGate", { migrating });
  return migrating ? <MigratingScreen /> : children;
}
export function LaneMigrationGate({
  children,
}: {
  readonly children: React.ReactNode;
}) {
  return (
    <React.Suspense fallback={<MigratingScreen />}>
      <LaneGateInner>{children}</LaneGateInner>
    </React.Suspense>
  );
}
export function SyncedIdentityAdoption() {
  const { secrets, kv, lifecycle } = useV(SS.platformAtom);
  const nsec = SS.sessionSecrets(useV(SS.sessionAtom))?.nsec ?? "";
  const id = R.useSyncedNostrIdentityToAdopt(nsec);
  const ownSwitch = useV(finishedIdentitySwitchAtom);
  const tried = React.useRef(false);
  React.useEffect(() => {
    if (!id || ownSwitch || tried.current) return;
    tried.current = true;
    void BId.stopBeaconBeforeIdentityChange(kv).then(async (ok) => {
      if (ok && !(await adoptSyncedIdentity({ secrets, kv, lifecycle }, id)))
        BId.identityChangeAbandoned();
    });
  }, [id, kv, lifecycle, ownSwitch, secrets]);
  return null;
}
function PaidBanner({ overlay }: { overlay: SSh.PaidOverlay }) {
  const { t } = R.useTranslation();
  const { dismissPaid } = useV(SSh.paidOverlayCommandsAtom);
  const { displayCurrency, lang } = useV(SSh.displayPrefsAtom);
  const fiatRates = useV(SSh.fiatRatesAtom);
  const pics = useV(SCon.profileCacheAtom).pictureByNpub;
  const contacts = useV(SCon.contactsAtom);
  const { details, phase, title } = overlay;
  const contact = details?.contact ?? null;
  const npub = contact?.npub ?? null;
  const name =
    (npub ? contacts.find((s) => s.npub === npub)?.name : null) ??
    contact?.name;
  const dir = details?.direction ?? null;
  const sat = details?.amountSat;
  const amt = sat
    ? U.formatDisplayAmountParts(sat, { displayCurrency, fiatRates, lang })
    : null;
  const headline =
    phase === "sending"
      ? t("paidHeadlineSending")
      : !dir
        ? (title ?? t("paid"))
        : t(dir === "out" ? "paidHeadlineSent" : "paidHeadlineReceived");
  return (
    <UI.PaymentBanner
      title={headline}
      amount={amt ? `${amt.approxPrefix}${amt.amountText}` : undefined}
      unit={amt?.unitLabel}
      avatar={
        contact
          ? {
              name: name ?? "",
              uri: contactPictureUrl(npub, pics) ?? undefined,
            }
          : undefined
      }
      direction={dir ?? undefined}
      pending={phase === "sending"}
      onDismiss={dismissPaid}
    />
  );
}
export function PaidOverlayHost() {
  const overlay = useV(SSh.paidOverlayAtom);
  return overlay ? <PaidBanner key={overlay.id} overlay={overlay} /> : null;
}
export function ToastHost() {
  R.useStatusToasts();
  const toasts = useV(SSh.toastsAtom);
  const { dismissToast } = useV(SSh.toastCommandsAtom);
  if (!toasts.length) return null;
  const press = (id: string, run: () => void) => () => (
    dismissToast(id),
    run()
  );
  return (
    <UI.ToastStack>
      {toasts.map(({ actions, id, message, onClick }) =>
        actions ? (
          <UI.Toast
            key={id}
            title={message}
            actions={actions.map((a) => ({
              label: a.label,
              onPress: press(id, a.onClick),
            }))}
          />
        ) : onClick ? (
          <UI.Toast key={id} title={message} onPress={press(id, onClick)} />
        ) : (
          <UI.Toast key={id} title={message} />
        ),
      )}
    </UI.ToastStack>
  );
}
export function TiltShareWatcher() {
  const readRoute = Nav.useReadCurrentRoute();
  const showQrOnTilt = useV(SSh.showProfileQrOnTiltAtom);
  const scanIsOpen = useV(SSh.scanIsOpenAtom);
  const motionAllowed = Dev.useMotionSensorsAllowed();
  const enabled = showQrOnTilt && !scanIsOpen && motionAllowed;
  const setOpen = Links.useAtomSet(SSh.profileShareOverlayOpenAtom);
  R.useTopDownTilt({
    enabled,
    subscribeGravityY: Dev.subscribeGravityY,
    onChange: (topDown) => {
      setOpen(topDown);
      if (topDown)
        reportAppLog({
          tag: "profileShare.tiltOpened",
          summary: "Phone flipped top-down: showing the contact card",
          payload: { route: readRoute()?.kind ?? "" },
        });
    },
  });
  return null;
}
