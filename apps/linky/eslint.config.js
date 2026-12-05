import config from "@linky-fit/config/eslint";

export default [
  ...config,
  {
    ignores: [
      ".expo/**",
      "dist/**",
      "ios/**",
      "android/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@linky-fit/linky-app",
                "@linky-fit/linky-app/*",
                "**/linky-app/**",
              ],
              message:
                "apps/linky never imports from apps/linky-app; the Vite app imports from here, and shared logic goes into packages.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["e2e/**/*.ts"],
    rules: {
      "no-restricted-properties": [
        "error",
        {
          property: "waitForTimeout",
          message:
            "Wait on observable state with expect, expect.poll or toPass; the writing-tests skill covers the exception.",
        },
      ],
    },
  },
  {
    // Runs in browsers too old for the app, so it keeps to ES5 syntax; scripts/buildBootShell.ts checks the output.
    files: ["src/platform/browserSupport.web.ts"],
    rules: { "no-var": "off", "prefer-arrow-callback": "off" },
  },
  {
    // expo-router reads a layout's `unstable_settings` export.
    files: ["app/**/_layout.tsx"],
    rules: {
      "react-refresh/only-export-components": [
        "error",
        { allowExportNames: ["unstable_settings"] },
      ],
    },
  },
];
