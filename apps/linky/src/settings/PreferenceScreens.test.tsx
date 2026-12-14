import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { makeSettingsRepository } from "@linky-fit/linksync";
import { settingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { act } from "react";
import { expect, it } from "vitest";
import { render, settle } from "../../test/render";
import { ExperimentalScreen } from "./PreferenceScreens";

it("requires opt-in and remembers the incoming preference when calling is disabled", async () => {
  const repo = makeSettingsRepository(makeTestLinkyStore().store);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [settingsRepositoryAtom, AsyncResult.success(repo)],
    ],
  });
  const screen = await render(<ExperimentalScreen />, registry);
  const toggle = (name: string) =>
    screen.querySelector<HTMLButtonElement>(
      `[role="switch"][aria-label="${name}"]`,
    );
  const press = async (name: string) => {
    await act(async () => toggle(name)?.click());
    await settle();
  };
  await settle();
  expect(toggle("Voice calls")?.getAttribute("aria-checked")).toBe("false");
  expect(toggle("Accept calls")).toBeNull();
  await press("Voice calls");
  expect(toggle("Accept calls")?.getAttribute("aria-checked")).toBe("true");
  await press("Accept calls");
  await press("Voice calls");
  expect(toggle("Accept calls")).toBeNull();
  await press("Voice calls");
  expect(toggle("Accept calls")?.getAttribute("aria-checked")).toBe("false");
});
