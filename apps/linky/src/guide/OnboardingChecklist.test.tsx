import {
  contactsGuideAtom,
  contactsOnboardingCelebratingAtom,
  contactsOnboardingDismissedAtom,
} from "@linky-fit/linky-core/state/shell/guide";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { testRoute } from "../../test/route";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { TutorialScreen } from "./TutorialScreen";

const onboarding = vi.hoisted(() => ({
  dismiss: vi.fn(),
  tasks: {
    done: 1,
    percent: 33,
    total: 3,
    tasks: [
      { done: true, key: "add_contact", label: "Completed task" },
      { done: false, key: "topup", label: "Next task" },
      { done: false, key: "pay", label: "Later task" },
    ],
  },
}));

vi.mock("./onboarding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./onboarding")>()),
  useDismissChecklist: () => onboarding.dismiss,
  useOnboardingTasks: () => onboarding.tasks,
}));

const button = (container: HTMLElement, name: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) =>
      candidate.textContent === name ||
      candidate.getAttribute("aria-label") === name,
  );

afterEach(() => {
  onboarding.dismiss.mockClear();
  testRoute.pathname = "/contacts";
});

describe("OnboardingChecklist", () => {
  it("shows only the first task left and starts its tour", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(<OnboardingChecklist />, registry);
    expect(container.textContent).toContain("Next task");
    expect(container.textContent).not.toContain("Completed task");
    expect(container.textContent).not.toContain("Later task");
    expect(container.textContent).toContain("Completed 1/3");

    await act(async () => button(container, "Show how")?.click());
    expect(registry.get(contactsGuideAtom)).toEqual({
      doneAtStart: false,
      step: 0,
      task: "topup",
    });
  });

  it("hides itself on request", async () => {
    const container = await render(<OnboardingChecklist />);
    await act(async () => button(container, "Hide checklist")?.click());
    expect(onboarding.dismiss).toHaveBeenCalledOnce();
  });

  it("celebrates once every task is done", async () => {
    const registry = makeTestAppRegistry();
    registry.set(contactsOnboardingCelebratingAtom, true);
    const container = await render(<OnboardingChecklist />, registry);
    expect(container.textContent).toContain("All set!");
    expect(button(container, "Show how")).toBeUndefined();
  });

  it("stays away once dismissed, and off every screen but the contacts tab", async () => {
    const dismissed = makeTestAppRegistry();
    dismissed.set(contactsOnboardingDismissedAtom, true);
    expect((await render(<OnboardingChecklist />, dismissed)).textContent).toBe(
      "",
    );
    testRoute.pathname = "/settings";
    expect((await render(<OnboardingChecklist />)).textContent).toBe("");
  });
});

describe("TutorialScreen", () => {
  it("replays a task's tour from its Show how, done or not", async () => {
    const registry = makeTestAppRegistry();
    const container = await render(<TutorialScreen />, registry);
    const row = (key: string) =>
      container.querySelector<HTMLElement>(
        `[data-testid="tutorial-task-${key}"]`,
      );
    expect(row("pay")?.textContent).toContain("Later task");

    await act(async () => row("pay")?.querySelector("button")?.click());
    expect(registry.get(contactsGuideAtom)).toMatchObject({
      task: "pay",
      doneAtStart: false,
    });

    await act(async () => row("add_contact")?.querySelector("button")?.click());
    expect(registry.get(contactsGuideAtom)).toMatchObject({
      task: "add_contact",
      doneAtStart: true,
    });
  });
});
