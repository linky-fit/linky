import { linkyUi } from "@linky-fit/ui/vite";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        test: {
          name: "unit",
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
