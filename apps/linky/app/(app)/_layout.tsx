import { Row, Stack, themes, TourTargets, useMedia } from "@linky-fit/ui";
import { Stack as RouterStack } from "expo-router";
import { Suspense, useMemo } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BeaconController } from "../../src/beacon/BeaconSwitch";
import { useResolvedColorMode } from "../../src/colorMode";
import {
  useE2eMelts,
  useE2eNpub,
  useShellMountCount,
} from "../../src/e2e/hooks";
import { ContactsTour } from "../../src/guide/Guide";
import { AppPerfMonitor } from "../../src/inspector/InspectorScreens";
import { InboundLinks } from "../../src/links/InboundLinks";
import { ProfileShareOverlay } from "../../src/profile/ProfileScreens";
import { PushSync } from "../../src/push/PushSync";
import { UpdateBanner } from "../../src/push/UpdateBanner";
import { ScanSheet } from "../../src/scan/ScanSheet";
import { EvoluSync } from "../../src/settings/EvoluSync";
import { SettingsSync } from "../../src/settings/SettingsSync";
import { InstallBanner } from "../../src/shell/InstallBanner";
import { AppRail, SectionListPane } from "../../src/shell/Navigation";
import {
  LaneMigrationGate,
  MigrationsSync,
  PaidOverlayHost,
  PeopleSync,
  SyncedIdentityAdoption,
  TiltShareWatcher,
  ToastHost,
} from "../../src/shell/ShellSync";
import { OnchainTransfersSync } from "../../src/wallet/onchain/OnchainTransfersSync";
import { RecurringPaymentsSync } from "../../src/wallet/RecurringPaymentsSync";
import { WalletOverlays } from "../../src/wallet/WalletOverlays";
import { WalletSync } from "../../src/wallet/WalletSync";

export default function AppShell() {
  const { wide } = useMedia();
  const insets = useSafeAreaInsets();
  const background = themes[useResolvedColorMode()].background;
  const screenOptions = useMemo(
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
          {wide ? <AppRail /> : null}
          {wide ? <SectionListPane /> : null}
          <Stack flex={1} minWidth={0}>
            <UpdateBanner />
            <RouterStack screenOptions={screenOptions} />
          </Stack>
          <PaidOverlayHost />
          <ToastHost />
          <InstallBanner />
          <Suspense fallback={null}>
            <SyncedIdentityAdoption />
            <PeopleSync />
            <SettingsSync />
            <EvoluSync />
            <MigrationsSync />
            <WalletSync />
            <RecurringPaymentsSync />
            <OnchainTransfersSync />
            <WalletOverlays />
            <ScanSheet />
            <InboundLinks />
            <PushSync />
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
