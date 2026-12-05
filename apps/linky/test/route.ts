/** A screen of the signed-in stack, as expo-router's navigation state names it. */
export interface TestStackRoute {
  readonly name: string;
  readonly params?: Record<string, string>;
}

/** The tabs at the bottom of the signed-in stack, as after a normal start. */
export const TABS_ONLY: ReadonlyArray<TestStackRoute> = [{ name: "(tabs)" }];

/** The route the mocked expo-router hands the screen under test. */
export const testRoute: {
  params: Record<string, string>;
  pathname: string;
  focused: boolean;
  stack: ReadonlyArray<TestStackRoute>;
} = { params: {}, pathname: "/contacts", focused: true, stack: TABS_ONLY };

const focusListeners = new Set<() => void>();

/** What the mocked `useIsFocused` subscribes to. */
export const subscribeTestRouteFocus = (listener: () => void) => {
  focusListeners.add(listener);
  return () => {
    focusListeners.delete(listener);
  };
};

/** Moves the screen under test in front of, or behind, another screen. */
export const setTestRouteFocused = (focused: boolean): void => {
  testRoute.focused = focused;
  focusListeners.forEach((listener) => listener());
};

const stackListeners = new Set<() => void>();

/** What the mocked `useRootNavigationState` subscribes to. */
export const subscribeTestStack = (listener: () => void) => {
  stackListeners.add(listener);
  return () => {
    stackListeners.delete(listener);
  };
};

/** Shows `stack` as the signed-in stack, as expo-router does once it applied a navigation. */
export const setTestStack = (stack: ReadonlyArray<TestStackRoute>): void => {
  testRoute.stack = stack;
  stackListeners.forEach((listener) => listener());
};
