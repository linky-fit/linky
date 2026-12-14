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
  const { useEffect, useSyncExternalStore } = await import("react");
  // Lazy so tests that do not load expo-router can mock packages routes.ts imports.
  const { routeOfPath, routes } = await import("../src/navigation/routes");
  return {
    router: {
      push: vi.fn(),
      replace: vi.fn(),
      navigate: vi.fn(),
      back: vi.fn(),
      canGoBack: () => true,
      canDismiss: () => false,
      dismiss: vi.fn(),
      dismissAll: vi.fn(),
    },
    useRouter: () => ({ back: vi.fn(), push: vi.fn(), replace: vi.fn() }),
    Redirect: vi.fn(() => null),
    useFocusEffect: (effect: () => void | (() => void)) =>
      useEffect(effect, [effect]),
    useIsFocused: () =>
      useSyncExternalStore(subscribeTestRouteFocus, () => testRoute.focused),
    useLocalSearchParams: () => testRoute.params,
    usePathname: () => testRoute.pathname,
    useNavigationContainerRef: () => {
      const rootState = () => {
        let stack: ReadonlyArray<{
          readonly name: string;
          readonly params?: Readonly<Record<string, string>>;
          readonly state?: {
            readonly index?: number;
            readonly routes?: ReadonlyArray<{ readonly name: string }>;
          };
        }> = testRoute.stack;
        if (stack === TABS_ONLY) {
          const current = routeOfPath(testRoute.pathname);
          if (current !== null) {
            const spec = routes[current.kind];
            if ("tab" in spec) {
              stack = [
                {
                  name: "(tabs)",
                  state: { index: 0, routes: [{ name: current.kind }] },
                },
              ];
            } else {
              const params: Record<string, string> = {};
              for (const [key, value] of Object.entries(current)) {
                if (key !== "kind" && typeof value === "string") {
                  params[key] = value;
                }
              }
              stack = [...TABS_ONLY, { name: spec.pattern.slice(1), params }];
            }
          }
        }
        return {
          routes: [
            {
              state: {
                routes: [
                  {
                    name: "(app)",
                    state: { routes: stack },
                  },
                ],
              },
            },
          ],
        };
      };
      return {
        getRootState: rootState,
        addListener: (event: string, listener: () => void) =>
          event === "state" ? subscribeTestStack(listener) : () => {},
      };
    },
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
