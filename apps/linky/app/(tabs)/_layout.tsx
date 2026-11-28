import { Icon, themes } from "@linky-fit/ui";
import { Tabs } from "expo-router";
import { useColorScheme } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export const unstable_settings = { initialRouteName: "contacts" };

export default function TabsLayout() {
  const theme = themes[useColorScheme() === "dark" ? "dark" : "light"];
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarStyle: { backgroundColor: theme.surface },
        sceneStyle: {
          backgroundColor: theme.background,
          paddingTop: insets.top,
        },
      }}
    >
      <Tabs.Screen
        name="contacts"
        options={{ title: "Contacts", tabBarIcon: () => <Icon name="Users" /> }}
      />
      <Tabs.Screen
        name="wallet"
        options={{ title: "Wallet", tabBarIcon: () => <Icon name="Wallet" /> }}
      />
    </Tabs>
  );
}
