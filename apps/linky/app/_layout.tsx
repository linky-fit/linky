import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { Spinner, UIProvider, breakpoint, themes } from "@linky-fit/ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Suspense, useLayoutEffect } from "react";
import { Platform, useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppErrorBoundary } from "../src/AppErrorBoundary";
import { boot, type Booted } from "../src/boot";
import { bootColorModePreference } from "../src/bootColorMode";
import { BootNotice } from "../src/BootScreens";
import { setBootStatus, useBootStatus } from "../src/bootStatus";
import { useE2eRegistry } from "../src/e2e/hooks";
import { colorModePreferenceAtom } from "../src/colorMode";
import { AppLanguage } from "../src/settings/AppLanguage";
import { useManrope } from "../src/fonts";
import { AccountDeletionGate } from "../src/AccountDeletionGate";
import { HydrationGate } from "../src/HydrationGate";
import { diag } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { failBootstrap, signalAppMounted } from "../src/platform/bootGuard";
import { KeyboardRoot } from "../src/navigation/keyboard";
import { ScreenRetryProvider } from "../src/navigation/ScreenRetryProvider";
import { DesktopSafeArea } from "../src/platform/DesktopSafeArea";
import { GestureRoot } from "../src/platform/GestureRoot";
import { useSystemAppearance } from "../src/useSystemAppearance";
import { SecretsUnavailableScreen } from "../src/SecretsUnavailableScreen";
import { TopEdgeColor } from "../src/shell/TopEdgeColor";

// Started once per JS context, before the first render asks for it.
boot().then((booted) => {
  if (booted) setBootStatus({ _tag: "Booted", booted });
}, failBootstrap);

export default function RootLayout() {
  const root = (
    <GestureRoot>
      <KeyboardRoot>
        <DesktopSafeArea>
          <ScreenRetryProvider>
            <Root />
          </ScreenRetryProvider>
        </DesktopSafeArea>
      </KeyboardRoot>
    </GestureRoot>
  );
  return (
    <AppErrorBoundary>
      {/* Expo Router gives the web zero insets; this provider measures env(safe-area-inset-*). */}
      {Platform.OS === "web" ? (
        <SafeAreaProvider>
          <style media={`(min-width: ${breakpoint.wide}px), (pointer: fine)`}>
            {`
              * { scrollbar-width: none; }
              ::-webkit-scrollbar { display: none; }
            `}
          </style>
          {root}
        </SafeAreaProvider>
      ) : (
        root
      )}
    </AppErrorBoundary>
  );
}

function Root() {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const bootPreference = bootColorModePreference();
  const bootMode = bootPreference === "auto" ? systemMode : bootPreference;
  const [fontsLoaded, fontError] = useManrope();
  const status = useBootStatus();

  if (fontError)
    return (
      <UIProvider mode={bootMode}>
        <BootNotice status={{ _tag: "Failed", error: fontError.message }} />
      </UIProvider>
    );
  if (!fontsLoaded || status._tag !== "Booted")
    return (
      <UIProvider mode={bootMode}>
        <BootNotice
          status={status._tag === "Booted" ? { _tag: "Booting" } : status}
        />
      </UIProvider>
    );
  return (
    <RegistryContext.Provider value={status.booted.registry}>
      <App booted={status.booted} />
    </RegistryContext.Provider>
  );
}

function App({ booted }: { readonly booted: Booted }) {
  useE2eRegistry();
  useLayoutEffect(() => {
    diag("boot.appMounted");
    signalAppMounted();
  }, []);
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const preference = useAtomValue(colorModePreferenceAtom);
  useSystemAppearance(preference);
  const mode = preference === "auto" ? systemMode : preference;
  const signedIn = booted.session._tag === "SignedIn";
  if (booted.session._tag === "SecretsUnavailable")
    return (
      <UIProvider mode={mode}>
        <StatusBar style={mode === "dark" ? "light" : "dark"} />
        <TopEdgeColor color={themes[mode].background} />
        <SecretsUnavailableScreen />
      </UIProvider>
    );
  const navigation = (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: themes[mode].background },
        // iOS takes the status bar from the open screen and ignores StatusBar.
        ...(Platform.OS === "ios" && {
          statusBarStyle: mode === "dark" ? "light" : "dark",
        }),
      }}
    >
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(onboarding)" />
      </Stack.Protected>
    </Stack>
  );
  return (
    <UIProvider mode={mode}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      <TopEdgeColor color={themes[mode].background} />
      <AppLanguage />
      <HydrationGate active={booted.awaitingHydration}>
        {signedIn ? (
          <Suspense fallback={<Spinner />}>
            <AccountDeletionGate>{navigation}</AccountDeletionGate>
          </Suspense>
        ) : (
          navigation
        )}
      </HydrationGate>
    </UIProvider>
  );
}
