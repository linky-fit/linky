import { afterEach, describe, expect, it, vi } from "vitest";
import { getCachedPreview, loadLinkPreview } from "./linkPreview";

const page = {
  title: "Linky",
  siteName: "linky.fit",
  url: "https://linky.fit/",
  description: null,
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("link previews", () => {
  it("asks the app's endpoint once per URL however many messages show it", async () => {
    const fetchMock = vi.fn(async () => Response.json(page));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://linky.fit/once";

    const [first, second] = await Promise.all([
      loadLinkPreview(url, "https://app.linky.fit"),
      loadLinkPreview(url, "https://app.linky.fit"),
    ]);
    await loadLinkPreview(url, "https://app.linky.fit");

    expect(fetchMock.mock.calls).toEqual([
      [
        `https://app.linky.fit/api/link-preview?url=${encodeURIComponent(url)}`,
        { headers: { Accept: "application/json" } },
      ],
    ]);
    expect(first).toMatchObject({ title: "Linky", imageUrl: null });
    expect(second).toBe(first);
  });

  it("asks again for a URL that had no preview only after a minute", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(async () => new Response("", { status: 422 }));
    vi.stubGlobal("fetch", fetchMock);
    const url = "https://linky.fit/missing";

    expect(await loadLinkPreview(url, "")).toBeNull();
    expect(getCachedPreview(url)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(getCachedPreview(url)).toBeUndefined();
    await loadLinkPreview(url, "");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
