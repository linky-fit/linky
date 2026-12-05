// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { bootColorModePreference } from "./bootColorMode";

afterEach(() => localStorage.clear());

it.each([
  ["light", "light"],
  ["dark", "dark"],
  [null, "auto"],
  ["sepia", "auto"],
] as const)(
  "boots the web page in the stored color mode %s",
  (stored, preference) => {
    if (stored !== null) localStorage.setItem("linky.color_mode", stored);
    expect(bootColorModePreference()).toBe(preference);
  },
);
