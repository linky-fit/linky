// @vitest-environment jsdom
import { router } from "expo-router";
import { act, createContext, createElement } from "react";
import { createRoot } from "react-dom/client";
import { createInspectorStore } from "@linky-fit/linky-core/inspector/inspectorStore";
import { beforeEach, expect, it, vi } from "vitest";
import { pathOf } from "../navigation/routes";

const inspectorStore = createInspectorStore();
vi.mock("../inspector/appInspector", () => ({
  appInspector: { store: inspectorStore },
}));

const useWalletInventory = vi.fn(() => ({
  operations: [{ id: "melt-1", kind: "melt", status: "pending" }],
  unspentProofs: [{ state: "held", operationId: "melt-1" }],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory,
}));
const useAtomValue = vi.fn(() => "npub1session");
vi.mock("@linky-fit/linkstr-react", () => ({
  useAtomValue,
  RegistryContext: createContext(null),
}));
vi.mock("expo-router", () => ({
  router: {
    push: vi.fn(),
    navigate: vi.fn(),
    canDismiss: () => true,
    dismissAll: vi.fn(),
  },
}));

const loadHooks = async (isE2e: boolean) => {
  vi.doMock("../platform/config", () => ({
    appConfig: { isE2e, isDev: true },
  }));
  return import("./hooks");
};

const renderShell = async (useHook: () => void) => {
  const Shell = () => {
    useHook();
    return null;
  };
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(createElement(Shell)));
  await act(async () => root.unmount());
};

beforeEach(() => {
  vi.resetModules();
  useWalletInventory.mockClear();
  useAtomValue.mockClear();
  vi.mocked(router.push).mockClear();
  vi.mocked(router.navigate).mockClear();
  vi.mocked(router.dismissAll).mockClear();
  localStorage.clear();
  delete window.__linkyE2E;
});

it("exposes the hooks only in an e2e build, not in a development one", async () => {
  await loadHooks(false);
  expect(window.__linkyE2E).toBeUndefined();

  vi.resetModules();
  await loadHooks(true);
  expect(window.__linkyE2E?.shellMounts()).toBe(0);
  expect(window.__linkyE2E?.melts()).toEqual([]);
  expect(window.__linkyE2E?.npub()).toBeNull();
  expect(await window.__linkyE2E?.hydrated()).toBe(false);
});

it("reads the live inspector timeline's rows by channel and tag", async () => {
  await loadHooks(true);
  const row = (channel: "evolu.sync" | "app.log", tag: string) => ({
    at: 1,
    channel,
    tag,
    summary: tag,
    links: {},
    payload: {},
  });
  inspectorStore.append("app-1", [
    row("evolu.sync", "WriteSlow"),
    row("evolu.sync", "Synced"),
    row("app.log", "WriteSlow"),
  ]);

  expect(
    window.__linkyE2E
      ?.inspectorRows({ channel: "evolu.sync", tag: "WriteSlow" })
      .map(({ channel, tag }) => `${channel} ${tag}`),
  ).toEqual(["evolu.sync WriteSlow"]);
  expect(window.__linkyE2E?.inspectorRows()).toHaveLength(3);
});

it("resolves an old route to the path this device salts, and opens it in the app as a link or the tab bar would", async () => {
  await loadHooks(true);
  const shown = window.__linkyE2E?.routePath("chat/contact-1");
  const salt = localStorage.getItem("linky.deviceSalt") ?? "";
  const path = pathOf({ kind: "chat", id: "contact-1" }, salt);

  expect(shown).toBe(path.slice(1));
  expect(window.__linkyE2E?.routePath("settings")).toBe("settings");
  window.__linkyE2E?.navigate("chat/contact-1");
  expect(router.push).toHaveBeenCalledWith(path);
  expect(router.dismissAll).not.toHaveBeenCalled();
  window.__linkyE2E?.navigate("wallet");
  expect(router.dismissAll).toHaveBeenCalled();
  expect(router.navigate).toHaveBeenCalledWith("/wallet");
  expect(() => window.__linkyE2E?.navigate("add/npub1x")).toThrow();

  window.history.replaceState(null, "", path);
  vi.mocked(router.push).mockClear();
  window.__linkyE2E?.navigate("chat/contact-1");
  expect(router.push).not.toHaveBeenCalled();
});

it("reads the wallet's melts only in an e2e build", async () => {
  await renderShell((await loadHooks(false)).useE2eMelts);
  expect(useWalletInventory).not.toHaveBeenCalled();

  vi.resetModules();
  await renderShell((await loadHooks(true)).useE2eMelts);
  expect(window.__linkyE2E?.melts()).toEqual([
    { status: "pending", heldProofs: 1 },
  ]);
});

it("reads the session's npub only in an e2e build", async () => {
  await renderShell((await loadHooks(false)).useE2eNpub);
  expect(useAtomValue).not.toHaveBeenCalled();

  vi.resetModules();
  await renderShell((await loadHooks(true)).useE2eNpub);
  expect(window.__linkyE2E?.npub()).toBe("npub1session");
});
