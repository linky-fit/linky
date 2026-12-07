import type { ReactNode } from "react";
import {
  Anchor,
  ScrollView,
  Separator,
  styled,
  Text as TamaguiText,
  XStack,
  YStack,
} from "tamagui";
import type { GetProps } from "tamagui";
import { GroupedSectionContext } from "./grouped-section";
import { textVariant } from "./styles";
import { letterSpacing, shadow, space } from "./tokens";

export const Stack = styled(YStack, { name: "Stack", gap: "$md", minWidth: 0 });

export const Row = styled(XStack, {
  name: "Row",
  gap: "$md",
  alignItems: "center",
  minWidth: 0,
});

export const Text = styled(TamaguiText, {
  name: "Text",
  fontFamily: "$body",
  color: "$color",
  // Web buttons center their text; rows and labels read from the start.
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

export interface TextLinkProps {
  href: string;
  children: ReactNode;
}

/** A link inside body text; links to other sites open in a new tab on the web. */
export function TextLink({ href, children }: TextLinkProps) {
  const external = /^https?:/u.test(href);
  return (
    <Anchor
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      color="$accentText"
      textDecorationLine="underline"
      fontFamily="$body"
      {...textVariant("body")}
      hoverStyle={{ color: "$accentHover" }}
    >
      {children}
    </Anchor>
  );
}

export interface BulletListProps {
  items: readonly ReactNode[];
}

/** A bulleted list of body text, e.g. the points of an article. */
export function BulletList({ items }: BulletListProps) {
  return (
    <Stack render="ul" gap="$xs" margin="$none" padding="$none">
      {items.map((item, index) => (
        <Row key={index} render="li" gap="$sm" alignItems="flex-start">
          <Text color="$colorMuted" aria-hidden>
            •
          </Text>
          <Text flex={1}>{item}</Text>
        </Row>
      ))}
    </Stack>
  );
}

export const Card = styled(YStack, {
  name: "Card",
  gap: "$md",
  padding: "$lg",
  borderRadius: "$card",
  backgroundColor: "$surface",
  minWidth: 0,
  variants: {
    elevated: { true: { boxShadow: shadow.floating } },
  } as const,
});

export const Divider = styled(Separator, {
  name: "Divider",
  borderColor: "$borderColor",
});

/** A page body with the app gutter. */
export const Screen = styled(YStack, {
  name: "Screen",
  flexGrow: 1,
  gap: "$lg",
  paddingHorizontal: "$xl",
  paddingVertical: "$lg",
  backgroundColor: "$background",
  minWidth: 0,
});

export interface SectionProps {
  title?: string | undefined;
  children: ReactNode;
  /** Sets the rows on a panel, e.g. one group of settings among others. */
  grouped?: boolean | undefined;
}

function SectionTitle({
  title,
  grouped,
}: {
  readonly title: string;
  readonly grouped: boolean;
}) {
  return (
    <Text
      eyebrow
      role="heading"
      paddingVertical="$sm"
      paddingHorizontal={grouped ? "$md" : "$none"}
    >
      {title}
    </Text>
  );
}

const GroupedPanel = styled(YStack, {
  name: "GroupedPanel",
  gap: "$none",
  paddingHorizontal: "$md",
  backgroundColor: "$surface",
  // Row highlights reach the panel's edge; its corners clip them.
  overflow: "hidden",
});

export function Section({ title, children, grouped = false }: SectionProps) {
  return (
    <Stack gap="$xs">
      {title ? <SectionTitle title={title} grouped={grouped} /> : null}
      {grouped ? (
        <GroupedPanel borderRadius="$card">
          <GroupedSectionContext value>{children}</GroupedSectionContext>
        </GroupedPanel>
      ) : (
        children
      )}
    </Stack>
  );
}

export interface GroupedSectionRowProps {
  /** Heads the row, as a grouped `Section`'s title heads its first row. */
  title?: string | undefined;
  first: boolean;
  last: boolean;
  children: ReactNode;
}

/** One row of a grouped `Section`, for lists that render each row as its own item, like `VirtualList`. */
export function GroupedSectionRow({
  title,
  first,
  last,
  children,
}: GroupedSectionRowProps) {
  const corner = (rounded: boolean) => (rounded ? "$card" : "$none");
  return (
    <Stack gap="$xs">
      {title ? <SectionTitle title={title} grouped /> : null}
      <GroupedPanel
        borderTopLeftRadius={corner(first)}
        borderTopRightRadius={corner(first)}
        borderBottomLeftRadius={corner(last)}
        borderBottomRightRadius={corner(last)}
      >
        <GroupedSectionContext value>{children}</GroupedSectionContext>
      </GroupedPanel>
    </Stack>
  );
}

/** Scrolls a column of `ListRow`s vertically without clipping their highlights. */
export function ScrollList(props: GetProps<typeof ScrollView>) {
  return (
    <ScrollView
      // Outset by `$md`, the reach of ListRow highlights, and inset the content back.
      marginHorizontal={-space.md}
      contentContainerStyle={{ paddingHorizontal: space.md }}
      keyboardShouldPersistTaps="handled"
      {...props}
    />
  );
}

export { Image, ScrollView, Spacer } from "tamagui";
