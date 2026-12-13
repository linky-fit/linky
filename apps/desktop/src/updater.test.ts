import { afterEach, expect, it, vi } from "vitest";
import { fetchAvailableUpdate } from "./updater";

const api = "https://api.github.com/repos/linky-fit/linky/releases/";
const download = "https://github.com/linky-fit/linky/releases/download/";
const dmg = "linky-mac-arm64.dmg";

const release = (tag: string, label: string | null = null) => {
  const url = download + tag + "/" + dmg;
  const fetch = vi.fn<typeof globalThis.fetch>(() =>
    Promise.resolve(
      Response.json({
        tag_name: tag,
        assets: [{ name: dmg, label, browser_download_url: url }],
      }),
    ),
  );
  vi.stubGlobal("fetch", fetch);
  return { fetch, url };
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it("checks latest and orders Production versions numerically", async () => {
  const { fetch, url } = release("linky-v26.10.1");
  expect(await fetchAvailableUpdate("Production", "26.9.21")).toEqual({
    version: "26.10.1",
    downloadUrl: url,
  });
  expect(fetch.mock.calls[0][0]).toBe(api + "latest");
  expect(await fetchAvailableUpdate("Production", "26.10.1")).toBeNull();
  expect(await fetchAvailableUpdate("Production", "26.10.2")).toBeNull();
});

it("offers the stable DMG again when leaving Nightly", async () => {
  release("linky-v26.12.2");
  expect(
    await fetchAvailableUpdate("Production", "26.12.2-nightly.12"),
  ).toMatchObject({ version: "26.12.2" });
});

it("uses the Nightly build number independently of the release version", async () => {
  const { fetch, url } = release(
    "desktop-nightly",
    "26.12.2-nightly.10 (abcdef)",
  );
  for (const installed of ["26.12.2", "26.12.2-nightly.9"]) {
    expect(await fetchAvailableUpdate("Nightly", installed)).toEqual({
      version: "26.12.2-nightly.10",
      downloadUrl: url,
    });
  }
  expect(fetch.mock.calls[0][0]).toBe(api + "tags/desktop-nightly");
  expect(
    await fetchAvailableUpdate("Nightly", "26.12.2-nightly.10"),
  ).toBeNull();
  expect(
    await fetchAvailableUpdate("Nightly", "26.12.2-nightly.11"),
  ).toBeNull();
});

it("never offers a release from the other channel or a malformed Nightly", async () => {
  release("desktop-nightly", "26.12.2-nightly.10 (abcdef)");
  expect(await fetchAvailableUpdate("Production", "26.9.21")).toBeNull();
  release("linky-v26.12.2");
  expect(await fetchAvailableUpdate("Nightly", "26.9.21")).toBeNull();
  release("desktop-nightly", "26.12.2");
  expect(await fetchAvailableUpdate("Nightly", "26.9.21")).toBeNull();
});
