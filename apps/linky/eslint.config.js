import config from "@linky-fit/config/eslint";

export default [
  ...config,
  { ignores: [".expo/**", "dist/**", "ios/**", "android/**"] },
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
