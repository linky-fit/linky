import { Platform } from "react-native";
import {
  createFont,
  createTamagui,
  createTokens,
  setOnLayoutStrategy,
} from "tamagui";
import { animations } from "./animations";
import {
  breakpoint,
  fontFamily,
  fontWeight,
  radius,
  size,
  space,
  themes,
  typography,
  zIndex,
} from "./tokens";

const withDefault = <T extends Record<string, number | string>>(
  scale: T,
  fallback: T[keyof T],
) => ({
  ...scale,
  true: fallback,
});

const fontScale = {
  size: withDefault(typography.size, typography.size.body),
  lineHeight: withDefault(typography.lineHeight, typography.lineHeight.body),
  weight: withDefault(fontWeight, fontWeight.regular),
};

/** Native has no weight axis: each weight is its own family, named after @expo-google-fonts/manrope. */
export const nativeBodyFaces = {
  [fontWeight.regular]: "Manrope_400Regular",
  [fontWeight.semibold]: "Manrope_600SemiBold",
  [fontWeight.bold]: "Manrope_700Bold",
};

const body = createFont({
  ...fontScale,
  family: Platform.OS === "web" ? fontFamily.body : "Manrope",
  face: {
    400: { normal: nativeBodyFaces[400] },
    600: { normal: nativeBodyFaces[600] },
    700: { normal: nativeBodyFaces[700] },
  },
});

const mono = createFont({
  ...fontScale,
  family: Platform.select({
    web: fontFamily.mono,
    ios: "Menlo",
    default: "monospace",
  }),
});

const handwriting = createFont({
  ...fontScale,
  family: Platform.select({ web: fontFamily.handwriting, default: "cursive" }),
});

export const config = createTamagui({
  tokens: createTokens({
    color: { transparent: "transparent" },
    space: withDefault(space, space.lg),
    size: withDefault(size, size.control),
    radius: withDefault(radius, radius.control),
    zIndex: withDefault(zIndex, zIndex.base),
  }),
  themes,
  fonts: { body, mono, handwriting },
  animations,
  media: {
    compact: { maxWidth: breakpoint.wide - 1 },
    short: { maxHeight: breakpoint.short },
    wide: { minWidth: breakpoint.wide },
  },
  settings: {
    defaultFont: "body",
    disableSSR: true,
    allowedStyleValues: { color: "strict", space: "strict", size: "percent" },
  },
});

// On the web Tamagui's `onLayout` polls every frame while any element listens; React Native's reports resizes without polling.
setOnLayoutStrategy("off");

type LinkyConfig = typeof config;

declare module "tamagui" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Tamagui reads the app config through declaration merging.
  interface TamaguiCustomConfig extends LinkyConfig {}
}
