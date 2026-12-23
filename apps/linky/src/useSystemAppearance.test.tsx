import { Appearance, Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { render } from "../test/render";
import { useSystemAppearance } from "./useSystemAppearance";

const setColorScheme = vi.fn();
Object.assign(Appearance, { setColorScheme });

afterEach(() => void vi.clearAllMocks());

function Picked() {
  useSystemAppearance("dark");
  return null;
}

it.each([
  ["ios", [["dark"]]],
  ["android", []],
  ["web", []],
] as const)("passes the picked appearance on only to %s", async (os, calls) => {
  vi.spyOn(Platform, "OS", "get").mockReturnValue(os);
  await render(<Picked />);
  expect(setColorScheme.mock.calls).toEqual(calls);
});
