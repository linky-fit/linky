import { RuleTester } from "eslint";
import { noBorderOnFillPlugin } from "./noBorderOnFill.js";
import { uiOnlyPlugin } from "./uiOnly.js";

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run(
  "no-border-on-fill",
  noBorderOnFillPlugin.rules["no-border-on-fill"],
  {
    valid: [
      '<Stack backgroundColor="$surface" borderRadius="$card" />;',
      '<Stack borderWidth={1} borderColor="$accent" />;',
      '<Stack backgroundColor="$transparent" borderWidth={1} />;',
      '<Pressable backgroundColor="$surface" borderWidth={0} />;',
      'styled(View, { backgroundColor: "$surface", padding: 2 });',
      '({ backgroundColor: "$surface", border: "none" });',
    ],
    invalid: [
      '<Stack backgroundColor="$surface" borderWidth={border.hairline} />;',
      "<Row backgroundColor={fill} borderTopWidth={1} />;",
      'styled(View, { backgroundColor: "$surface", borderWidth: 1 });',
      '({ background: x, backgroundColor: "$surface", border: "1px solid red" });',
    ].map((code) => ({ code, errors: [{ messageId: "border" }] })),
  },
);

tester.run("ui-only", uiOnlyPlugin.rules["ui-only"], {
  valid: [
    'import { Button, Icon } from "@linky-fit/ui"; <Button icon="Send" />;',
    'import { Camera } from "lucide-react-native";',
    { code: "<video muted />;", options: [{ allow: ["video"] }] },
  ],
  invalid: [
    { code: "<div />;", errors: [{ messageId: "element" }] },
    {
      code: "<Text className='muted' />;",
      errors: [{ messageId: "className" }],
    },
    {
      code: "<video style={{ width: 1 }} />;",
      options: [{ allow: ["video"] }],
      errors: [{ messageId: "style" }],
    },
    {
      code: "<Stack style={{ flex: 1 }} />;",
      errors: [{ messageId: "style" }],
    },
    {
      code: 'import { Bell } from "lucide-react";',
      errors: [{ messageId: "icons" }],
    },
  ],
});
