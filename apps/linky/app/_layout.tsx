import { RegistryContext } from "@linky-fit/linkstr-react";
import { diag } from "@linky-fit/linky-core/diagnostics/diagnosticsLog";
import { useTranslation } from "@linky-fit/linky-core/react/useTranslation";
import {
  Button,
  Screen,
  Stack as UiStack,
  Text,
  UIProvider,
  themes,
} from "@linky-fit/ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useLayoutEffect } from "react";
import { Platform, useColorScheme } from "react-native";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppErrorBoundary } from "../src/AppErrorBoundary";
import { boot, type Booted } from "../src/boot";
import { bootColorModePreference } from "../src/bootColorMode";
import { BootNotice } from "../src/BootScreens";
import { setBootStatus, useBootStatus } from "../src/bootStatus";
import { useResolvedColorMode } from "../src/colorMode";
import { useE2eRegistry } from "../src/e2e/hooks";
import { useManrope } from "../src/fonts";
import { HydrationGate } from "../src/HydrationGate";
import { KeyboardRoot } from "../src/navigation/keyboard";
import { failBootstrap, signalAppMounted } from "../src/platform/bootGuard";
import { DesktopSafeArea } from "../src/platform/DesktopSafeArea";
import { GestureRoot } from "../src/platform/GestureRoot";
import { restartApp } from "../src/platform/restart";
import { AppLanguage } from "../src/settings/AppLanguage";
import { TopEdgeColor } from "../src/shell/TopEdgeColor";

boot().then((booted) => {
  if (booted) setBootStatus({ _tag: "Booted", booted });
}, failBootstrap);

export default function RootLayout() {
  const root = (
    <GestureRoot>
      <KeyboardRoot>
        <DesktopSafeArea>
          <Root />
        </DesktopSafeArea>
      </KeyboardRoot>
    </GestureRoot>
  );
  return (
    <AppErrorBoundary>
      {Platform.OS === "web" ? (
        <SafeAreaProvider>{root}</SafeAreaProvider>
      ) : (
        root
      )}
    </AppErrorBoundary>
  );
}

function Root() {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const pref = bootColorModePreference();
  const bootMode = pref === "auto" ? systemMode : pref;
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

function SecretsUnavailable() {
  const { t } = useTranslation();
  return (
    <Screen flex={1} justifyContent="center" gap="$lg">
      <UiStack gap="$xs">
        <Text variant="heading">{t("secretsUnavailableTitle")}</Text>
        <Text color="$colorMuted">{t("secretsUnavailableBody")}</Text>
      </UiStack>
      <Button onPress={restartApp}>{t("secretsUnavailableRetry")}</Button>
    </Screen>
  );
}

function App({ booted }: { readonly booted: Booted }) {
  useE2eRegistry();
  useLayoutEffect(() => {
    diag("boot.appMounted");
    signalAppMounted();
  }, []);
  const mode = useResolvedColorMode();
  const signedIn = booted.session._tag === "SignedIn";
  return (
    <UIProvider mode={mode}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      <TopEdgeColor color={themes[mode].background} />
      {booted.session._tag === "SecretsUnavailable" ? (
        <SecretsUnavailable />
      ) : (
        <>
          <AppLanguage />
          <HydrationGate active={booted.awaitingHydration}>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: themes[mode].background },
              }}
            >
              <Stack.Protected guard={signedIn}>
                <Stack.Screen name="(app)" />
              </Stack.Protected>
              <Stack.Protected guard={!signedIn}>
                <Stack.Screen name="(onboarding)" />
              </Stack.Protected>
            </Stack>
          </HydrationGate>
        </>
      )}
    </UIProvider>
  );
}
