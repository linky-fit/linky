import { afterEach, vi } from "vitest";
import {
  setTestRouteFocused,
  setTestStack,
  subscribeTestRouteFocus,
  subscribeTestStack,
  TABS_ONLY,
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

afterEach(() => {
  setTestRouteFocused(true);
  setTestStack(TABS_ONLY);
});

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
    useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
    Redirect: vi.fn(() => null),
    useFocusEffect: () => {},
    useIsFocused: () =>
      useSyncExternalStore(subscribeTestRouteFocus, () => testRoute.focused),
    useLocalSearchParams: () => testRoute.params,
    usePathname: () => testRoute.pathname,
    useRootNavigationState: () => ({
      routes: [
        {
          state: {
            routes: [
              {
                name: "(app)",
                state: {
                  routes: useSyncExternalStore(
                    subscribeTestStack,
                    () => testRoute.stack,
                  ),
                },
              },
            ],
          },
        },
      ],
    }),
  };
});

vi.mock("react-native-safe-area-context", async () => {
  const { createContext, useContext } = await import("react");
  const SafeAreaInsetsContext = createContext({
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  });
  return {
    SafeAreaInsetsContext,
    useSafeAreaInsets: () => useContext(SafeAreaInsetsContext),
  };
});

vi.mock("expo-clipboard", () => ({
  setStringAsync: vi.fn(async () => true),
  getStringAsync: vi.fn(async () => ""),
}));
