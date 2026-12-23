import { isFeatureEnabled } from "@linky-fit/linky-core/platform/features";
import { useLiveValue } from "@linky-fit/linksync/react";
import {
  useAccountHydrated,
  useSettingsRepository,
} from "@linky-fit/linky-core/react/useLinksync";
import { Effect } from "effect";
import { ActiveCall } from "../../src/calls/VoiceCalls";
import { ShareSync } from "../../src/sharing/ShareSync";
import { Row, Stack, themes, TourTargets, useMedia } from "@linky-fit/ui";
import { Stack as RouterStack } from "expo-router";
import { Suspense, useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BeaconController } from "../../src/beacon/BeaconController";
import { useResolvedColorMode } from "../../src/useResolvedColorMode";
import { ContactsTour } from "../../src/guide/ContactsTour";
import { AppPerfMonitor } from "../../src/inspector/AppPerfMonitor";
import { AppRail, SectionListPane } from "../../src/shell/Navigation";
import { BelowBanner } from "../../src/shell/BelowBanner";
import { LaneMigrationGate } from "../../src/shell/LaneMigrationGate";
import { PaidOverlayHost } from "../../src/shell/PaidOverlayHost";
import { ProfileShareOverlay } from "../../src/profile/ProfileShareOverlay";
import { TiltShareWatcher } from "../../src/shell/TiltShareWatcher";
import { InboundLinks } from "../../src/links/InboundLinks";
import { ModerationHost } from "../../src/contacts/Moderation";
import { PeopleSync } from "../../src/shell/PeopleSync";
import { UnreadBadgeSync } from "../../src/push/UnreadBadgeSync";
import { PushSync } from "../../src/push/PushSync";
import { UpdateBanner } from "../../src/push/UpdateBanner";
import { ScanSheet } from "../../src/scan/ScanSheet";
import { EvoluSync } from "../../src/settings/EvoluSync";
import { MigrationsSync } from "../../src/shell/MigrationsSync";
import { SettingsSync } from "../../src/settings/SettingsSync";
import { SyncedIdentityAdoption } from "../../src/shell/SyncedIdentityAdoption";
import { ToastHost } from "../../src/shell/ToastHost";
import { InstallBanner } from "../../src/shell/InstallBanner";
import {
  useE2eMelts,
  useE2eNpub,
  useShellMountCount,
} from "../../src/e2e/hooks";
import { OnchainTransfersSync } from "../../src/wallet/onchain/OnchainTransfersSync";
import { WalletOverlays } from "../../src/wallet/WalletOverlays";
import { RecurringPaymentsSync } from "../../src/wallet/RecurringPaymentsSync";
import { WalletSync } from "../../src/wallet/WalletSync";

/** The signed-in app: navigation chrome and app-wide overlays around one stack, mounted once. */
export default function AppShell() {
  const { wide } = useMedia();
  const insets = useSafeAreaInsets();
  const background = themes[useResolvedColorMode()].background;
  const stackScreenOptions = useMemo(
    () => ({
      headerShown: false,
      contentStyle: { backgroundColor: background },
    }),
    [background],
  );
  useShellMountCount();
  useE2eMelts();
  useE2eNpub();
  return (
    <LaneMigrationGate>
      <TourTargets>
        <Row
          flex={1}
          alignItems="stretch"
          gap="$none"
          backgroundColor="$background"
          paddingLeft={insets.left}
          paddingRight={insets.right}
        >
          {/* Rail and pane keep their slots while hidden, so a resize never remounts the stack. */}
          {wide ? <AppRail /> : null}
          {wide ? <SectionListPane /> : null}
          <Stack flex={1} minWidth={0} gap="$none">
            <BelowBanner banner={<ActiveCall />}>
              <BelowBanner banner={<UpdateBanner />}>
                {/* Toasts start at the screen's own top edge, below any banner, so they never cover its top bar. */}
                <Stack position="relative" flex={1} minHeight={0} gap="$none">
                  <RouterStack screenOptions={stackScreenOptions}>
                    <RouterStack.Screen name="(tabs)" />
                    <RouterStack.Protected
                      guard={isFeatureEnabled("proxyPayments")}
                    >
                      <RouterStack.Screen name="proxy" />
                      <RouterStack.Screen name="wallet/bank-payment" />
                      <RouterStack.Screen name="wallet/bank-payment/new" />
                      <RouterStack.Screen name="wallet/bank-payment/edit" />
                      <RouterStack.Screen name="chat/[id]/bank-payment-offer/[offerId]" />
                    </RouterStack.Protected>
                  </RouterStack>
                  <ToastHost />
                </Stack>
              </BelowBanner>
            </BelowBanner>
          </Stack>
          <PaidOverlayHost />
          <InstallBanner />
          <Suspense fallback={null}>
            <AccountSync />
            <ModerationHost />
            <SettingsSync />
            <EvoluSync />
            <OnchainTransfersSync />
            <WalletOverlays />
            <ScanSheet />
            <InboundLinks />
            <UnreadBadgeSync />
            <ShareSync />
            <BeaconController />
            <TiltShareWatcher />
            <ProfileShareOverlay />
            <AppPerfMonitor />
          </Suspense>
          <Suspense fallback={null}>
            <ContactsTour />
          </Suspense>
        </Row>
      </TourTargets>
    </LaneMigrationGate>
  );
}

// Manual commands and in-flight payments can run without Evolu. New sync work waits for the marker.
function AccountSync() {
  const hydrated = useAccountHydrated();
  const settings = useSettingsRepository();
  const source = useMemo(
    () => ({
      all: hydrated
        ? Effect.map(
            settings.get("linkyAccountDeleted"),
            (marker) => marker === null,
          )
        : Effect.succeed(false),
      subscribe: settings.subscribe,
    }),
    [hydrated, settings],
  );
  const active = useLiveValue(source, false);
  return (
    <>
      <WalletSync active={active} />
      <PeopleSync active={active} />
      {active && (
        <>
          <SyncedIdentityAdoption />
          <PushSync />
          <MigrationsSync />
          <RecurringPaymentsSync />
        </>
      )}
    </>
  );
}
