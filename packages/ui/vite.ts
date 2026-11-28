import { transformWithEsbuild } from "vite";
import type { Plugin } from "vite";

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

/** Resolves `@linky-fit/ui` and its React Native dependencies through react-native-web. */
export function linkyUi(): Plugin {
  return {
    name: "linky-ui",
    enforce: "pre",
    config: (_config, { mode }) => ({
      // Tamagui and React Native read flags from process.env at module scope.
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
          // React Native 0.88 dropped this package; Metro resolves it to the same react-native-web registry.
          {
            find: /^@react-native\/assets-registry\/registry$/,
            replacement: "react-native-web/dist/modules/AssetRegistry/index.js",
          },
        ],
      },
      optimizeDeps: {
        esbuildOptions: {
          resolveExtensions: extensions,
          // react-native-qrcode-svg publishes JSX in plain .js files: this covers dev prebundling, `transform` covers builds.
          loader: { ".js": "jsx" },
          plugins: [
            {
              // react-native-svg requires this TurboModule only on Android; esbuild would still bundle it and fail on react-native-web.
              name: "linky-ui-skip-svg-sound-module",
              setup: (build) =>
                build.onResolve(
                  { filter: /\/fabric\/NativeSvgSoundModule$/ },
                  ({ path }) => ({
                    path,
                    external: true,
                  }),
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
