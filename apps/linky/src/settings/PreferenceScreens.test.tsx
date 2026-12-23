import { installDistribution } from "@linky-fit/linky-core/platform/features";
import { Effect } from "effect";
import { useCallPreferences } from "../calls/preferences";
import { AsyncResult, AtomRegistry } from "effect/reactivity";
import { makeSettingsRepository } from "@linky-fit/linksync";
import { settingsRepositoryAtom } from "@linky-fit/linky-core/state/session/store";
import { platformAtom } from "@linky-fit/linky-core/state/platform";
import { testPlatformPorts } from "@linky-fit/linky-core/testing/appRegistry";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { expect, it } from "vitest";
import { render, settle } from "../../test/render";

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
