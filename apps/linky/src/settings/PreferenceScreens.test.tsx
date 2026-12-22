import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { Effect } from "effect";
import { useCallPreferences } from "../calls/preferences";
import { Redirect } from "expo-router";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { makeSettingsRepository } from "@linky-fit/linksync";
import { settingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { act } from "react";
import { expect, it, vi } from "vitest";
import { render, settle } from "../../test/render";
import { ExperimentalScreen } from "./PreferenceScreens";

const settings = () => {
  const repo = makeSettingsRepository(makeTestLinkyStore().store);
  const registry = AtomRegistry.make({
    initialValues: [
      [platformAtom, testPlatformPorts()],
      [settingsRepositoryAtom, AsyncResult.success(repo)],
    ],
  });
  return { repo, registry };
};

it("requires opt-in and remembers the incoming preference when calling is disabled", async () => {
  installDistribution("web");
  const { registry } = settings();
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

it.each(["appStore", "testFlight", "unknown"] as const)(
  "redirects a restored experimental settings route on %s",
  async (source) => {
    installDistribution(source);
    vi.mocked(Redirect).mockClear();
    const screen = await render(<ExperimentalScreen />);
    expect(screen.querySelector('[role="switch"]')).toBeNull();
    expect(vi.mocked(Redirect).mock.calls[0]?.[0].href).toBe("/settings");
  },
);

it("ignores a restored call opt-in locally without revoking it on other devices", async () => {
  installDistribution("appStore");
  const { repo, registry } = settings();
  const optedIn = { enabled: true, accept: true };
  await Effect.runPromise(repo.set("voiceCalls", optedIn));
  function CallAvailability() {
    const prefs = useCallPreferences();
    return prefs?.enabled ? "can dial" : "off";
  }
  const screen = await render(<CallAvailability />, registry);
  await settle();
  expect(screen.textContent).toBe("off");
  expect(await Effect.runPromise(repo.get("voiceCalls"))).toEqual(optedIn);
});
