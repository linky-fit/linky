import { linkyUi } from "@linky-fit/ui/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      { test: { name: "unit", include: ["src/**/*.test.ts"] } },
      {
        plugins: [linkyUi()],
        // Metro serves pdf.js's worker under this name (metro.config.cjs); Vite gives its URL.
        resolve: {
          alias: {
            "pdfjs-worker.mjs": "pdfjs-dist/build/pdf.worker.min.mjs?url",
          },
        },
        test: {
          name: "screens",
          include: ["src/**/*.test.tsx"],
          environment: "jsdom",
          setupFiles: ["./test/setup.ts"],
          // Node cannot load React Native sources; inlining sends them through the react-native-web aliases.
          server: {
            deps: {
              inline: [/tamagui/, /react-native/, /lucide-react-native/],
            },
          },
        },
      },
    ],
  },
});
