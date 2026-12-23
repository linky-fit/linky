import { expect, mock, test } from "bun:test";
import { publish } from "./testflight";

const valid = { id: "apple-id", attributes: { processingState: "VALID" } };
const english = {
  id: "existing",
  attributes: { locale: "en-US", whatsNew: "old" },
};
const notes = { "en-US": "English", cs: "Česky" };

function apple(builds: unknown[], localizations: unknown[] = []) {
  const request = mock(
    async (method: string, path: string, _body?: unknown) => {
      if (method === "GET")
        return { data: path.startsWith("builds?") ? builds : localizations };
    },
  );
  return { request, run: () => publish(request, "26.12.2", "22", notes) };
}

test("target the submitted iOS build, update English and add Czech", async () => {
  const { request, run } = apple([valid], [english]);
  expect(await run()).toBe(true);
  const query = new URLSearchParams(request.mock.calls[0][1].split("?")[1]);
  expect(Object.fromEntries(query)).toMatchObject({
    "filter[app]": "6785295490",
    "filter[version]": "22",
    "filter[preReleaseVersion.version]": "26.12.2",
    "filter[preReleaseVersion.platform]": "IOS",
  });
  expect(request.mock.calls.slice(1)).toEqual([
    ["GET", "builds/apple-id/betaBuildLocalizations?limit=200"],
    [
      "PATCH",
      "betaBuildLocalizations/existing",
      {
        data: {
          type: "betaBuildLocalizations",
          id: "existing",
          attributes: { whatsNew: "English" },
        },
      },
    ],
    [
      "POST",
      "betaBuildLocalizations",
      {
        data: {
          type: "betaBuildLocalizations",
          attributes: { locale: "cs", whatsNew: "Česky" },
          relationships: {
            build: { data: { type: "builds", id: "apple-id" } },
          },
        },
      },
    ],
  ]);
});

test("never write notes for an ambiguous or failed build", async () => {
  for (const builds of [
    [valid, valid],
    [{ ...valid, attributes: { processingState: "INVALID" } }],
  ]) {
    const { request, run } = apple(builds);
    await expect(run()).rejects.toThrow();
    expect(request).toHaveBeenCalledTimes(1);
  }
});
