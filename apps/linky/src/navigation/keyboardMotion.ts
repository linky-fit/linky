import type { RevealProgress } from "@linky-fit/ui";

// The browser resizes the page for its keyboard instead of animating the app's layout.
export const useKeyboardMoving = (): boolean => false;

const noop = () => {};

export const useKeyboardRevealSync = (): {
  readonly progress: RevealProgress | undefined;
  readonly arm: () => void;
} => ({ progress: undefined, arm: noop });
