import { describe, expect, it } from "vitest";
import { render } from "../test/render";
import { BootNotice } from "./BootScreens";

describe("BootNotice", () => {
  it("shows the page's animated logo with Loading… while the app boots", async () => {
    const container = await render(<BootNotice status={{ _tag: "Booting" }} />);
    const screen = container.querySelector('[data-testid="boot-loading"]');
    expect(screen?.querySelector("img")?.getAttribute("src")).toBe(
      "/icon-animated.svg",
    );
    expect(screen?.textContent).toBe("Loading…");
  });
});
