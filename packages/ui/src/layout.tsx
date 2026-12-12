import type { ReactNode } from "react";
import {
  Anchor,
  ScrollView,
  Separator,
  styled,
  Text as TamaguiText,
  View,
  XStack,
  YStack,
  type GetProps,
} from "tamagui";
import { GroupedSectionContext, textVariant } from "./styles";
import { letterSpacing, shadow, space } from "./tokens";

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
export const Circle = ({
  size,
  ...p
}: GetProps<typeof Center> & { size?: GetProps<typeof Center>["width"] }) => (
  <Center
    borderRadius="$pill"
    {...(size !== undefined ? { width: size, height: size } : {})}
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

export const Caption = styled(Text, {
  variant: "caption",
  color: "$colorMuted",
});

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
  paddingHorizontal: "$xl",
  paddingVertical: "$lg",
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

const sectionTitle = (title: string | undefined, grouped: boolean) =>
  title ? (
    <Text
      eyebrow
      role="heading"
      paddingVertical="$sm"
      paddingHorizontal={grouped ? "$md" : "$none"}
    >
      {title}
    </Text>
  ) : null;

export interface SectionProps {
  title?: string | undefined;
  children: ReactNode;
  grouped?: boolean | undefined;
}
export const Section = ({ title, children, grouped = false }: SectionProps) => (
  <Stack gap="$xs">
    {sectionTitle(title, grouped)}
    {grouped ? (
      <GroupedPanel borderRadius="$card">
        <GroupedSectionContext value>{children}</GroupedSectionContext>
      </GroupedPanel>
    ) : (
      children
    )}
  </Stack>
);

export interface GroupedSectionRowProps {
  title?: string | undefined;
  first: boolean;
  last: boolean;
  children: ReactNode;
}
export const GroupedSectionRow = ({
  title,
  first,
  last,
  children,
}: GroupedSectionRowProps) => {
  const top = first ? "$card" : "$none";
  const bottom = last ? "$card" : "$none";
  return (
    <Stack gap="$xs">
      {sectionTitle(title, true)}
      <GroupedPanel
        borderTopLeftRadius={top}
        borderTopRightRadius={top}
        borderBottomLeftRadius={bottom}
        borderBottomRightRadius={bottom}
      >
        <GroupedSectionContext value>{children}</GroupedSectionContext>
      </GroupedPanel>
    </Stack>
  );
};

export const ScrollList = (props: GetProps<typeof ScrollView>) => (
  <ScrollView
    marginHorizontal={-space.md}
    contentContainerStyle={{ paddingHorizontal: space.md }}
    keyboardShouldPersistTaps="handled"
    {...props}
  />
);

export { Image, ScrollView, Spacer } from "tamagui";
