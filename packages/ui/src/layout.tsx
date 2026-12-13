import { memo, type ReactNode } from "react";
import { Platform } from "react-native";
import Svg, { Path } from "react-native-svg";
import {
  Anchor,
  createFont,
  createTamagui,
  createTokens,
  Image,
  ScrollView,
  Separator,
  Spacer,
  styled,
  TamaguiProvider,
  Text as TamaguiText,
  View,
  XStack,
  YStack,
  type ColorTokens,
  type GetProps,
} from "tamagui";
import { animations } from "./animations";
import {
  a11y,
  absFill,
  full,
  GroupedSectionContext,
  icons,
  pad,
  sq,
  textVariant,
  tooltipProps,
  useTokenColor,
  type IconName,
  type Opt,
} from "./styles";
import {
  breakpoint,
  enterScale,
  fontFamily,
  fontWeight,
  iconStroke,
  letterSpacing,
  radius,
  shadow,
  size as sizes,
  space,
  themes,
  typography,
  zIndex,
  type ColorMode,
} from "./tokens";

export type { IconName };
export { Image, ScrollView, Spacer };

const def = <T extends Record<string, number | string>>(
  s: T,
  fallback: T[keyof T],
) => ({
  ...s,
  true: fallback,
});
const fontScale = {
  size: def(typography.size, typography.size.body),
  lineHeight: def(typography.lineHeight, typography.lineHeight.body),
  weight: def(fontWeight, fontWeight.regular),
};
const font = (family: string, face?: Record<number, { normal: string }>) =>
  createFont({ ...fontScale, family, ...(face ? { face } : {}) });
const config = createTamagui({
  tokens: createTokens({
    color: { transparent: "transparent" },
    space: def(space, space.lg),
    size: def(sizes, sizes.control),
    radius: def(radius, radius.control),
    zIndex: def(zIndex, zIndex.base),
  }),
  themes,
  fonts: {
    body: font(Platform.OS === "web" ? fontFamily.body : "Manrope", {
      400: { normal: "Manrope_400Regular" },
      600: { normal: "Manrope_600SemiBold" },
      700: { normal: "Manrope_700Bold" },
    }),
    mono: font(
      Platform.select({
        web: fontFamily.mono,
        ios: "Menlo",
        default: "monospace",
      }),
    ),
    handwriting: font(
      Platform.select({ web: fontFamily.handwriting, default: "cursive" }),
    ),
  },
  animations,
  media: {
    compact: { maxWidth: breakpoint.wide - 1 },
    wide: { minWidth: breakpoint.wide },
  },
  settings: {
    defaultFont: "body",
    disableSSR: true,
    allowedStyleValues: { color: "strict", space: "strict", size: "percent" },
  },
});

type LinkyConfig = typeof config;
declare module "tamagui" {
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- Tamagui reads the app config through declaration merging.
  interface TamaguiCustomConfig extends LinkyConfig {}
}

export type UIProviderProps = { children: ReactNode } & (
  | { mode: ColorMode; brand?: "linky" | undefined }
  | { mode: "dark"; brand: "fazole" }
);
export const UIProvider = ({ mode, brand, children }: UIProviderProps) => (
  <TamaguiProvider
    config={config}
    defaultTheme={brand === "fazole" ? "dark_fazole" : mode}
  >
    {children}
  </TamaguiProvider>
);

export const Stack = styled(YStack, { name: "Stack", gap: "$md", minWidth: 0 });
export const Row = styled(XStack, {
  name: "Row",
  gap: "$md",
  alignItems: "center",
  minWidth: 0,
});
export const Center = styled(View, {
  alignItems: "center",
  justifyContent: "center",
});
export const AbsFill = styled(View, absFill);
export const PillView = styled(View, { borderRadius: "$pill" });
export const PillRow = styled(Row, { borderRadius: "$pill" });
export const SurfaceRow = styled(Row, {
  borderRadius: "$control",
  backgroundColor: "$surface",
});
export const SoftRow = styled(Row, {
  borderRadius: "$control",
  backgroundColor: "$neutralSoft",
});
export const CardBox = styled(Stack, {
  borderRadius: "$card",
  backgroundColor: "$neutralSoft",
  overflow: "hidden",
});
export const CoverImage = styled(Image, { ...full, objectFit: "cover" });
export const Circle = ({
  size,
  ...p
}: GetProps<typeof Center> & { size?: GetProps<typeof Center>["width"] }) => (
  <Center
    borderRadius="$pill"
    {...(size !== undefined ? sq(size) : {})}
    {...p}
  />
);

