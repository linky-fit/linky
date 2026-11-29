/** The route the mocked expo-router hands the screen under test. */
export const testRoute: {
  params: Record<string, string>;
  pathname: string;
  focused: boolean;
} = { params: {}, pathname: "/contacts", focused: true };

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
