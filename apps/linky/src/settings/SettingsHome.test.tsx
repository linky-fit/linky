import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { sessionAtom } from "@linky-fit/linky-core/state/session/session";
import { linkyStoreAtom } from "@linky-fit/linky-core/state/session/store";
import { toastsAtom } from "@linky-fit/linky-core/state/shell/toasts";
import {
  signedInSession,
  testPlatformPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { Linking } from "react-native";
import { expect, it, vi } from "vitest";
import { byTestId, press } from "../../test/dom";
import { render } from "../../test/render";
import { SettingsHome } from "./SettingsHome";

it("opens Linky's privacy policy from Settings", async () => {
  const open = vi.spyOn(Linking, "openURL").mockResolvedValue(undefined);
  const registry = AtomRegistry.make({
    initialValues: [
      Atom.initialValue(platformAtom, testPlatformPorts()),
      Atom.initialValue(sessionAtom, signedInSession()),
      Atom.initialValue(
        linkyStoreAtom,
        AsyncResult.success(makeTestLinkyStore().store),
      ),
    ],
  });
  const screen = await render(<SettingsHome />, registry);
  const row = byTestId(screen, "settings-privacy");
  expect(row?.textContent).toContain("Privacy policy");
  await press(row);
  expect(open).toHaveBeenCalledWith("https://linky.fit/privacy.html");
  open.mockRejectedValueOnce(new Error("No browser"));
  await press(row);
  expect(registry.get(toastsAtom)[0]?.message).toBe(
    "https://linky.fit/privacy.html",
  );
});