export const Text = styled(TamaguiText, {
  name: "Text",
  fontFamily: "$body",
  color: "$color",
  textAlign: "left",
  ...textVariant("body"),
  variants: {
    variant: {
      caption: textVariant("caption"),
      label: textVariant("label"),
      body: textVariant("body"),
      title: textVariant("title"),
      heading: textVariant("heading"),
      display: textVariant("display"),
      amount: textVariant("amount"),
      headline: {
        ...textVariant("headline"),
        letterSpacing: letterSpacing.headline,
      },
    },
    bold: { true: { fontWeight: "$bold" } },
    mono: { true: { fontFamily: "$mono" } },
    eyebrow: {
      true: {
        ...textVariant("caption"),
        fontWeight: "$bold",
        letterSpacing: letterSpacing.eyebrow,
        textTransform: "uppercase",
        color: "$colorMuted",
      },
    },
  } as const,
});
export const Cap = styled(Text, { variant: "caption" });
export const CapBold = styled(Cap, { bold: true });
export const Lab = styled(Text, { variant: "label" });
export const Caption = styled(Cap, { color: "$colorMuted" });
export const CapLine = styled(Cap, { numberOfLines: 1 });
export const CapBoldLine = styled(CapBold, { numberOfLines: 1 });
export const CaptionLine = styled(Caption, { numberOfLines: 1 });
export const LabLine = styled(Lab, { numberOfLines: 1 });

export interface TextLinkProps {
  href: string;
  children: ReactNode;
}
export const TextLink = ({ href, children }: TextLinkProps) => (
  <Anchor
    href={href}
    {...(/^https?:/u.test(href)
      ? { target: "_blank", rel: "noopener noreferrer" }
      : {})}
    color="$accentText"
    textDecorationLine="underline"
    fontFamily="$body"
    {...textVariant("body")}
    hoverStyle={{ color: "$accentHover" }}
  >
    {children}
  </Anchor>
);

export interface BulletListProps {
  items: readonly ReactNode[];
}
export const BulletList = ({ items }: BulletListProps) => (
  <Stack render="ul" gap="$xs" margin="$none" padding="$none">
    {items.map((item, i) => (
      <Row key={i} render="li" gap="$sm" alignItems="flex-start">
        <Text color="$colorMuted" aria-hidden>
          •
        </Text>
        <Text flex={1}>{item}</Text>
      </Row>
    ))}
  </Stack>
);

export const Card = styled(YStack, {
  name: "Card",
  gap: "$md",
  padding: "$lg",
  borderRadius: "$card",
  backgroundColor: "$surface",
  minWidth: 0,
  variants: { elevated: { true: { boxShadow: shadow.floating } } } as const,
});
export const Divider = styled(Separator, {
  name: "Divider",
  borderColor: "$borderColor",
});
export const Screen = styled(YStack, {
  name: "Screen",
  flexGrow: 1,
  gap: "$lg",
  ...pad("$lg", "$xl"),
  backgroundColor: "$background",
  minWidth: 0,
});
const GroupedPanel = styled(YStack, {
  name: "GroupedPanel",
  gap: "$none",
  paddingHorizontal: "$md",
  backgroundColor: "$surface",
  overflow: "hidden",
});
const sectionWrap = (
  title: string | undefined,
  grouped: boolean,
  body: ReactNode,
  top: "$card" | "$none" = "$card",
  bot: "$card" | "$none" = "$card",
) => (
  <Stack gap="$xs">
    {!!title && (
      <Text eyebrow role="heading" {...pad("$sm", grouped ? "$md" : "$none")}>
        {title}
      </Text>
    )}
    {grouped ? (
      <GroupedPanel
        borderTopLeftRadius={top}
        borderTopRightRadius={top}
        borderBottomLeftRadius={bot}
        borderBottomRightRadius={bot}
      >
        <GroupedSectionContext value>{body}</GroupedSectionContext>
      </GroupedPanel>
    ) : (
      body
    )}
  </Stack>
);

export type SectionProps = { children?: ReactNode } & Opt<{
  title: string;
  grouped: boolean;
}>;
export const Section = ({ title, children, grouped = false }: SectionProps) =>
  sectionWrap(title, grouped, children);

export type GroupedSectionRowProps = {
  first: boolean;
  last: boolean;
  children?: ReactNode;
} & Opt<{
  title: string;
}>;
export const GroupedSectionRow = (p: GroupedSectionRowProps) =>
  sectionWrap(
    p.title,
    true,
    p.children,
    p.first ? "$card" : "$none",
    p.last ? "$card" : "$none",
  );

export const ScrollList = (props: GetProps<typeof ScrollView>) => (
  <ScrollView
    marginHorizontal={-space.md}
    contentContainerStyle={{ paddingHorizontal: space.md }}
    keyboardShouldPersistTaps="handled"
    {...props}
  />
);

const iconSizes = {
  sm: sizes.iconSm,
  md: sizes.icon,
  lg: sizes.iconLg,
  xl: sizes.iconXl,
};
const ICON_STYLE = { flexShrink: 0 } as const;
export type IconSize = keyof typeof iconSizes;
export type IconProps = { name: IconName } & Opt<{
  size: IconSize;
  color: ColorTokens;
  tooltip: string;
}>;
export const Icon = memo(function Icon({
  name,
  size = "md",
  color = "$color",
  tooltip,
}: IconProps) {
  const Component = icons[name];
  const glyph = (
    <Component
      size={iconSizes[size]}
      color={useTokenColor(color)}
      strokeWidth={iconStroke}
      style={ICON_STYLE}
      aria-hidden
    />
  );
  return tooltip === undefined ? (
    glyph
  ) : (
    <View {...a11y("img", tooltip)} flexShrink={0} {...tooltipProps(tooltip)}>
      {glyph}
    </View>
  );
});

