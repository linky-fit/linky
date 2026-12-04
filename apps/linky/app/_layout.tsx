import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import { UIProvider, themes } from "@linky-fit/ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Suspense, useLayoutEffect, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { boot, type Booted } from "../src/boot";
import { BootNotice } from "../src/BootScreens";
import { setBootStatus, useBootStatus } from "../src/bootStatus";
import { useE2eRegistry } from "../src/e2e/hooks";
import { colorModePreferenceAtom } from "../src/colorMode";
import { AppLanguage } from "../src/settings/AppLanguage";
import { useManrope } from "../src/fonts";
import { HydrationScreen, StoreHydration } from "../src/HydrationScreen";
import { failBootstrap, signalAppMounted } from "../src/platform/bootGuard";
import { SecretsUnavailableScreen } from "../src/SecretsUnavailableScreen";

// Started once per JS context, before the first render asks for it.
boot().then((booted) => {
  if (booted) setBootStatus({ _tag: "Booted", booted });
}, failBootstrap);

export default function RootLayout() {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const [fontsLoaded, fontError] = useManrope();
  const status = useBootStatus();

  if (fontError)
    return (
      <UIProvider mode={systemMode}>
        <BootNotice status={{ _tag: "Failed", error: fontError.message }} />
      </UIProvider>
    );
  if (!fontsLoaded || status._tag !== "Booted")
    return (
      <UIProvider mode={systemMode}>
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
  useLayoutEffect(signalAppMounted, []);
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const preference = useAtomValue(colorModePreferenceAtom);
  const mode = preference === "auto" ? systemMode : preference;
  const signedIn = booted.session._tag === "SignedIn";
  if (booted.session._tag === "SecretsUnavailable")
    return (
      <UIProvider mode={mode}>
        <StatusBar style={mode === "dark" ? "light" : "dark"} />
        <SecretsUnavailableScreen />
      </UIProvider>
    );
  return (
    <UIProvider mode={mode}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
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
    </UIProvider>
  );
}

/** Holds a restored account on the hydration screen until its data has arrived. */
function HydrationGate({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) {
  if (!active) return children;
  return (
    <Suspense fallback={<HydrationScreen />}>
      <StoreHydration>{children}</StoreHydration>
    </Suspense>
  );
}
