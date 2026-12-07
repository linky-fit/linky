import { describe, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { PaymentBanner } from "./payments";

vi.mock("./safe-area-edges", () => import("./safe-area-edges.tsx"));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }),
}));

describe("PaymentBanner on a phone", () => {
  it("keeps clear of the status bar", async () => {
    await render(<PaymentBanner title="Sending" pending />);
    const card = document.querySelector("[role=status]");
    const insetPadded = [...document.querySelectorAll<HTMLElement>("*")].some(
      (element) =>
        element !== card &&
        element.contains(card) &&
        getComputedStyle(element).paddingTop === "47px",
    );
    expect(insetPadded).toBe(true);
  });
});
