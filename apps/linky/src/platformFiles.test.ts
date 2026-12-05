import { readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "vitest";

const PLATFORM_FILE = /\.(ios|android|native|web)\.tsx?$/;

const sourceFiles = (directory: string): ReadonlyArray<string> =>
  readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : [path];
  });

/** Value imports of `./<own base name>`, which Metro resolves back to the platform file itself. */
const selfImports = (path: string): ReadonlyArray<string> => {
  const base = basename(path).split(".")[0];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter(
      (line) =>
        line.includes(`from "./${base}"`) &&
        !/^(import|export) type /.test(line),
    );
};

describe("platform files", () => {
  it("never import their own base name, which resolves back to themselves on that platform", () => {
    const offenders = ["src", "app"]
      .flatMap((root) => sourceFiles(join(__dirname, "..", root)))
      .filter((path) => PLATFORM_FILE.test(path))
      .filter((path) => selfImports(path).length > 0)
      .map((path) => path.slice(path.indexOf("/apps/linky/") + 1));

    expect(offenders).toEqual([]);
  });
});
