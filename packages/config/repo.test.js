import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const read = (p) => readFileSync(join(root, p), "utf8");
const workspaces = JSON.parse(read("package.json")).workspaces.flatMap(
  (pat) => {
    const dir = pat.replace(/\/\*$/, "");
    return readdirSync(join(root, dir))
      .map((n) => `${dir}/${n}`)
      .filter((w) => existsSync(join(root, w, "package.json")));
  },
);

test.each([
  "docker/linky-web/Dockerfile",
  "apps/push/Dockerfile",
  "apps/npubcash-v1/Dockerfile",
])("%s copies every workspace manifest before bun install", (df) => {
  const text = read(df);
  expect(
    workspaces.filter((w) => !text.includes(`COPY ${w}/package.json `)),
  ).toEqual([]);
});
