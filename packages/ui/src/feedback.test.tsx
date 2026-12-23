import { AccessibilityInfo, Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { Toast } from "./feedback";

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
