import { expect, mock, test } from "bun:test";
import eas from "../../apps/linky/eas.json";
import { publish } from "./play";

const edits =
  "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/fit.linky.app/edits";
const edit = `${edits}/123`;
const beta = `${edit}/tracks/beta`;
const draft = { status: "draft", versionCodes: ["42"] };
const notes = [
  { language: "en-US", text: "English" },
  { language: "cs-CZ", text: "Česky" },
];

function play(releases: readonly unknown[], track = "beta") {
  const request = mock(async (method: string, url: string, _data?: unknown) => {
    if (url === edits) return { id: "123" };
    if (method === "GET") return { track, releases };
  });
  return { request, run: () => publish(request, "42", "26.12.2", notes) };
}

test("EAS only stages an open testing draft", () => {
  expect(eas.submit["play-release"].android).toMatchObject({
    track: "beta",
    releaseStatus: "draft",
  });
});

test("publish just the matching draft with both translations", async () => {
  const { request, run } = play([
    { status: "completed", versionCodes: ["40"] },
    draft,
  ]);
  await run();
  expect(request.mock.calls).toEqual([
    ["POST", edits, {}],
    ["GET", beta],
    [
      "PUT",
      beta,
      {
        track: "beta",
        releases: [
          {
            name: "26.12.2",
            status: "completed",
            versionCodes: ["42"],
            releaseNotes: notes,
          },
        ],
      },
    ],
    ["POST", `${edit}:commit`],
  ]);
});

test("retry discards the edit if the same version was already released", async () => {
  const { request, run } = play([{ ...draft, status: "completed" }]);
  await run();
  expect(request.mock.calls).toEqual([
    ["POST", edits, {}],
    ["GET", beta],
    ["DELETE", edit],
  ]);
});

test.each([
  { reason: "production", releases: [draft], track: "production" },
  { reason: "missing draft", releases: [] },
  { reason: "wrong build", releases: [{ ...draft, versionCodes: ["41"] }] },
  {
    reason: "extra build",
    releases: [{ ...draft, versionCodes: ["41", "42"] }],
  },
  { reason: "multiple drafts", releases: [draft, draft] },
  {
    reason: "concurrent rollout",
    releases: [draft, { status: "inProgress", versionCodes: ["40"] }],
  },
  {
    reason: "newer build",
    releases: [draft, { status: "completed", versionCodes: ["100"] }],
  },
  {
    reason: "invalid code",
    releases: [draft, { status: "completed", versionCodes: ["NaN"] }],
  },
])(
  "reject $reason before updating or committing",
  async ({ releases, track }) => {
    const { request, run } = play(releases, track);
    await expect(run()).rejects.toThrow();
    expect(request.mock.calls).toEqual([
      ["POST", edits, {}],
      ["GET", beta],
    ]);
  },
);

test("do not commit a failed update", async () => {
  const { request, run } = play([draft]);
  request
    .mockImplementationOnce(async () => ({ id: "123" }))
    .mockImplementationOnce(async () => ({ track: "beta", releases: [draft] }))
    .mockRejectedValueOnce(new Error("Update failed"));
  await expect(run()).rejects.toThrow("Update failed");
  expect(request).toHaveBeenCalledTimes(3);
});
