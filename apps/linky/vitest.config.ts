import { linkyUi } from "@linky-fit/ui/vite";
import { defineConfig } from "vitest/config";

// The first test or hook of a file pays for importing its modules, 14 s on a busy machine. Projects inherit no timeouts.
const timeouts = { hookTimeout: 30_000, testTimeout: 30_000 };

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
          ...timeouts,
          include: [
            "*.test.ts",
            "src/**/*.test.ts",
            "scripts/**/*.test.ts",
            "api/**/*.test.ts",
            "server/**/*.test.ts",
          ],
        },
      },
      {
        plugins: [linkyUi()],
        test: {
          name: "screens",
          ...timeouts,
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
