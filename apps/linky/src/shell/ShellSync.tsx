import {
  linkstrConfigAtom,
  useAtomSet,
  useAtomSuspense,
  useAtomValue,
} from "@linky-fit/linkstr-react";
import { diagnosticsEnabled } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { reportAppLog } from "@linky-fit/linky-core/inspector/appLog";
import { contactPictureUrl } from "@linky-fit/linky-core/lib/derivedProfile";
import { buildLinkstrConfig } from "@linky-fit/linky-core/lib/linkstrConfig";
import type {
  KeyValuePort,
  PlatformPorts,
} from "@linky-fit/linky-core/platform/ports";
import { useContacts } from "@linky-fit/linky-core/react/contacts/useDisplayContacts";
import { useProfileCache } from "@linky-fit/linky-core/react/contacts/useProfileCache";
import { useConversationArchiveMigration } from "@linky-fit/linky-core/react/migrations/useConversationArchiveMigration";
import {
  useLaneToShardMigration,
  type LaneMigrationPlatform,
} from "@linky-fit/linky-core/react/migrations/useLaneToShardMigration";
import { useLegacyLocalMessagesImport } from "@linky-fit/linky-core/react/migrations/useLegacyLocalMessagesImport";
import { useOfflinePaymentQueueDrain } from "@linky-fit/linky-core/react/migrations/useOfflinePaymentQueueDrain";
import { useUnknownSenderOverlayMigration } from "@linky-fit/linky-core/react/migrations/useUnknownSenderOverlayMigration";
import { useOwnLightningAddressClaimDriver } from "@linky-fit/linky-core/react/profile/ownAddressClaim";
import { useOwnProfileFromWatch } from "@linky-fit/linky-core/react/profile/useOwnProfileFromWatch";
import { useLinkstrProfileSync } from "@linky-fit/linky-core/react/useLinkstrProfileSync";
import {
  useAccountHydrated,
  useContactsRepository,
  useInboxCursorsRepository,
  useUnknownSendersRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { useMuteListSync } from "@linky-fit/linky-core/react/useMuteListSync";
import { useStatusToasts } from "@linky-fit/linky-core/react/useStatusToasts";
import { useSyncedNostrIdentityToAdopt } from "@linky-fit/linky-core/react/useSyncedNostrIdentity";
import { useTopDownTilt } from "@linky-fit/linky-core/react/useTopDownTilt";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import { profileCacheAtom } from "@linky-fit/linky-core/state/contacts/profiles";
import {
  contactRowsAtom,
  contactsAtom,
  conversationRowsAtom,
} from "@linky-fit/linky-core/state/contacts/readModel";
import { chatWritesAtom } from "@linky-fit/linky-core/state/messages/chatWrites";
import {
  localMessagesAtom,
  messageRowsAtom,
} from "@linky-fit/linky-core/state/messages/readModel";
import { nostrRelayUrlsAtom } from "@linky-fit/linky-core/state/messages/relays";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { evoluAtom } from "@linky-fit/linky-core/state/session/evolu";
import {
  currentNpubAtom,
  currentNsecAtom,
  currentPubkeyAtom,
  sessionAtom,
  sessionSecrets,
} from "@linky-fit/linky-core/state/session/session";
import { appOwnerIdAtom } from "@linky-fit/linky-core/state/session/store";
import { showProfileQrOnTiltAtom } from "@linky-fit/linky-core/state/shell/devicePrefs";
import {
  displayPrefsAtom,
  fiatRatesAtom,
} from "@linky-fit/linky-core/state/shell/displayPrefs";
import { profileShareOverlayOpenAtom } from "@linky-fit/linky-core/state/shell/overlays";
import {
  paidOverlayAtom,
  paidOverlayCommandsAtom,
  type PaidOverlay,
} from "@linky-fit/linky-core/state/shell/paidOverlay";
import { scanIsOpenAtom } from "@linky-fit/linky-core/state/shell/scan";
import {
  toastCommandsAtom,
  toastsAtom,
} from "@linky-fit/linky-core/state/shell/toasts";
import { NOSTR_SLIP39_SEED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { formatDisplayAmountParts } from "@linky-fit/linky-core/utils/displayAmounts";
import {
  LoadingState,
  PaymentBanner,
  Screen,
  Text,
  Toast,
  ToastStack,
} from "@linky-fit/ui";
import { Suspense, useEffect, useMemo, useRef, type ReactNode } from "react";
import {
  identityChangeAbandoned,
  stopBeaconBeforeIdentityChange,
} from "../beacon/identityChange";
import { MessagesSync } from "../chat/MessagesSync";
import { ListingsSync } from "../collaboration/ListingsSync";
import { useDiagnosticsState } from "../diagnostics/useDiagnosticsState";
import { useInspectorPrefs } from "../inspector/appInspector";
import { LinkstrInspectorBridge } from "../inspector/InspectorScreens";
import { useCurrentRoute, useReadCurrentRoute } from "../navigation/navigate";
import { linkstrStorage } from "../platform/linkstrStorage";
import {
  subscribeGravityY,
  useMotionSensorsAllowed,
} from "../platform/motionSensors";
import { withTabLock } from "../platform/tabLock";
import { finishedIdentitySwitchAtom } from "../settings/identity/pendingIdentitySync";
import { RelaySync } from "../settings/RelaySync";
import { adoptSyncedIdentity } from "./adoptSyncedIdentity";
import { useNetworkReady } from "./useNetworkReady";

const memoryKv = (): KeyValuePort => {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    keys: () => [...m.keys()],
    trySetItem: (k, v) => {
      m.set(k, v);
      return true;
    },
  };
};

function ProfileSync({ enabled }: { readonly enabled: boolean }) {
  const { kv } = useAtomValue(platformAtom);
  const npub = useAtomValue(currentNpubAtom);
  const { cache, setMetadataByNpub, setPictureByNpub, setStatusByNpub } =
    useProfileCache();
  useLinkstrProfileSync({
    avatarCache: null,
    kv,
    contacts: useContacts(),
    contactsRepository: useContactsRepository(),
    currentNpub: npub,
    enabled,
    routeKind: useCurrentRoute()?.kind ?? "",
    setNostrMetadataByNpub: setMetadataByNpub,
    setNostrPictureByNpub: setPictureByNpub,
    setNostrStatusByNpub: setStatusByNpub,
  });
  useOwnProfileFromWatch({
    currentNpub: npub,
    metadataByNpub: cache.metadataByNpub,
    pictureByNpub: cache.pictureByNpub,
    statusByNpub: cache.statusByNpub,
  });
  return null;
}

export function PeopleSync() {
  const { kv, config } = useAtomValue(platformAtom);
  const nsec = useAtomValue(currentNsecAtom);
  const pubkey = useAtomValue(currentPubkeyAtom);
  const relayUrls = useAtomValue(nostrRelayUrlsAtom);
  const inboxCursors = useInboxCursorsRepository();
  const setLinkstrConfig = useAtomSet(linkstrConfigAtom);
  const inspecting = useInspectorPrefs().emitting || diagnosticsEnabled();
  const hydrated = useAccountHydrated();
  const identityToAdopt = useSyncedNostrIdentityToAdopt(nsec ?? "");
  const network = useNetworkReady();
  const enabled =
    Boolean(nsec) && hydrated && identityToAdopt === null && network.ready;
  const memoryOnly = useAtomValue(evoluAtom)?.memoryOnly === true;
  const handledWraps = useMemo(
    () => (memoryOnly ? memoryKv() : kv),
    [kv, memoryOnly],
  );

  useEffect(() => {
    setLinkstrConfig(
      buildLinkstrConfig({
        nsec,
        fetchRelays: relayUrls,
        inboxCursors,
        storage: linkstrStorage,
        nostrRelays: config.nostrRelays,
        inspector: inspecting,
        handledWraps,
      }),
    );
  }, [
    config.nostrRelays,
    handledWraps,
    inboxCursors,
    inspecting,
    nsec,
    relayUrls,
    setLinkstrConfig,
  ]);

  const { muteListSynced, startSyncSettled } = useMuteListSync({
    enabled,
    pubkey,
    retryKey: network.readyCount,
  });
  useOwnLightningAddressClaimDriver(enabled);
  return (
    <>
      <ProfileSync enabled={enabled} />
      <RelaySync networkEnabled={enabled} />
      <LinkstrInspectorBridge />
      <Suspense fallback={null}>
        <MessagesSync
          networkEnabled={enabled}
          muteListSynced={muteListSynced}
        />
      </Suspense>
      <Suspense fallback={null}>
        <ListingsSync
          networkEnabled={enabled}
          muteListSettled={startSyncSettled}
        />
      </Suspense>
    </>
  );
}

export function MigrationsSync() {
  const { kv } = useAtomValue(platformAtom);
  const { t } = useTranslation();
  const hydrated = useAccountHydrated();
  const appOwnerId = useAtomSuspense(appOwnerIdAtom).value;
  const chatWrites = useAtomSuspense(chatWritesAtom).value;
  useConversationArchiveMigration({
    contactRows: useAtomValue(contactRowsAtom),
    contactsRepository: useContactsRepository(),
    conversationRows: useAtomValue(conversationRowsAtom),
    hydrated,
  });
  useUnknownSenderOverlayMigration({
    appOwnerId,
    hydrated,
    kv,
    unknownSenders: useUnknownSendersRepository(),
  });
  useLegacyLocalMessagesImport({
    chatWrites,
    hydrated,
    kv,
    loadedMessageRows: useAtomValue(messageRowsAtom),
    nostrMessagesLocal: useAtomValue(localMessagesAtom),
  });
  useOfflinePaymentQueueDrain({
    appOwnerId,
    failedNotice: `${t("payFailed")}: ${t("payNetworkError")}`,
    hydrated,
    kv,
    updateLocalNostrMessage: chatWrites.updateLocalNostrMessage,
    withTabLock,
  });
  return null;
}

const lanePlatform = ({
  kv,
  secrets,
  wallet,
}: PlatformPorts): LaneMigrationPlatform => ({
  keyValueStore: wallet.keyValueStore,
  kv,
  readSlip39Seed: async () => {
    const seed = await secrets.read(NOSTR_SLIP39_SEED_STORAGE_KEY);
    return seed._tag === "Found" ? seed.value : null;
  },
});

function MigratingDataScreen() {
  const { t } = useTranslation();
  return (
    <Screen flex={1} justifyContent="center" alignItems="center" gap="$lg">
      <LoadingState label={t("migratingDataTitle")} />
      <Text color="$colorMuted" textAlign="center">
        {t("migratingDataBody")}
      </Text>
    </Screen>
  );
}

function LaneGateInner({ children }: { readonly children: ReactNode }) {
  const platform = useAtomValue(platformAtom);
  const migrating = useLaneToShardMigration(
    useMemo(() => lanePlatform(platform), [platform]),
  );
  useDiagnosticsState("ui.laneMigrationGate", { migrating });
  return migrating ? <MigratingDataScreen /> : children;
}

export function LaneMigrationGate({
  children,
}: {
  readonly children: ReactNode;
}) {
  return (
    <Suspense fallback={<MigratingDataScreen />}>
      <LaneGateInner>{children}</LaneGateInner>
    </Suspense>
  );
}

export function SyncedIdentityAdoption() {
  const { secrets, kv, lifecycle } = useAtomValue(platformAtom);
  const nsec = sessionSecrets(useAtomValue(sessionAtom))?.nsec ?? "";
  const identity = useSyncedNostrIdentityToAdopt(nsec);
  const finishedOwnSwitch = useAtomValue(finishedIdentitySwitchAtom);
  const attempted = useRef(false);
  useEffect(() => {
    if (identity === null || finishedOwnSwitch || attempted.current) return;
    attempted.current = true;
    void stopBeaconBeforeIdentityChange(kv).then(async (stopped) => {
      if (
        stopped &&
        !(await adoptSyncedIdentity({ secrets, kv, lifecycle }, identity))
      )
        identityChangeAbandoned();
    });
  }, [identity, kv, lifecycle, finishedOwnSwitch, secrets]);
  return null;
}

function PaidBanner({ overlay }: { readonly overlay: PaidOverlay }) {
  const { t } = useTranslation();
  const { dismissPaid } = useAtomValue(paidOverlayCommandsAtom);
  const { displayCurrency, lang } = useAtomValue(displayPrefsAtom);
  const fiatRates = useAtomValue(fiatRatesAtom);
  const pictureByNpub = useAtomValue(profileCacheAtom).pictureByNpub;
  const contacts = useAtomValue(contactsAtom);
  const { details, phase, title } = overlay;
  const contact = details?.contact ?? null;
  const npub = contact?.npub ?? null;
  const name =
    (npub ? contacts.find((s) => s.npub === npub)?.name : null) ??
    contact?.name;
  const direction = details?.direction ?? null;
  const amount =
    details?.amountSat != null && details.amountSat > 0
      ? formatDisplayAmountParts(details.amountSat, {
          displayCurrency,
          fiatRates,
          lang,
        })
      : null;
  const headline =
    phase === "sending"
      ? t("paidHeadlineSending")
      : direction === null
        ? (title ?? t("paid"))
        : direction === "out"
          ? t("paidHeadlineSent")
          : t("paidHeadlineReceived");
  return (
    <PaymentBanner
      title={headline}
      amount={amount ? `${amount.approxPrefix}${amount.amountText}` : undefined}
      unit={amount?.unitLabel}
      avatar={
        contact
          ? {
              name: name ?? "",
              uri: contactPictureUrl(npub, pictureByNpub) ?? undefined,
            }
          : undefined
      }
      direction={direction ?? undefined}
      pending={phase === "sending"}
      onDismiss={dismissPaid}
    />
  );
}

export function PaidOverlayHost() {
  const overlay = useAtomValue(paidOverlayAtom);
  return overlay ? <PaidBanner key={overlay.id} overlay={overlay} /> : null;
}

export function ToastHost() {
  useStatusToasts();
  const toasts = useAtomValue(toastsAtom);
  const { dismissToast } = useAtomValue(toastCommandsAtom);
  if (toasts.length === 0) return null;
  const press = (id: string, run: () => void) => () => {
    dismissToast(id);
    run();
  };
  return (
    <ToastStack>
      {toasts.map(({ actions, id, message, onClick }) =>
        actions ? (
          <Toast
            key={id}
            title={message}
            actions={actions.map((a) => ({
              label: a.label,
              onPress: press(id, a.onClick),
            }))}
          />
        ) : onClick ? (
          <Toast key={id} title={message} onPress={press(id, onClick)} />
        ) : (
          <Toast key={id} title={message} />
        ),
      )}
    </ToastStack>
  );
}

export function TiltShareWatcher() {
  const readCurrentRoute = useReadCurrentRoute();
  const tiltEnabled = useAtomValue(showProfileQrOnTiltAtom);
  const scanIsOpen = useAtomValue(scanIsOpenAtom);
  const sensorsAllowed = useMotionSensorsAllowed();
  const setOverlayOpen = useAtomSet(profileShareOverlayOpenAtom);
  useTopDownTilt({
    enabled: tiltEnabled && !scanIsOpen && sensorsAllowed,
    subscribeGravityY,
    onChange: (topDown) => {
      setOverlayOpen(topDown);
      if (topDown)
        reportAppLog({
          tag: "profileShare.tiltOpened",
          summary: "Phone flipped top-down: showing the contact card",
          payload: { route: readCurrentRoute()?.kind ?? "" },
        });
    },
  });
  return null;
}
