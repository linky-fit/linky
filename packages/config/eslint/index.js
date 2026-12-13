import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import { defineConfig, globalIgnores } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import globals from "globals";
import tseslint from "typescript-eslint";
import { noBorderOnFillPlugin } from "./noBorderOnFill.js";

export { uiOnlyPlugin } from "./uiOnly.js";
const browserGlobals = [
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "indexedDB",
  "self",
];
// Core rules under their own names so the seam's ignore list leaves other restrictions active.
export const platformSeamPlugin = {
  rules: {
    globals: builtinRules.get("no-restricted-globals"),
    properties: builtinRules.get("no-restricted-properties"),
  },
};
export const platformSeamRules = (/** @type {string} */ message) => ({
  "platform-seam/globals": [
    "error",
    ...browserGlobals.map((name) => ({ name, message })),
  ],
  "platform-seam/properties": [
    "error",
    ...browserGlobals.map((property) => ({
      object: "globalThis",
      property,
      message,
    })),
  ],
});
export const testHelperImportPatterns = [
  {
    group: [
      "@linky-fit/*/testing",
      "@linky-fit/*/testing/*",
      "**/testing",
      "**/testing/*",
    ],
    message: "Production code never imports test helpers.",
  },
];
export const pureJsPbkdf2ImportPatterns = [
  {
    group: ["@noble/hashes/pbkdf2", "@noble/hashes/pbkdf2.js"],
    message:
      "PBKDF2 runs on WebCrypto crypto.subtle; pure JS takes seconds on React Native.",
  },
  {
    group: ["@scure/bip39"],
    importNames: ["mnemonicToSeed", "mnemonicToSeedSync"],
    message:
      "Derive BIP-39 seeds with bip39MnemonicToSeed from @linky-fit/identity, which runs on WebCrypto.",
  },
];
export const testHelperImportIgnores = [
  "**/*.test.{ts,tsx}",
  "**/testing/**",
  "src/testUtils/**",
  "tests/**",
];
const NO_ANY = "Keep the value typed and narrow with runtime guards.";
const NO_UNK =
  "Use a concrete element type or narrow individual `unknown` values with guard functions.";
const refUnk = (/** @type {string} */ n) =>
  `TSTypeReference[typeName.name='${n}'] > TSTypeParameterInstantiation > TSUnknownKeyword`;
export const restrictedSyntax = [
  ["TSAsExpression > TSAnyKeyword", `Do not use \`as any\`. ${NO_ANY}`],
  [
    "TSTypeAssertion > TSAnyKeyword",
    `Do not use \`<any>\` assertions. ${NO_ANY}`,
  ],
  [
    "TSArrayType > TSUnknownKeyword",
    `Do not use \`unknown[]\` placeholders in app logic. ${NO_UNK}`,
  ],
  [
    refUnk("Array"),
    `Do not use \`Array<unknown>\` placeholders in app logic. ${NO_UNK}`,
  ],
  [
    refUnk("ReadonlyArray"),
    `Do not use \`ReadonlyArray<unknown>\` placeholders in app logic. ${NO_UNK}`,
  ],
  [
    refUnk("Promise"),
    "Do not use `Promise<unknown>` placeholders in app logic. Use a concrete resolved type.",
  ],
].map(([selector, message]) => ({ selector, message }));
export const webAppEslintConfig = defineConfig([
  globalIgnores(["dist", "dev-dist"]),
  {
    files: ["**/*.{js,mjs,cjs,ts,tsx}"],
    ignores: testHelperImportIgnores,
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: testHelperImportPatterns },
      ],
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: { ecmaVersion: 2020, globals: globals.browser },
    rules: {
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "never" },
      ],
      "@typescript-eslint/no-explicit-any": [
        "error",
        { fixToUnknown: false, ignoreRestArgs: false },
      ],
      "no-restricted-syntax": ["error", ...restrictedSyntax],
    },
  },
  {
    files: ["**/*.tsx"],
    plugins: { "linky-style": noBorderOnFillPlugin },
    rules: { "linky-style/no-border-on-fill": "error" },
  },
]);
const piMsg =
  "This package is platform-independent: no React, no Evolu, no browser globals. The app supplies these through the package's ports.";
export const platformIndependentImportPatterns = [
  {
    group: [
      "react",
      "react/*",
      "react-dom",
      "react-dom/*",
      "@evolu/*",
      "@linky-fit/linksync",
      "@linky-fit/linksync/*",
    ],
    message: piMsg,
  },
];
export const platformIndependentEslintConfig = defineConfig([
  ...webAppEslintConfig,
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
          ],
        },
      ],
      "no-restricted-globals": [
        "error",
        ...["window", "document", "localStorage", "sessionStorage"].map(
          (name) => ({ name, message: piMsg }),
        ),
      ],
    },
  },
]);
export default webAppEslintConfig;
