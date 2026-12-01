const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push("wasm");

// @evolu/web names its workers `new URL("Db.worker.js", import.meta.url)`, which Metro reads as a package.
const evoluWorker = /^(Db|Shared)\.worker\.js$/;
// Metro neither emits the wasm @evolu/sqlite-wasm locates by import.meta.url nor gives workers that URL.
const sqliteWasmUrlModule = /\/@evolu\/sqlite-wasm\/dist\/src\/index\.js$/;
const sqliteWasmAsset = "evolu-sqlite3.wasm";
// pdf.js loads its worker by URL; the web build serves it as an asset, as Vite emits it for the Vite app.
const pdfWorkerAsset = "pdfjs-worker.mjs";

const resolveFrom = (context, from, moduleName, platform) =>
  context.resolveRequest(
    { ...context, originModulePath: from },
    moduleName,
    platform,
  ).filePath;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (evoluWorker.test(moduleName))
    return context.resolveRequest(context, `./${moduleName}`, platform);
  if (
    moduleName === "./WasmUrl.js" &&
    sqliteWasmUrlModule.test(context.originModulePath)
  )
    return {
      type: "sourceFile",
      filePath: path.join(__dirname, "src/sqliteWasmUrl.ts"),
    };
  if (moduleName === sqliteWasmAsset) {
    const evoluWeb = resolveFrom(context, __filename, "@evolu/web", platform);
    const sqlite = resolveFrom(
      context,
      evoluWeb,
      "@evolu/sqlite-wasm",
      platform,
    );
    return {
      type: "assetFiles",
      filePaths: [path.join(path.dirname(sqlite), "../wasm/sqlite3.wasm")],
    };
  }
  if (moduleName === pdfWorkerAsset)
    return {
      type: "assetFiles",
      filePaths: [
        require.resolve("pdfjs-dist/build/pdf.worker.min.mjs", {
          paths: [__dirname],
        }),
      ],
    };
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    // NodeNext packages (linkauth) import their ./x.ts sources as "./x.js".
    if (!moduleName.startsWith(".") || !moduleName.endsWith(".js")) throw error;
    return context.resolveRequest(context, moduleName.slice(0, -3), platform);
  }
};

module.exports = config;
