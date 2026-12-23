import { AtomRegistry } from "effect/reactivity";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toastCommandsAtom, toastsAtom, type PushToastOptions } from "./toasts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const push = (message: string, options?: PushToastOptions) => {
  const registry = AtomRegistry.make();
  const dismiss = registry.get(toastCommandsAtom).pushToast(message, options);
  return { dismiss, shown: () => registry.get(toastsAtom).length };
};

const actions = [{ label: "Undo", onClick: () => {} }];

it.each<[string, number, PushToastOptions | undefined, number]>([
  ["a short text", 10, undefined, 2_500],
  ["a longer text", 100, undefined, 6_000],
  ["a very long text", 300, undefined, 8_000],
  ["a short text with actions", 10, { actions }, 6_000],
  ["a very long text with actions", 300, { actions }, 8_000],
  ["a text with its own duration", 100, { durationMs: 5_000 }, 5_000],
])("shows %s for long enough to read it", (_, length, options, durationMs) => {
  const { shown } = push("x".repeat(length), options);
  vi.advanceTimersByTime(durationMs - 1);
  expect(shown()).toBe(1);
  vi.advanceTimersByTime(1);
  expect(shown()).toBe(0);
});

it("dismisses a toast early", () => {
  const { dismiss, shown } = push("Saved");
  dismiss();
  expect(shown()).toBe(0);
});
