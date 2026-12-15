const http = require("node:http");
const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.assetExts.push("wasm");

// Expo's hot-reload client reads dotenv files through Metro even when the CLI skips them.
if (process.env.EXPO_NO_DOTENV === "1")
  config.resolver.blockList.push(
    /[/\\]\.env(?:\.(?:local|development(?:\.local)?))?$/,
  );

// @evolu/web names its workers `new URL("Db.worker.js", import.meta.url)`, which Metro reads as a package.
const evoluWorker = /^(Db|Shared)\.worker\.js$/;
// Metro neither emits the wasm @evolu/sqlite-wasm locates by import.meta.url nor gives workers that URL.
const sqliteWasmUrlModule = /\/@evolu\/sqlite-wasm\/dist\/src\/index\.js$/;
const sqliteWasmAsset = "evolu-sqlite3.wasm";
// @noble/hashes 1.x's "browser" field rewrites this import to ./crypto.js, a subpath its "exports" omit.
const nobleCrypto = "@noble/hashes/crypto";

const resolveFrom = (context, from, moduleName, platform) =>
  context.resolveRequest(
    { ...context, originModulePath: from },
    moduleName,
    platform,
  ).filePath;

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (evoluWorker.test(moduleName))
    return context.resolveRequest(context, `./${moduleName}`, platform);
  if (moduleName === nobleCrypto) {
    const mainFields = context.mainFields.filter(
      (field) => field !== "browser",
    );
    return context.resolveRequest(
      { ...context, mainFields },
      moduleName,
      platform,
    );
  }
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
  try {
    return context.resolveRequest(context, moduleName, platform);
  } catch (error) {
    // NodeNext packages (linkauth) import their ./x.ts sources as "./x.js".
    if (!moduleName.startsWith(".") || !moduleName.endsWith(".js")) throw error;
    return context.resolveRequest(context, moduleName.slice(0, -3), platform);
  }
};

// scripts/dev.ts serves the functions of api/ and the inspector collector beside the dev server.
const devApiOrigin = process.env.LINKY_DEV_API_ORIGIN;
if (devApiOrigin)
  config.server.enhanceMiddleware = (middleware) => (req, res, next) => {
    if (!/^\/(api|__inspector)\//.test(req.url ?? ""))
      return middleware(req, res, next);
    const upstream = http.request(
      new URL(req.url, devApiOrigin),
      { method: req.method, headers: req.headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    upstream.on("error", () => {
      res.statusCode = 502;
      res.end();
    });
    req.pipe(upstream);
  };

module.exports = config;
