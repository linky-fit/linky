import { describe, expect, it, vi } from "vitest";

const fakes = vi.hoisted(() => ({
  written: new Array<{ name: string; bytes: string }>(),
  start: vi.fn(async () => ({ resultCode: 0 })),
}));
vi.mock("./fileExport.native", () => ({
  writeHandoffFile: async (name: string, bytes: string) => {
    fakes.written.push({ name, bytes });
    return {
      uri: `file:///cache/linky-exports/${fakes.written.length}/${name}`,
    };
  },
}));
vi.mock("expo-file-system/legacy", () => ({
  getContentUriAsync: async (uri: string) =>
    uri.replace("file:///cache", "content://fit.linky/cache"),
}));
vi.mock("expo-intent-launcher", () => ({ startActivityAsync: fakes.start }));

import { openSpaydFile } from "./openSpaydFile.android";

const SPAYD = "SPD*1.0*ACC:CZ6508000000192000145399*AM:250*CC:CZK";

describe("opening a .spayd file on Android", () => {
  it("opens a file of its own with a view intent that carries the read grant itself", async () => {
    await openSpaydFile(SPAYD);
    await openSpaydFile(SPAYD);

    expect(fakes.written).toEqual([
      { name: "platba.spayd", bytes: SPAYD },
      { name: "platba.spayd", bytes: SPAYD },
    ]);
    expect(fakes.start.mock.calls).toEqual([
      [
        "android.intent.action.VIEW",
        {
          data: "content://fit.linky/cache/linky-exports/1/platba.spayd",
          type: "application/x-shortpaymentdescriptor",
          flags: 1,
        },
      ],
      [
        "android.intent.action.VIEW",
        {
          data: "content://fit.linky/cache/linky-exports/2/platba.spayd",
          type: "application/x-shortpaymentdescriptor",
          flags: 1,
        },
      ],
    ]);
  });

  it("says no app opens it when none can", async () => {
    fakes.start.mockRejectedValueOnce(new Error("No Activity found"));
    await expect(openSpaydFile(SPAYD)).rejects.toThrow("spd-share-unavailable");
  });
});
