import { useMedia } from "@linky-fit/ui";
import { Tabs } from "expo-router";
import { isTab } from "../../../src/navigation/routes";
import { AppTabBar } from "../../../src/shell/Navigation";

export const unstable_settings = { initialRouteName: "wallet" };

/** The main sections; back on one of them leaves the app instead of visiting another. */
export default function TabsLayout() {
  const { wide } = useMedia();
  return (
    <Tabs
      backBehavior="none"
      screenOptions={{ headerShown: false }}
      tabBar={({ state }) => {
        const active = state.routes[state.index]?.name ?? "";
        return wide || !isTab(active) ? null : <AppTabBar active={active} />;
      }}
    >
      <Tabs.Screen name="profile" />
      <Tabs.Screen name="contacts" />
      <Tabs.Screen name="wallet" />
      <Tabs.Screen name="collaboration" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
