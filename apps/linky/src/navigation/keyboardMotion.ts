import type { RevealProgress } from "@linky-fit/ui";
import type { Route } from "./routes";

const noop = () => {};
export const useKeyboardMoving = (): boolean => false;
export const useKeyboardRevealSync = (): {
  readonly progress: RevealProgress | undefined;
  readonly arm: () => void;
} => ({
  progress: undefined,
  arm: noop,
});
export const useBackFallback = (_from: Route, _onBack?: () => void): void => {
  void _from;
  void _onBack;
};
