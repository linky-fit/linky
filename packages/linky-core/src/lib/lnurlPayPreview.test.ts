import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { loadLnurlPayPreview, recentLnurlPayPreview } from "./lnurlPayPreview";

const payRequest = (minSendable = 1_000, maxSendable = 100_000) =>
  Response.json({
    callback: "https://example.com/callback",
    maxSendable,
    metadata: '[["text/plain","payment"]]',
    minSendable,
    tag: "payRequest",
  });

const fetchMock = vi.fn<typeof fetch>();

// Previews outlive a test as they outlive a screen, so each test pays its own address.
let target = "";
let tests = 0;
beforeEach(() => {
  target = `user${++tests}@example.com`;
  vi.useFakeTimers();
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset().mockImplementation(async () => payRequest());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares a lookup in flight and reuses its preview for a minute", async () => {
  const [first, second] = await Promise.all([
    loadLnurlPayPreview(target, null),
    loadLnurlPayPreview(target, null),
  ]);
  expect(second).toBe(first);

  vi.advanceTimersByTime(59_999);
  expect(recentLnurlPayPreview(target, null)).toBe(first);
  expect(await loadLnurlPayPreview(target, null)).toBe(first);
  expect(fetchMock).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(1);
  expect(recentLnurlPayPreview(target, null)).toBeNull();
  await loadLnurlPayPreview(target, null);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("looks up another target or another proxy on its own", async () => {
  await loadLnurlPayPreview(target, null);
  await loadLnurlPayPreview(`other-${target}`, null);
  await loadLnurlPayPreview(target, "https://proxy.example");
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("asks again after a failed lookup", async () => {
  fetchMock.mockImplementationOnce(async () =>
    Response.json({ status: "ERROR", reason: "Service is busy" }),
  );
  await expect(loadLnurlPayPreview(target, null)).rejects.toThrow(
    "Service is busy",
  );
  await expect(loadLnurlPayPreview(target, null)).resolves.toMatchObject({
    maxSendableSat: 100,
  });
});

it("asks for a fixed amount each time, since its price can change", async () => {
  fetchMock
    .mockImplementationOnce(async () => payRequest(50_000, 50_000))
    .mockImplementationOnce(async () => payRequest(51_000, 51_000));
  await loadLnurlPayPreview(target, null);
  expect(recentLnurlPayPreview(target, null)).toBeNull();
  await expect(loadLnurlPayPreview(target, null)).resolves.toMatchObject({
    minSendableSat: 51,
  });
});
