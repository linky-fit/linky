// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from "vitest";

const loadHooks = async (isE2e: boolean) => {
  vi.doMock("../platform/config", () => ({
    appConfig: { isE2e, isDev: true },
  }));
  await import("./hooks");
};

beforeEach(() => {
  vi.resetModules();
  delete window.__linkyE2E;
});

it("exposes the hooks only in an e2e build, not in a development one", async () => {
  await loadHooks(false);
  expect(window.__linkyE2E).toBeUndefined();

  vi.resetModules();
  await loadHooks(true);
  expect(window.__linkyE2E?.shellMounts()).toBe(0);
  expect(window.__linkyE2E?.melts()).toEqual([]);
});
