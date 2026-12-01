// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vitest";

const useWalletInventory = vi.fn(() => ({
  operations: [{ id: "melt-1", kind: "melt", status: "pending" }],
  unspentProofs: [{ state: "held", operationId: "melt-1" }],
}));
vi.mock("@linky-fit/linky-core/react/wallet/useWalletInventory", () => ({
  useWalletInventory,
}));
const useAtomValue = vi.fn(() => "npub1session");
vi.mock("@linky-fit/linkstr-react", () => ({ useAtomValue }));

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
