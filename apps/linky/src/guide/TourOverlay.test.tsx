import { contactsGuideAtom } from "@linky-fit/linky-core/state/shell/guide";
import { makeTestAppRegistry } from "@linky-fit/linky-core/testing/appRegistry";
import { Button, TourTargets, useTourTarget } from "@linky-fit/ui";
import { act, useSyncExternalStore } from "react";
import { Dimensions } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "../../test/render";
import { TourOverlay } from "./ContactsTour";

let targetShown = true;
const listeners = new Set<() => void>();
const showTarget = (shown: boolean) => {
  targetShown = shown;
  listeners.forEach((listener) => listener());
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

function TopupButton() {
  return <Button ref={useTourTarget("wallet-topup")}>Receive</Button>;
}

function WalletWithTour() {
  const shown = useSyncExternalStore(subscribe, () => targetShown);
  return (
    <TourTargets>
      {shown ? <TopupButton /> : null}
      <TourOverlay />
    </TourTargets>
  );
}

/** The highlight's ring: Tamagui on the web styles it by atomic classes, the border's among them. */
const ring = () =>
  [...document.querySelectorAll<HTMLElement>("[aria-hidden=true]")].find(
    (element) => element.classList.contains("_btc-accent"),
  );

const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 200)));

const button = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent === name,
  );

beforeEach(() => {
  targetShown = true;
  Element.prototype.scrollIntoView = vi.fn();
  vi.spyOn(Dimensions, "get").mockReturnValue({
    width: 390,
    height: 844,
    scale: 1,
    fontScale: 1,
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ x: 20, y: 500, width: 160, height: 56 }),
  );
});

afterEach(() => vi.restoreAllMocks());

const startTopup = () => {
  const registry = makeTestAppRegistry();
  registry.set(contactsGuideAtom, {
    doneAtStart: false,
    step: 1,
    task: "topup",
  });
  return registry;
};

describe("TourOverlay", () => {
  it("explains the step and rings its target", async () => {
    await render(<WalletWithTour />, startTopup());
    await settle();
    const explanation = document.querySelector("[aria-live=polite]");
    expect(explanation?.textContent).toContain("Receive");
    expect(explanation?.textContent).toContain("2 / 5");
    expect(ring()?.classList).toContain("_top-492px");
    expect(ring()?.classList).toContain("_left-12px");
  });

  it("drops the ring but keeps the step once the target is gone", async () => {
    const registry = startTopup();
    await render(<WalletWithTour />, registry);
    await settle();
    expect(ring()).toBeDefined();
    await act(async () => showTarget(false));
    await settle();
    expect(ring()).toBeUndefined();
    expect(registry.get(contactsGuideAtom)?.step).toBe(1);
  });

  it("steps back and on, and skip ends the tour", async () => {
    const registry = startTopup();
    await render(<WalletWithTour />, registry);
    await act(async () => button("Next")?.click());
    expect(registry.get(contactsGuideAtom)?.step).toBe(2);
    await act(async () => button("Back")?.click());
    expect(registry.get(contactsGuideAtom)?.step).toBe(1);
    await act(async () => button("Skip")?.click());
    expect(registry.get(contactsGuideAtom)).toBeNull();
    expect(document.querySelector("[role=dialog]")).toBeNull();
  });

  it("finishes on the last step with Done", async () => {
    const registry = makeTestAppRegistry();
    registry.set(contactsGuideAtom, {
      doneAtStart: false,
      step: 1,
      task: "message",
    });
    await render(<WalletWithTour />, registry);
    await act(async () => button("Done")?.click());
    expect(registry.get(contactsGuideAtom)).toBeNull();
  });
});
