// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

const worker = vi.hoisted(() => ({
  listen: vi.fn(() => () => {}),
  start: vi.fn(),
}));
vi.mock("./workerMessages.web", () => ({
  listenToServiceWorker: worker.listen,
}));
vi.mock("../platform/startServiceWorker.web", () => ({
  startServiceWorker: worker.start,
}));
vi.mock("../platform/pwaUpdate.web", () => ({
  holdUpdatesForWalletWorkInEveryTab: () => {},
}));

const loadEntry = async () => {
  vi.resetModules();
  await import("./startWorker");
};

beforeEach(() => {
  vi.stubGlobal("__DEV__", false);
  localStorage.clear();
  worker.listen.mockClear();
  worker.start.mockClear();
});

describe("the entry's service worker", () => {
  it("registers the worker and hears it on a normal start", async () => {
    await loadEntry();
    expect(worker.listen).toHaveBeenCalledOnce();
    expect(worker.start).toHaveBeenCalledOnce();
  });

  it("neither registers nor hears the worker while a sign-out is pending", async () => {
    localStorage.setItem("linky.logoutPending", "1");
    await loadEntry();
    expect(worker.listen).not.toHaveBeenCalled();
    expect(worker.start).not.toHaveBeenCalled();
  });
});
