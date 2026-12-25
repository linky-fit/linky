import { RuleTester } from "eslint";
import { nativeOnLayoutPlugin } from "./nativeOnLayout.js";

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: "module",
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});

tester.run("native-on-layout", nativeOnLayoutPlugin.rules["native-on-layout"], {
  valid: [
    'import { View as NativeView } from "react-native"; <NativeView onLayout={measure} />;',
    'import Animated from "react-native-reanimated"; <Animated.View onLayout={measure} />;',
  ],
  invalid: [
    {
      code: 'import { View } from "tamagui"; <View onLayout={measure} />;',
      errors: [{ messageId: "native" }],
    },
    {
      code: 'import { Stack } from "@linky-fit/ui"; <Stack onLayout={measure} />;',
      errors: [{ messageId: "native" }],
    },
  ],
});
