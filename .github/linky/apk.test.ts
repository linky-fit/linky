import { expect, test } from "bun:test";
import { $, file } from "bun";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { extractApk } from "./apk";

test("preserve the exact APK bytes from raw, ZIP and gzipped tar artifacts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "linky-apk-"));
  try {
    await Bun.write(join(dir, "AndroidManifest.xml"), "manifest");
    await $`zip -q app.apk AndroidManifest.xml`.cwd(dir);
    await $`zip -q artifacts.zip app.apk`.cwd(dir);
    const apk = await file(join(dir, "app.apk")).bytes();
    await Bun.Archive.write(
      join(dir, "artifacts.tar.gz"),
      {
        "outputs/app.apk": apk,
        "outputs/._app.apk": "metadata",
        "outputs/app.aab": "bundle",
      },
      { compress: "gzip" },
    );
    for (const name of ["app.apk", "artifacts.zip", "artifacts.tar.gz"]) {
      await extractApk(join(dir, name), join(dir, "result.apk"));
      expect(await file(join(dir, "result.apk")).bytes()).toEqual(apk);
    }
    for (const entries of [{ "x.aab": "a" }, { "a.apk": "a", "b.apk": "b" }]) {
      await Bun.Archive.write(join(dir, "bad.tar"), entries);
      await expect(
        extractApk(join(dir, "bad.tar"), join(dir, "bad.apk")),
      ).rejects.toThrow("exactly one");
      expect(await file(join(dir, "bad.apk")).exists()).toBe(false);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
