import { Icon, themes } from "@linky-fit/ui";
import { Tabs } from "expo-router";
import { useColorScheme } from "react-native";

export default function TabsLayout() {
  const theme = themes[useColorScheme() === "dark" ? "dark" : "light"];
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.accent,
        tabBarStyle: { backgroundColor: theme.surface },
        sceneStyle: { backgroundColor: theme.background },
      }}
    >
      <Tabs.Screen
        name="contacts"
        options={{
          title: "Contacts",
          tabBarIcon: () => <Icon name="Users" />,
        }}
      />
      <Tabs.Screen
        name="wallet"
        options={{
          title: "Wallet",
          tabBarIcon: () => <Icon name="Wallet" />,
        }}
      />
    </Tabs>
  );
}
