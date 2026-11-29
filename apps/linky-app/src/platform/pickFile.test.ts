// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  nativeAvailable: false,
  pick: vi.fn<(options: object) => Promise<object>>(),
  reportAppLog: vi.fn(),
}));

vi.mock("@capacitor/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@capacitor/core")>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isPluginAvailable: (name: string) =>
        name === "LinkyFilePicker" && mocks.nativeAvailable,
      convertFileSrc: (uri: string) =>
        uri.replace("content:/", "https://localhost/_capacitor_content_"),
    },
    registerPlugin: () => ({ pick: mocks.pick }),
  };
});

vi.mock("../devtools/inspector/appLog", () => ({
  reportAppLog: mocks.reportAppLog,
}));

const { pickFile, pickFiles } = await import("./pickFile");

const served = new Map<string, Response>();

describe("pickFiles", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: string) =>
          served.get(url) ?? new Response(null, { status: 404 }),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    served.clear();
    mocks.nativeAvailable = false;
    mocks.pick.mockReset();
    mocks.reportAppLog.mockReset();
    document.body.innerHTML = "";
  });

  it("picks through a file input where no native picker is registered", async () => {
    const photo = new File(["jpeg"], "photo.jpg", { type: "image/jpeg" });
    const click = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(function (this: HTMLInputElement) {
        expect(this.accept).toBe("image/*");
        Object.defineProperty(this, "files", { value: [photo] });
        this.dispatchEvent(new Event("change"));
      });

    expect(await pickFile("image/*")).toBe(photo);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(document.querySelector("input")).toBeNull();
    click.mockRestore();
  });

  it("reads natively picked files through the local server with their name and type", async () => {
    mocks.nativeAvailable = true;
    mocks.pick.mockResolvedValue({
      files: [
        {
          uri: "content://media/picker/0/1000068829",
          name: "1000068829.jpg",
          type: "image/jpeg",
        },
        { uri: "content://docs/scan", name: "scan.pdf" },
      ],
    });
    served.set(
      "https://localhost/_capacitor_content_/media/picker/0/1000068829",
      new Response("jpeg"),
    );
    served.set(
      "https://localhost/_capacitor_content_/docs/scan",
      new Response("%PDF-", { headers: { "content-type": "application/pdf" } }),
    );

    const files = await pickFiles({
      accept: "image/*,application/pdf,.pdf",
      multiple: true,
    });

    expect(mocks.pick).toHaveBeenCalledWith({
      accept: ["image/*", "application/pdf", ".pdf"],
      multiple: true,
    });
    expect(files.map((file) => [file.name, file.type])).toEqual([
      ["1000068829.jpg", "image/jpeg"],
      ["scan.pdf", "application/pdf"],
    ]);
    expect(await files[0]?.text()).toBe("jpeg");
  });

  it("leaves out a natively picked file the local server cannot read and logs it", async () => {
    mocks.nativeAvailable = true;
    mocks.pick.mockResolvedValue({
      files: [{ uri: "content://media/gone", type: "image/jpeg" }],
    });

    expect(await pickFile("image/*")).toBeNull();
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "files.pickedUnreadable" }),
    );
  });

  it("resolves with no files when the native picker fails", async () => {
    mocks.nativeAvailable = true;
    mocks.pick.mockRejectedValue(new Error("no activity"));

    expect(await pickFiles({ accept: "image/*" })).toEqual([]);
    expect(mocks.reportAppLog).toHaveBeenCalledWith(
      expect.objectContaining({ tag: "files.pickFailed" }),
    );
  });
});
