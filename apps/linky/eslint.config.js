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
];
