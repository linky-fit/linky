import {
  makeSettingsRepository,
  type SettingsRepository,
} from "@linky-fit/linksync";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { makeTestLinkyStore } from "@linky-fit/linky-core/testing/linkyStore";
import { renderIntoDocument } from "../../../testUtils/renderIntoDocument";

const state: { settingsRepository: SettingsRepository | null } = vi.hoisted(
  (): { settingsRepository: SettingsRepository | null } => ({
    settingsRepository: null,
  }),
);

vi.mock("@linky-fit/linky-core/react/useLinksync", () => ({
  useSettingsRepository: () => {
    if (state.settingsRepository === null)
      throw new Error("settingsRepository not configured");
    return state.settingsRepository;
  },
}));

describe("usePersistContactsOnboardingDismissed", () => {
  it("skips writing when onboardingTutorial is already dismissed in Evolu", async () => {
    const { store } = makeTestLinkyStore(1);
    const repo = makeSettingsRepository(store);
    Effect.runSync(repo.set("onboardingTutorial", "dismissed"));
    const setSpy = vi.spyOn(repo, "set");
    state.settingsRepository = repo;

    const { usePersistContactsOnboardingDismissed } =
      await import("@linky-fit/linky-core/react/guide/useContactsOnboardingProgress");
    let trigger: (() => void) | null = null;
    const Probe = ({ onReady }: { onReady: (fn: () => void) => void }) => {
      onReady(usePersistContactsOnboardingDismissed());
      return null;
    };
    const view = await renderIntoDocument(
      <Probe
        onReady={(fn) => {
          trigger = fn;
        }}
      />,
    );
    if (trigger === null) throw new Error("expected callback");
    const run: () => void = trigger;
    run();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(setSpy).not.toHaveBeenCalled();
    await view.unmount();
  });

  it("persists dismissed once when onboardingTutorial is absent", async () => {
    const { store } = makeTestLinkyStore(2);
    const repo = makeSettingsRepository(store);
    const setSpy = vi.spyOn(repo, "set");
    state.settingsRepository = repo;

    const { usePersistContactsOnboardingDismissed } =
      await import("@linky-fit/linky-core/react/guide/useContactsOnboardingProgress");
    let trigger: (() => void) | null = null;
    const Probe = ({ onReady }: { onReady: (fn: () => void) => void }) => {
      onReady(usePersistContactsOnboardingDismissed());
      return null;
    };
    const view = await renderIntoDocument(
      <Probe
        onReady={(fn) => {
          trigger = fn;
        }}
      />,
    );
    if (trigger === null) throw new Error("expected callback");
    const run: () => void = trigger;
    run();
    await vi.waitFor(() => {
      expect(setSpy).toHaveBeenCalledTimes(1);
      expect(setSpy).toHaveBeenCalledWith("onboardingTutorial", "dismissed");
    });
    expect(Effect.runSync(repo.get("onboardingTutorial"))).toBe("dismissed");
    await view.unmount();
  });
});
