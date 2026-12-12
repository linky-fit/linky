import {
  platformIndependentEslintConfig as base,
  restrictedSyntax as syn,
} from "@linky-fit/config/eslint";
import { defineConfig } from "eslint/config";

const message =
  "The package never reads a clock; take `nowSec` as an argument.";
const dateCtor = {
  selector: "NewExpression[callee.name='Date'][arguments.length=0]",
  message,
};
export default defineConfig([
  ...base,
  {
    files: ["src/**/*.ts"],
    ignores: ["**/*.test.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        { object: "Date", property: "now", message },
      ],
      "no-restricted-syntax": ["error", ...syn, dateCtor],
    },
  },
]);
