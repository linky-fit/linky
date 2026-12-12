import { transformWithEsbuild, type Plugin } from "vite";

const extensions = [
  ".web.tsx",
  ".web.ts",
  ".web.jsx",
  ".web.js",
  ".web.mjs",
  ".tsx",
  ".ts",
  ".mts",
  ".jsx",
  ".js",
  ".mjs",
  ".json",
];

export function linkyUi(): Plugin {
  return {
    name: "linky-ui",
    enforce: "pre",
    config: (_config, { mode }) => ({
      define: {
        __DEV__: JSON.stringify(mode !== "production"),
        global: "globalThis",
        "process.env": "{}",
      },
      resolve: {
        extensions,
        dedupe: ["react", "react-dom", "react-native-web"],
        alias: [
          { find: /^react-native$/, replacement: "react-native-web" },
          {
            find: /^react-native-svg$/,
            replacement: "react-native-svg/lib/module/ReactNativeSVG.web.js",
          },
          {
            find: /^@react-native\/assets-registry\/registry$/,
            replacement: "react-native-web/dist/modules/AssetRegistry/index.js",
          },
        ],
      },
      optimizeDeps: {
        esbuildOptions: {
          resolveExtensions: extensions,
          loader: { ".js": "jsx" },
          plugins: [
            {
              name: "linky-ui-skip-svg-sound-module",
              setup: (build) =>
                build.onResolve(
                  { filter: /\/fabric\/NativeSvgSoundModule$/ },
                  ({ path }) => ({ path, external: true }),
                ),
            },
          ],
        },
      },
    }),
    transform: (code, id) =>
      id.includes("/react-native-qrcode-svg/") && id.endsWith(".js")
        ? transformWithEsbuild(code, id, { loader: "jsx", jsx: "automatic" })
        : undefined,
  };
}
