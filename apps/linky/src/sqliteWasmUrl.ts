// Replaces @evolu/sqlite-wasm's WasmUrl.js on the web (metro.config.cjs), where Metro serves the wasm as an asset.
import wasmPath from "evolu-sqlite3.wasm";

export const sqliteWasmUrl = new URL(wasmPath, location.href);