const BRAND_PATH =
  "M207.712 447.802C199.532 450.804 191.66 453.516 184.123 457.094C182.611 457.812 180.669 459.67 179.335 457.403C178.155 455.397 180.355 454.142 181.653 452.976C190.236 445.262 200.613 440.698 211.164 436.537C241.898 424.415 273.819 416.142 305.686 407.73C322.747 403.226 339.777 398.647 356.602 393.307C360.278 392.14 362.219 389.977 363.915 386.583C383.576 347.23 403.578 308.027 430.788 273.164C447.24 252.085 467.107 235.128 492.856 226.174C501.702 223.098 510.738 222.301 519.846 225.003C529.561 227.886 533.931 235.259 535.243 244.603C537.092 257.773 533.265 270.012 527.825 281.746C513.376 312.91 490.427 336.983 463.584 357.661C441.554 374.632 417.66 388.381 391.553 398.135C389.455 398.919 387.643 399.846 386.556 401.954C373.78 426.738 358.93 450.22 342.189 472.515C341.507 473.423 341.065 474.513 340.307 475.889C345.726 479.543 351.98 480.823 357.748 483.106C388.097 495.117 418.816 506.132 450.52 514.006C467.478 518.217 484.851 520.271 502.293 521.792C519.178 523.265 535.908 522.448 552.524 519.633C574.728 515.872 595.453 508.645 611.463 491.733C613.727 489.341 615.734 486.557 617.261 483.641C625.658 467.606 617.186 453.271 598.862 452.348C595.913 452.2 592.949 452.327 590.178 452.327C589.747 450.672 590.36 450.102 591.17 449.814C605.73 444.625 620.141 443.335 633.772 452.366C646.708 460.936 651.37 474.104 646.795 489.472C640.751 509.77 626.851 523.816 609.257 534.415C577.317 553.656 542.177 558.261 505.732 555.804C456.904 552.512 412.078 535.148 367.783 516.032C353.717 509.962 339.606 503.994 325.606 497.778C322.188 496.261 319.965 496.839 317.237 499.341C292.065 522.427 263.19 538.773 229.53 545.639C212.125 549.19 194.574 550.02 177.198 544.478C147.063 534.866 144.893 504.962 162.311 485.011C175.473 469.933 193.19 462.809 212.266 458.741C240.918 452.631 269.2 455.712 297.284 462.621C302.268 463.847 307.943 467.046 312.063 465.66C316.19 464.271 318.887 458.374 322.006 454.296C330.718 442.905 338.402 430.817 345.838 418.572C346.677 417.191 347.837 415.872 347.666 412.796C301.173 425.317 253.516 431.883 207.712 447.802ZM471.648 259.148C467.695 263.649 463.509 267.966 459.829 272.679C436.602 302.425 420.307 336.215 403.568 369.732C403.004 370.861 401.712 372.248 403.015 373.827C404.995 373.918 406.573 372.894 408.212 372.127C423.517 364.966 437.413 355.501 451.062 345.666C476.932 327.027 498.749 304.651 514.038 276.402C518.422 268.302 521.38 259.632 522.566 250.459C523.739 241.388 517.962 234.596 509.708 235.481C505.422 235.941 501.264 237.141 497.347 239.186C487.777 244.184 479.656 251.006 471.648 259.148ZM176.03 528.589C184.673 532.121 193.728 533.455 202.929 532.495C236.999 528.941 265.01 512.937 289.406 489.736C290.555 488.643 292.169 487.761 292.17 485.488C289.918 483.626 287.061 482.814 284.193 482.015C271.524 478.486 258.784 475.428 245.581 474.54C224.921 473.15 205.019 475.464 186.739 486.007C179.746 490.04 173.685 495.138 169.652 502.368C163.679 513.075 165.556 521.838 176.03 528.589Z";

export type BrandMarkProps = Opt<{
  size: keyof typeof sizes;
  accessibilityLabel: string;
}>;
export function BrandMark({
  size = "hero",
  accessibilityLabel = "Linky",
}: BrandMarkProps) {
  const w = sizes[size];
  return (
    <Svg
      width={w}
      height={(w * 360) / 520}
      viewBox="140 210 520 360"
      {...a11y("img", accessibilityLabel)}
    >
      <Path fill={useTokenColor("$accent")} d={BRAND_PATH} />
    </Svg>
  );
}

export const BrandHero = () => (
  <Stack
    alignItems="center"
    transition="slow"
    enterStyle={{ opacity: 0, scale: enterScale.subtle }}
  >
    <BrandMark size="brandHero" />
  </Stack>
);
