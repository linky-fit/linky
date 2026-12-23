import coreEslintConfig, {
  testHelperImportIgnores,
  testHelperImportPatterns,
} from "@linky-fit/config/eslint";
import { defineConfig } from "eslint/config";

const message =
  "Import each icon from lucide-react-native/icons/<name>; Metro bundles every Lucide icon through an index.";

export default defineConfig([
  ...coreEslintConfig,
  {
    files: ["**/*.{ts,tsx}"],
    ignores: testHelperImportIgnores,
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "lucide-react-native", message },
            { name: "lucide-react-native/icons", message },
          ],
          patterns: testHelperImportPatterns,
        },
      ],
    },
  },
]);
