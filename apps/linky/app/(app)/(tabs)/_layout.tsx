import { themes, useMedia } from "@linky-fit/ui";
import { Tabs } from "expo-router";
import { useCallback, useMemo } from "react";
import { useResolvedColorMode } from "../../../src/useResolvedColorMode";
import { isTab } from "../../../src/navigation/routes";
import { AppTabBar } from "../../../src/shell/Navigation";

export const unstable_settings = { initialRouteName: "wallet" };

/** The main sections; back on one of them leaves the app instead of visiting another. */
export default function TabsLayout() {
  const { wide } = useMedia();
  const background = themes[useResolvedColorMode()].background;
  const screenOptions = useMemo(
    () => ({
      headerShown: false,
      animation: "none" as const,
      sceneStyle: { backgroundColor: background },
    }),
    [background],
  );
  const renderTabBar = useCallback(
    ({
      state,
    }: {
      readonly state: {
        readonly index: number;
        readonly routes: ReadonlyArray<{ readonly name: string }>;
      };
    }) => {
      const active = state.routes[state.index]?.name ?? "";
      return wide || !isTab(active) ? null : <AppTabBar active={active} />;
    },
    [wide],
  );
  return (
    <Tabs
      backBehavior="none"
      detachInactiveScreens={false}
      screenOptions={screenOptions}
      tabBar={renderTabBar}
    >
      <Tabs.Screen name="profile" />
      <Tabs.Screen name="contacts" />
      <Tabs.Screen name="wallet" />
      <Tabs.Screen name="collaboration" />
      <Tabs.Screen name="settings" />
    </Tabs>
  );
}
