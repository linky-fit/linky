import { vi } from "vitest";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const noop = () => {};
window.matchMedia = (media: string): MediaQueryList => ({
  matches: false,
  media,
  onchange: null,
  addEventListener: noop,
  removeEventListener: noop,
  addListener: noop,
  removeListener: noop,
  dispatchEvent: () => false,
});
const tabsState = {
  routes: [
    {
      state: {
        routes: [
          {
            name: "(app)",
            state: {
              routes: [
                {
                  name: "(tabs)",
                  state: { index: 0, routes: [{ name: "contacts" }] },
                },
              ],
            },
          },
        ],
      },
    },
  ],
};
vi.mock("expo-router", () => ({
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
  useFocusEffect: noop,
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  usePathname: () => "/contacts",
  useNavigationContainerRef: () => ({
    getRootState: () => tabsState,
    addListener: () => noop,
  }),
  useRootNavigationState: () => tabsState,
}));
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
