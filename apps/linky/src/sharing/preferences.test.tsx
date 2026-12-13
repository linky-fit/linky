import { AtomRegistry } from "@linky-fit/linkstr-react";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { expect, it, vi } from "vitest";
import { shareSuggestionsAtom } from "./preferences";

const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({ Platform: platform }));

it.each(["ios", "android", "web"])(
  "respects saved choices on %s and defaults on only for iOS",
  (os) => {
    platform.OS = os;
    const ports = testPlatformPorts();
    const open = () =>
      AtomRegistry.make({ initialValues: [[platformAtom, ports]] });
    const first = open();
    expect(first.get(shareSuggestionsAtom)).toBe(os === "ios");
    first.set(shareSuggestionsAtom, false);
    const reopened = open();
    expect(reopened.get(shareSuggestionsAtom)).toBe(false);
    reopened.set(shareSuggestionsAtom, true);
    expect(open().get(shareSuggestionsAtom)).toBe(true);
  },
);
