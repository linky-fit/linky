import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loadUpdate = async () => {
  vi.resetModules();
  return import("./pwaUpdate");
};

const deferred = () => {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
};

describe("PWA update", () => {
  const reload = vi.fn();

  beforeEach(() => {
    reload.mockReset();
    vi.stubGlobal("location", { reload });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("holds the update back until wallet work, including work queued meanwhile, settles", async () => {
    const update = await loadUpdate();
    const updateServiceWorker = vi.fn(() => Promise.resolve());
    update.recordRegistered(updateServiceWorker);
    const first = deferred();
    update.deferUpdateWhile(first.promise);

    const applied = update.applyUpdate();
    const queued = deferred();
    update.deferUpdateWhile(queued.promise);
    first.resolve();
    await first.promise;
    await Promise.resolve();
    expect(updateServiceWorker).not.toHaveBeenCalled();

    queued.resolve();
    await applied;
    expect(updateServiceWorker).toHaveBeenCalledWith(true);
  });
});
