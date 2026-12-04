import { readFile } from "node:fs/promises";
import { transformWithEsbuild, type Plugin } from "vite";

// Inlined into index.html so boot diagnostics stay redacted when the bundle fails to load.
export const bootDiagnosticRedaction = (): Plugin => ({
  name: "boot-diagnostic-redaction",
  async transformIndexHtml() {
    const file = new URL(
      "../../linky/src/platform/bootDiagnosticRedaction.web.ts",
      import.meta.url,
    );
    const { code } = await transformWithEsbuild(
      await readFile(file, "utf8"),
      file.pathname,
      {
        loader: "ts",
        format: "iife",
        globalName: "linkyBootDiagnostics",
      },
    );
    return [{ tag: "script", children: code, injectTo: "head-prepend" }];
  },
});
