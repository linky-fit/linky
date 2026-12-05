import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// vite-plugin-pwa's dev server injects the precache list only into this entry.
it("writes the precache list in the worker entry", () => {
  expect(readFileSync(new URL("./sw.ts", import.meta.url), "utf8")).toContain(
    "self.__WB_MANIFEST",
  );
});
