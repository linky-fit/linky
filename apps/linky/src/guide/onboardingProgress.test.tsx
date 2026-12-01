import { RegistryContext } from "@linky-fit/linkstr-react";
import { useContactsOnboardingProgress } from "@linky-fit/linky-core/react/guide/useContactsOnboardingProgress";
import {
  makeTestAppRegistry,
  memoryKvPorts,
} from "@linky-fit/linky-core/testing/appRegistry";
import { CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY } from "@linky-fit/linky-core/utils/constants";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NO_BEACON } from "./onboarding";

type Progress = ReturnType<typeof useContactsOnboardingProgress>;

/** The shell's checklist upkeep as the Expo app runs it: no beacon, the device's key-value store. */
const setup = (initial: Record<string, string> = {}) => {
  const { items, ports } = memoryKvPorts(initial);
  const registry = makeTestAppRegistry({ ports });
  const persist = vi.fn();
  const stopGuide = vi.fn();
  const seen: Progress[] = [];
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  function Shell({ dismissedSynced }: { readonly dismissedSynced: boolean }) {
    seen.push(
      useContactsOnboardingProgress({
        beacon: NO_BEACON,
        cashuBalance: 0,
        contactsCount: 0,
        contactsOnboardingDismissedSynced: dismissedSynced,
        contactsOnboardingHasBackedUpKeys: false,
        contactsOnboardingHasPaid: false,
        contactsOnboardingHasSentMessage: false,
        persistContactsOnboardingDismissed: persist,
        routeKind: "contacts",
        stopContactsGuide: stopGuide,
        t: (key) => key,
      }),
    );
    return null;
  }
  const render = (dismissedSynced: boolean) =>
    act(() => {
      root.render(
        <RegistryContext.Provider value={registry}>
          <Shell dismissedSynced={dismissedSynced} />
        </RegistryContext.Provider>,
      );
    });
  unmounts.push(() => act(() => root.unmount()));
  return { items, persist, render, seen, stopGuide };
};

const unmounts: Array<() => void> = [];
afterEach(() => unmounts.splice(0).forEach((unmount) => unmount()));

describe("the onboarding progress in the Expo app", () => {
  it("mirrors a dismissal this device kept into the synced setting", () => {
    const { persist, render, seen } = setup({
      [CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY]: "1",
    });
    render(false);
    expect(seen.at(-1)?.showContactsOnboarding).toBe(false);
    expect(persist).toHaveBeenCalled();
  });

  it("adopts a dismissal synced from another device under the Vite app's key", () => {
    const { items, render, seen, stopGuide } = setup();
    render(false);
    expect(seen.at(-1)?.showContactsOnboarding).toBe(true);
    render(true);
    expect(seen.at(-1)?.showContactsOnboarding).toBe(false);
    expect(items.get(CONTACTS_ONBOARDING_DISMISSED_STORAGE_KEY)).toBe("1");
    expect(stopGuide).toHaveBeenCalled();
  });

  it("lists no beacon task, as the beacon is not built here", () => {
    const { render, seen } = setup();
    render(false);
    expect(
      seen.at(-1)?.contactsOnboardingTasks.tasks.map((task) => task.key),
    ).not.toContain("beacon");
  });
});
