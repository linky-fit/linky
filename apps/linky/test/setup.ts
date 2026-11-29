import { afterEach, vi } from "vitest";
import {
  setTestRouteFocused,
  subscribeTestRouteFocus,
  testRoute,
} from "./route";

// React's act() only works when the test environment opts in.
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom has no matchMedia, and Tamagui reads it at module load.
window.matchMedia = (media: string): MediaQueryList => ({
  matches: false,
  media,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});

afterEach(() => setTestRouteFocused(true));

// Screens render outside a navigator; they read their route from `testRoute`.
vi.mock("expo-router", async () => {
  const { useSyncExternalStore } = await import("react");
  return {
    router: {
      push: vi.fn(),
      replace: vi.fn(),
      navigate: vi.fn(),
      back: vi.fn(),
      canGoBack: () => true,
      canDismiss: () => false,
      dismissAll: vi.fn(),
    },
    Redirect: vi.fn(() => null),
    useFocusEffect: () => {},
    useIsFocused: () =>
      useSyncExternalStore(subscribeTestRouteFocus, () => testRoute.focused),
    useLocalSearchParams: () => testRoute.params,
    usePathname: () => testRoute.pathname,
    // The tabs sit at the bottom of the signed-in stack, as after a normal start.
    useRootNavigationState: () => ({
      routes: [
        {
          state: {
            routes: [
              { name: "(app)", state: { routes: [{ name: "(tabs)" }] } },
            ],
          },
        },
      ],
    }),
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
  getStringAsync: vi.fn(async () => ""),
}));
