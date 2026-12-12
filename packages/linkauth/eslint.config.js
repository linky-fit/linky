import {
  platformIndependentEslintConfig,
  platformIndependentImportPatterns,
  testHelperImportIgnores,
  testHelperImportPatterns,
} from "@linky-fit/config/eslint";
import { defineConfig } from "eslint/config";

export default defineConfig([
  ...platformIndependentEslintConfig,
  {
    files: ["src/**/*.ts"],
    ignores: testHelperImportIgnores,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...testHelperImportPatterns,
            ...platformIndependentImportPatterns,
            { group: ["node:*"], message: "No Node built-ins in linkauth." },
            {
              group: ["effect", "@linky-fit/linkstr", "@linky-fit/linkstr/*"],
              message: "No Effect or linkstr in linkauth.",
            },
          ],
        },
      ],
    },
  },
]);
