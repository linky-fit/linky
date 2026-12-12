import { useState, type ReactNode } from "react";
import { isWeb, ScrollView, View } from "tamagui";
import { Pressable } from "./controls";
import { Icon } from "./icons";
import { Caption, Row, Stack, Text } from "./layout";
import { toneColors } from "./styles";
import { border, size, type Tone } from "./tokens";

export interface DataColumn {
  key: string;
  label: string;
  span?: number | undefined;
}
export interface DataRow {
  key: string;
  cells: readonly ReactNode[];
}
export interface DataTableProps {
  accessibilityLabel: string;
  columns: readonly DataColumn[];
  rows: readonly DataRow[];
  fill?: boolean | undefined;
}
export function DataTable(p: DataTableProps) {
  const colW = (c: DataColumn) =>
    p.fill
      ? { flex: c.span ?? 1, flexBasis: 0 }
      : { width: (c.span ?? 1) * size.column };
  const table = (
    <Stack role="table" aria-label={p.accessibilityLabel} gap="$none">
      <Row role="row" gap="$none" backgroundColor="$neutralSoft">
        {p.columns.map((c) => (
          <Text
            key={c.key}
            role="columnheader"
            variant="label"
            {...colW(c)}
            padding="$sm"
          >
            {c.label}
          </Text>
        ))}
      </Row>
      {p.rows.map((row) => (
        <Row
          key={row.key}
          role="row"
          gap="$none"
          alignItems="flex-start"
          borderBottomWidth={border.hairline}
          borderColor="$borderColor"
        >
          {p.columns.map((c, i) => (
            <Stack key={c.key} role="cell" {...colW(c)} padding="$sm">
              {typeof row.cells[i] === "string" ||
              typeof row.cells[i] === "number" ? (
                <Text variant="caption" userSelect="text">
                  {row.cells[i]}
                </Text>
              ) : (
                row.cells[i]
              )}
            </Stack>
          ))}
        </Row>
      ))}
    </Stack>
  );
  return p.fill ? (
    table
  ) : (
    <ScrollView horizontal width="100%">
      {table}
    </ScrollView>
  );
}

export interface DisclosureProps {
  title: string;
  children: ReactNode;
  defaultOpen?: boolean | undefined;
}
export function Disclosure(p: DisclosureProps) {
  const [open, setOpen] = useState(Boolean(p.defaultOpen));
  return (
    <Stack gap="$sm" minWidth={0} maxWidth="100%">
      <Pressable
        gap="$sm"
        minHeight="$control"
        minWidth={0}
        maxWidth="100%"
        aria-expanded={open}
        onPress={() => setOpen(!open)}
      >
        <Icon
          name={open ? "ChevronDown" : "ChevronRight"}
          size="sm"
          color="$colorMuted"
        />
        <Text variant="label" flexShrink={1} numberOfLines={1}>
          {p.title}
        </Text>
      </Pressable>
      {open ? p.children : null}
    </Stack>
  );
}

export const CodeBlock = (p: {
  children: string;
  testID?: string | undefined;
}) => (
  <Text
    testID={p.testID}
    mono
    variant="caption"
    userSelect="text"
    $platform-web={{ wordBreak: "break-all" }}
    padding="$md"
    borderRadius="$control"
    backgroundColor="$neutralSoft"
    color="$colorStrong"
  >
    {p.children}
  </Text>
);

export interface DataValueProps {
  value: string;
  previewLength?: number | undefined;
}
export function DataValue(p: DataValueProps) {
  const len = p.previewLength ?? 40;
  if (!isWeb && p.value.length > len) {
    return (
      <Disclosure title={p.value.slice(0, len)}>
        <CodeBlock>{p.value}</CodeBlock>
      </Disclosure>
    );
  }
  return (
    <Text
      variant="caption"
      userSelect="text"
      numberOfLines={1}
      flexShrink={1}
      {...(isWeb ? { title: p.value } : {})}
    >
      {isWeb ? p.value.slice(0, len) : p.value}
    </Text>
  );
}

export interface TimelineRowProps {
  time: string;
  channel: string;
  tag: string;
  summary: string;
  clientLabel?: string | undefined;
  tone?: Tone | undefined;
  selected?: boolean | undefined;
  related?: boolean | undefined;
  onPress: () => void;
  id?: string | undefined;
  testID?: string | undefined;
}
const compactFull = {
  flexGrow: 0,
  flexShrink: 0,
  flexBasis: "auto",
  width: "100%",
} as const;
const monoCol = {
  mono: true,
  variant: "caption",
  flexShrink: 0,
  $compact: { width: "auto" },
} as const;

export function TimelineRow(p: TimelineRowProps) {
  const c = toneColors[p.tone ?? "neutral"];
  return (
    <Pressable
      {...(p.id ? { id: p.id } : {})}
      testID={p.testID}
      onPress={p.onPress}
      aria-pressed={Boolean(p.selected)}
      minWidth="$contentWidth"
      gap="$sm"
      paddingHorizontal="$sm"
      paddingVertical="$xs"
      $compact={{
        minWidth: 0,
        width: "100%",
        flexDirection: "column",
        alignItems: "stretch",
        gap: "$xs",
        paddingVertical: "$sm",
      }}
      backgroundColor={
        p.selected ? "$infoSoft" : p.related ? "$warningSoft" : "$transparent"
      }
      hoverStyle={{ backgroundColor: "$neutralSoft" }}
    >
      <View
        width={border.emphasis}
        alignSelf="stretch"
        $compact={{ display: "none" }}
        backgroundColor={
          p.selected ? "$infoText" : p.related ? "$warningText" : "$transparent"
        }
      />
      <Row gap="$sm" flexShrink={0} $compact={{ flexWrap: "wrap", gap: "$xs" }}>
        <Text {...monoCol} color="$colorMuted" width="$hero">
          {p.time}
        </Text>
        {p.clientLabel ? (
          <Text {...monoCol} color="$colorMuted" width="$row">
            {p.clientLabel}
          </Text>
        ) : null}
        <Text
          {...monoCol}
          bold
          color={c.color}
          backgroundColor={c.background}
          borderRadius="$sm"
          paddingHorizontal="$xs"
          width="$hero"
          numberOfLines={1}
        >
          {p.channel}
        </Text>
      </Row>
      <Row
        gap="$sm"
        flex={1}
        minWidth={0}
        $compact={{
          ...compactFull,
          flexDirection: "column",
          alignItems: "flex-start",
          gap: "$xxs",
        }}
      >
        <Text
          mono
          variant="caption"
          width="$column"
          $compact={{ width: "100%" }}
          flexShrink={0}
          numberOfLines={1}
        >
          {p.tag}
        </Text>
        <Caption flex={1} $compact={compactFull} numberOfLines={2}>
          {p.summary}
        </Caption>
      </Row>
    </Pressable>
  );
}
