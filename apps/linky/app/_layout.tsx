import { RegistryContext, useAtomValue } from "@linky-fit/linkstr-react";
import {
  Button,
  LoadingState,
  Screen,
  Text,
  UIProvider,
  themes,
} from "@linky-fit/ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";
import { isLang, translations } from "@linky-fit/linky-core/i18n/index";
import { boot, type Booted } from "../src/boot";
import { useE2eRegistry } from "../src/e2e/hooks";
import { colorModePreferenceAtom } from "../src/colorMode";
import { AppLanguage } from "../src/settings/AppLanguage";
import { useManrope } from "../src/fonts";
import { HydrationScreen, StoreHydration } from "../src/HydrationScreen";
import { deviceLanguage } from "../src/platform/deviceLanguage";
import { SecretsUnavailableScreen } from "../src/SecretsUnavailableScreen";
import { restartApp } from "../src/platform/restart";

type BootState =
  | { readonly _tag: "Booting" }
  | { readonly _tag: "Booted"; readonly booted: Booted }
  | { readonly _tag: "Failed"; readonly error: string };

// Started once per JS context, before the first render asks for it.
const booting = boot();

const useBoot = (): BootState => {
  const [state, setState] = useState<BootState>({ _tag: "Booting" });
  useEffect(() => {
    let active = true;
    booting.then(
      (booted) => {
        if (active && booted) setState({ _tag: "Booted", booted });
      },
      (error: unknown) => {
        if (active) setState({ _tag: "Failed", error: String(error) });
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return state;
};

export default function RootLayout() {
  const systemMode = useColorScheme() === "dark" ? "dark" : "light";
  const [fontsLoaded, fontError] = useManrope();
  const state = useBoot();

  if (fontError || state._tag === "Failed")
    return (
      <UIProvider mode={systemMode}>
        <BootFailure
          error={
            fontError?.message ?? (state._tag === "Failed" ? state.error : "")
          }
        />
      </UIProvider>
    );
  if (!fontsLoaded || state._tag === "Booting")
    return (
      <UIProvider mode={systemMode}>
        <Screen flex={1} justifyContent="center">
          <LoadingState label="Linky" />
        </Screen>
      </UIProvider>
    );
  return (
    <RegistryContext.Provider value={state.booted.registry}>
      <App booted={state.booted} />
    </RegistryContext.Provider>
  );
}

function App({ booted }: { readonly booted: Booted }) {
  useE2eRegistry();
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

// Shown before the registry holds the language preference, so it speaks the device's language.
function BootFailure({ error }: { readonly error: string }) {
  const prefix = deviceLanguage().slice(0, 2).toLowerCase();
  const copy = translations[isLang(prefix) ? prefix : "en"];
  return (
    <Screen flex={1} justifyContent="center" gap="$lg">
      <Text variant="heading">{copy.errorPrefix}</Text>
      <Text color="$dangerText">{error}</Text>
      <Button onPress={restartApp}>{copy.reloadApp}</Button>
    </Screen>
  );
}
