import { LoadingState, Text, UIProvider, themes } from "@linky-fit/ui";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useColorScheme } from "react-native";
import { useManrope } from "../src/fonts";

export default function RootLayout() {
  const mode = useColorScheme() === "dark" ? "dark" : "light";
  const [loaded, error] = useManrope();
  return (
    <UIProvider mode={mode}>
      <StatusBar style={mode === "dark" ? "light" : "dark"} />
      {error ? (
        <Text>Could not load Manrope: {error.message}</Text>
      ) : loaded ? (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: themes[mode].background },
          }}
        >
          <Stack.Screen name="index" options={{ title: "Linky" }} />
          <Stack.Screen name="(tabs)" options={{ title: "Linky" }} />
        </Stack>
      ) : (
        <LoadingState label="Loading" />
      )}
    </UIProvider>
  );
}
