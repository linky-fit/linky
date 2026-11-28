import coreEslintConfig, {
  platformSeamPlugin,
  platformSeamRules,
  pureJsPbkdf2ImportPatterns,
  testHelperImportIgnores,
  testHelperImportPatterns,
} from "@linky-fit/config/eslint";
import { defineConfig } from "eslint/config";

const platformMessage =
  "linky-core runs on the web, iOS and Android: platform access goes through the ports in src/platform/ports.ts, implemented by each app.";

const platformImportPatterns = [
  {
    group: [
      "react",
      "react/*",
      "react-dom",
      "react-dom/*",
      "react-native",
      "react-native/*",
      "react-native-web",
      "react-native-web/*",
      "@capacitor/*",
      "@evolu/web",
      "@evolu/react*",
      "expo",
      "expo-*",
      "@react-navigation/*",
      "@linky-fit/ui",
      "@linky-fit/ui/*",
    ],
    message: platformMessage,
  },
  {
    group: ["@linky-fit/*-app", "@linky-fit/linky", "**/apps/**"],
    message: "Packages never import from an app.",
  },
];

export default defineConfig([
  ...coreEslintConfig,
  {
    files: ["src/**/*.ts"],
    ignores: testHelperImportIgnores,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...testHelperImportPatterns,
            ...pureJsPbkdf2ImportPatterns,
            ...platformImportPatterns,
          ],
        },
      ],
      // Globals the Node lib in tsconfig still declares; DOM-only ones fail the typecheck.
      "no-restricted-globals": [
        "error",
        ...["localStorage", "sessionStorage"].map((name) => ({
          name,
          message: platformMessage,
        })),
      ],
      "no-restricted-properties": [
        "error",
        ...["createObjectURL", "revokeObjectURL"].map((property) => ({
          object: "URL",
          property,
          message: platformMessage,
        })),
      ],
    },
  },
  {
    files: ["src/**/*.ts"],
    plugins: { "platform-seam": platformSeamPlugin },
    rules: platformSeamRules(platformMessage),
  },
]);
