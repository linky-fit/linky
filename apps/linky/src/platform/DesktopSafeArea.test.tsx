import { Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { afterEach, expect, it } from "vitest";
import { render } from "../../test/render";
import { DesktopSafeArea } from "./DesktopSafeArea";

function TopInset() {
  return <Text testID="top">{useSafeAreaInsets().top}</Text>;
}

const renderTopInset = async () => {
  const container = await render(
    <DesktopSafeArea>
      <TopInset />
    </DesktopSafeArea>,
  );
  return container.querySelector("[data-testid=top]")?.textContent;
};

afterEach(() => {
  delete window.linkyDesktop;
  document.documentElement.style.removeProperty("--safe-area-top");
});

it("insets the top by the desktop app's --safe-area-top", async () => {
  window.linkyDesktop = { notify: () => undefined };
  document.documentElement.style.setProperty("--safe-area-top", "28px");
  expect(await renderTopInset()).toBe("28");
});

it("leaves a browser's insets alone", async () => {
  document.documentElement.style.setProperty("--safe-area-top", "28px");
  expect(await renderTopInset()).toBe("0");
});
