import { evoluWorkerPolyfills } from "@linky-fit/config/vite";
import { linkyUi } from "@linky-fit/ui/vite";
import react from "@vitejs/plugin-react-swc";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };

const short = (v = "") =>
  /^[0-9a-f]{7,40}$/i.test(v.trim()) ? v.trim().slice(0, 7) : "";
const gitSha = () => {
  try {
    return short(
      execSync("git rev-parse --short=7 HEAD", {
        cwd: import.meta.dirname,
        stdio: ["ignore", "pipe", "ignore"],
      }).toString(),
    );
  } catch {
    return "";
  }
};
const sha =
  short(process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GIT_COMMIT_SHA) ||
  gitSha();
const srv = {
  port: 5280,
  strictPort: true,
  proxy: {
    "/api/moneta": {
      target: process.env.MONETA_API_ORIGIN ?? "https://api.moneta.cz",
      changeOrigin: true,
      rewrite: (p: string) =>
        p.replace(/^\/api\/moneta/u, "/api/v4/vip/aisp/my"),
    },
  },
};
const polyfills = evoluWorkerPolyfills(
  fileURLToPath(new URL("./src/platform/browserPolyfills.ts", import.meta.url)),
);
export default defineConfig({
  define: {
    global: "globalThis",
    __APP_VERSION__: JSON.stringify(pkg.version),
    __APP_COMMIT_SHA__: JSON.stringify(sha),
  },
  plugins: [
    polyfills,
    linkyUi(),
    react(),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src",
      filename: "sw.ts",
      registerType: "prompt",
      injectRegister: false,
      devOptions: { enabled: true, type: "module" },
      pwaAssets: { config: true, injectThemeColor: false },
      injectManifest: {
        globPatterns: ["**/*.{js,css,html,svg,png,webp,woff2,wasm}"],
        rollupFormat: "es",
      },
      manifest: {
        name: "Fazole",
        short_name: "Fazole",
        description: "Platební terminál pro české obchodníky",
        lang: "cs",
        id: "/",
        scope: "/",
        start_url: "/",
        display: "standalone",
        orientation: "portrait-primary",
        background_color: "#0a0908",
        theme_color: "#0a0908",
      },
    }),
  ],
  optimizeDeps: {
    exclude: ["@evolu/web", "@evolu/sqlite-wasm"],
    include: [
      "@evolu/common",
      "@evolu/common/local-first",
      "workbox-precaching",
      "workbox-routing",
      "workbox-window",
    ],
  },
  worker: { format: "es", plugins: () => [polyfills] },
  build: {
    rollupOptions: {
      output: {
        // core-js must load before vendor: Evolu calls Set.prototype.difference at module init.
        manualChunks: (id) =>
          !id.includes("node_modules")
            ? undefined
            : id.includes("/node_modules/core-js/")
              ? "polyfills"
              : "vendor",
      },
    },
  },
  server: srv,
  preview: srv,
});
