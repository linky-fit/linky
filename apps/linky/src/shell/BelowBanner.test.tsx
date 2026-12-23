import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { BelowBanner } from "./BelowBanner";

const Screen = () => <p>top {useSafeAreaInsets().top}</p>;

const renderBelow = async (banner: string | null) => {
  const screen = await render(
    <SafeAreaInsetsContext.Provider
      value={{ top: 47, right: 0, bottom: 0, left: 0 }}
    >
      <BelowBanner banner={banner && <p>{banner}</p>}>
        <Screen />
      </BelowBanner>
    </SafeAreaInsetsContext.Provider>,
  );
  return screen.textContent;
};

// jsdom lays nothing out: an element with text counts as 60 points tall.
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      return new DOMRect(0, 0, 375, this.textContent ? 60 : 0);
    },
  );
});

afterEach(() => void vi.restoreAllMocks());

it("gives the top inset to the banner while one shows, and to the screen otherwise", async () => {
  expect(await renderBelow(null)).toBe("top 47");
  expect(await renderBelow("Update")).toBe("Updatetop 0");
});
