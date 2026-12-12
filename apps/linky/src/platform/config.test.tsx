import { afterEach, expect, it, vi } from "vitest";

vi.mock("expo-constants", () => ({ default: {} }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.doUnmock("react-native");
  vi.resetModules();
});

it.each([
  ["ios", null, "https://app.linky.fit"],
  ["android", null, "https://app.linky.fit"],
  ["web", "", ""],
] as const)(
  "configures the LNURL and NIP-05 proxy on %s",
  async (os, proxy, api) => {
    vi.stubGlobal("__DEV__", false);
    vi.doMock("react-native", () => ({ Platform: { OS: os } }));
    const { appConfig, appApiOrigin } = await import("./config");

    expect(appConfig.lnurlProxyOrigin).toBe(proxy);
    expect(appApiOrigin).toBe(api);
  },
);
