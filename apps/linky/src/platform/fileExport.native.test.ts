import { afterEach, describe, expect, it, vi } from "vitest";

/** The phone's cache as paths to contents; a directory is every path under it. */
const disk = vi.hoisted(() => ({ files: new Map<string, string>() }));
const shared = vi.hoisted(() => vi.fn<(uri: string) => Promise<void>>());
const picked = vi.hoisted(() => ({
  uri: "file:///cache/DocumentPicker/backup.txt",
}));

vi.mock("expo-file-system", () => {
  type Part = string | { readonly uri: string };
  const pathOf = (parts: ReadonlyArray<Part>) =>
    parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
  class Directory {
    readonly uri: string;
    constructor(...parts: Part[]) {
      this.uri = pathOf(parts);
    }
    get exists() {
      return [...disk.files.keys()].some((path) =>
        path.startsWith(`${this.uri}/`),
      );
    }
    create() {}
    delete() {
      for (const path of [...disk.files.keys()])
        if (path.startsWith(`${this.uri}/`)) disk.files.delete(path);
    }
  }
  class File {
    readonly uri: string;
    constructor(...parts: Part[]) {
      this.uri = pathOf(parts);
    }
    get parentDirectory() {
      return new Directory(this.uri.slice(0, this.uri.lastIndexOf("/")));
    }
    get exists() {
      return disk.files.has(this.uri);
    }
    create() {
      disk.files.set(this.uri, "");
    }
    // As on the phones, the write lands on a later tick.
    async write(content: string) {
      await new Promise((resolve) => setTimeout(resolve, 0));
      disk.files.set(this.uri, content);
    }
    async text() {
      return disk.files.get(this.uri) ?? "";
    }
    delete() {
      disk.files.delete(this.uri);
    }
  }
  return { Directory, File, Paths: { cache: { uri: "file:///cache" } } };
});
vi.mock("expo-sharing", () => ({ shareAsync: shared }));
const sheet = vi.hoisted(() => ({ reportsDone: false }));
vi.mock("./shareSheetDone", () => ({
  get shareSheetReportsDone() {
    return sheet.reportsDone;
  },
}));
// Metro gives the phone modules the phone side of the split; Vitest would give them the web side.
vi.mock("./fileExport", () => import("./fileExport.native"));
vi.mock("expo-document-picker", () => ({
  getDocumentAsync: async () => ({
    canceled: false,
    assets: [{ uri: picked.uri }],
  }),
}));

import { appDataFiles } from "./appDataFiles.native";
import { saveFile } from "./fileExport.native";
import { clearLocalFileCopies } from "./localFiles.native";

afterEach(() => {
  disk.files.clear();
  shared.mockClear();
});

describe("files on phones", () => {
  it("hands the share sheet a file whose bytes are already written", async () => {
    const seen: Array<string | undefined> = [];
    shared.mockImplementationOnce(async (uri) => {
      seen.push(disk.files.get(uri));
    });
    await saveFile({
      bytes: "%PDF-1",
      fileName: "a.pdf",
      type: "application/pdf",
      title: "PDF",
    });
    expect(seen).toEqual(["%PDF-1"]);
  });

  it("hands every file over from a folder of its own, which Android keeps for the receiving app until the next start", async () => {
    sheet.reportsDone = false;
    const image = { bytes: "jpeg", type: "image/jpeg", title: "Image" };
    await saveFile({ ...image, fileName: "linky-image.jpg" });
    await saveFile({ ...image, fileName: "linky-image.jpg" });

    const [first, second] = shared.mock.calls.map(([uri]) => uri);
    expect(first).toMatch(
      /^file:\/\/\/cache\/linky-exports\/[^/]+\/linky-image\.jpg$/,
    );
    expect(second).not.toBe(first);
    expect([...disk.files.keys()].sort()).toEqual([first, second].sort());
  });

  it("deletes the copy once the iOS share sheet is done with it", async () => {
    sheet.reportsDone = true;
    try {
      await saveFile({
        bytes: "jpeg",
        fileName: "linky-image.jpg",
        type: "image/jpeg",
        title: "Image",
      });
      expect(shared).toHaveBeenCalledOnce();
      expect([...disk.files.keys()]).toEqual([]);
    } finally {
      sheet.reportsDone = false;
    }
  });

  it("deletes every picked, taken, re-encoded and shared copy", async () => {
    for (const path of [
      "ImagePicker/a.jpg",
      "DocumentPicker/b.pdf",
      "ImageManipulator/c.jpg",
      "Camera/d.jpg",
      "linky-exports/e.pdf",
      "expo-sharing-tmp/session/f.pdf",
      "linky.inspector.db",
    ])
      disk.files.set(`file:///cache/${path}`, "x");

    await clearLocalFileCopies();

    expect([...disk.files.keys()]).toEqual([
      "file:///cache/linky.inspector.db",
    ]);
  });

  it("exports the backup's text and reads a picked backup once, deleting the picker's copy", async () => {
    await appDataFiles?.save({
      blob: new Blob(['{"app":"linky"}'], { type: "text/plain" }),
      fileName: "linky-export-2026-12-01.txt",
      title: "Export",
    });
    expect(disk.files.get(shared.mock.calls[0]?.[0] ?? "")).toBe(
      '{"app":"linky"}',
    );

    disk.files.set(picked.uri, '{"app":"linky","version":2}');
    const backup = await appDataFiles?.pickText();
    expect(await backup?.text()).toBe('{"app":"linky","version":2}');
    expect(disk.files.has(picked.uri)).toBe(false);
  });
});
