import { AccessibilityInfo, Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { Toast, ToastStack } from "./feedback";

afterEach(() => void vi.restoreAllMocks());

it.each([
  ["ios", [["Saved"]]],
  ["web", []],
] as const)("announces a toast itself only on %s", async (os, calls) => {
  vi.spyOn(Platform, "OS", "get").mockReturnValue(os);
  const announce = vi
    .spyOn(AccessibilityInfo, "announceForAccessibility")
    .mockReturnValue(undefined);
  await render(<Toast title="Saved" />);
  expect(announce.mock.calls).toEqual(calls);
});

it("keeps toasts clear of the status bar, so they do not cover the top bar", async () => {
  const container = await render(
    <ToastStack>
      <Toast title="Saved" />
    </ToastStack>,
  );
  expect(container.querySelector("[data-safe-area=top]")?.textContent).toBe(
    "Saved",
  );
});
