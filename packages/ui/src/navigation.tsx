import type { ReactNode } from "react";
import { Pressable } from "./controls";
import { Icon, type IconName } from "./icons";
import { Row, Stack, Text } from "./layout";
import { useTourTarget } from "./tour-hooks";

export interface TopBarProps {
  title?: string | undefined;
  content?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  large?: boolean | undefined;
}
const sentenceCase = (s: string) =>
  s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase();

export function TopBar(p: TopBarProps) {
  const heading =
    p.content ??
    (p.title ? (
      <Text
        variant={p.large ? "heading" : "title"}
        color="$colorStrong"
        role="heading"
        aria-label={p.title}
        numberOfLines={1}
      >
        {sentenceCase(p.title)}
      </Text>
    ) : null);
  return (
    <Row
      role="banner"
      minHeight={p.large ? "$controlLg" : "$control"}
      paddingLeft="$xl"
      paddingRight={p.large ? "$md" : "$xl"}
      paddingVertical="$sm"
      gap={p.large ? "$xs" : "$sm"}
      backgroundColor="$background"
      zIndex="$sticky"
    >
      {p.large ? (
        <>
          <Row flex={1}>{heading}</Row>
          {p.leading}
          {p.trailing}
        </>
      ) : (
        <>
          <Row minWidth="$control" justifyContent="flex-start">
            {p.leading}
          </Row>
          <Row flex={1} justifyContent="center">
            {heading}
          </Row>
          <Row minWidth="$control" justifyContent="flex-end">
            {p.trailing}
          </Row>
        </>
      )}
    </Row>
  );
}

export interface NavItem<T extends string = string> {
  value: T;
  label: string;
  icon?: IconName | undefined;
  leading?: ReactNode;
  disabled?: boolean | undefined;
  testID?: string | undefined;
  tourTarget?: string | undefined;
}

function NavButton<T extends string>({
  item,
  active,
  onValueChange,
  variant,
}: {
  readonly item: NavItem<T>;
  readonly active: boolean;
  readonly onValueChange: (v: T) => void;
  readonly variant: "tab" | "rail";
}) {
  const glyph =
    item.leading ??
    (item.icon ? (
      <Icon name={item.icon} color={active ? "$accentText" : "$colorMuted"} />
    ) : null);
  const common = {
    ref: useTourTarget(item.tourTarget),
    "aria-label": item.label,
    testID: item.testID,
    disabled: item.disabled,
    onPress: () => onValueChange(item.value),
    justifyContent: "center" as const,
  };
  if (variant === "tab") {
    return (
      <Pressable
        {...common}
        role="tab"
        aria-selected={active}
        flex={1}
        minHeight="$control"
      >
        <Row
          justifyContent="center"
          width="$controlLg"
          height="$controlSm"
          borderRadius="$pill"
          backgroundColor={active ? "$accentSoft" : "$transparent"}
        >
          {glyph}
        </Row>
      </Pressable>
    );
  }
  return (
    <Pressable
      {...common}
      aria-current={active ? "page" : undefined}
      tooltip={item.label}
      width="$avatar"
      height="$avatar"
      borderRadius="$control"
      backgroundColor={active ? "$accentSoft" : "$transparent"}
      hoverStyle={{ backgroundColor: active ? "$accentSoft" : "$neutralSoft" }}
      transition="fast"
    >
      {glyph}
    </Pressable>
  );
}

export interface TabBarProps<T extends string> {
  accessibilityLabel: string;
  items: readonly NavItem<T>[];
  value: T | undefined;
  onValueChange: (value: T) => void;
}
export const TabBar = <T extends string>(p: TabBarProps<T>) => (
  <Row
    justifyContent="center"
    paddingHorizontal="$xs"
    paddingTop="$sm"
    paddingBottom="$xs"
    backgroundColor="$surface"
  >
    <Row
      role="tablist"
      aria-label={p.accessibilityLabel}
      flex={1}
      maxWidth="$sheetWidth"
      gap="$none"
    >
      {p.items.map((item) => (
        <NavButton
          key={item.value}
          item={item}
          active={item.value === p.value}
          onValueChange={p.onValueChange}
          variant="tab"
        />
      ))}
    </Row>
  </Row>
);

export interface NavigationRailProps<T extends string> {
  accessibilityLabel: string;
  items: readonly NavItem<T>[];
  footerItems?: readonly NavItem<T>[] | undefined;
  value: T | undefined;
  onValueChange: (value: T) => void;
  header?: ReactNode;
}
export function NavigationRail<T extends string>(p: NavigationRailProps<T>) {
  const render = (item: NavItem<T>) => (
    <NavButton
      key={item.value}
      item={item}
      active={item.value === p.value}
      onValueChange={p.onValueChange}
      variant="rail"
    />
  );
  return (
    <Stack
      role="navigation"
      aria-label={p.accessibilityLabel}
      flexShrink={0}
      alignItems="center"
      gap="$sm"
      paddingTop="$lg"
      paddingHorizontal="$sm"
      paddingBottom="$md"
      backgroundColor="$surface"
    >
      {p.header ? <Stack marginBottom="$lg">{p.header}</Stack> : null}
      <Stack flex={1} gap="$sm">
        {p.items.map(render)}
      </Stack>
      {p.footerItems?.map(render)}
    </Stack>
  );
}
