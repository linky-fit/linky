import { useEffect, useState, type ReactNode } from "react";
import { View } from "tamagui";
import type { TransitionName } from "./animations";
import {
  Button,
  IconButton,
  Pressable,
  Spinner,
  type LabeledAction,
} from "./controls";
import { Icon, type IconName } from "./icons";
import { Caption, Circle, Row, Stack, Text } from "./layout";
import { toneColors, toneIcons } from "./styles";
import { shadow, type Tone } from "./tokens";

export interface NoticeProps {
  title: string;
  description?: ReactNode;
  tone?: Tone | undefined;
  icon?: IconName | undefined;
  solid?: boolean | undefined;
  action?: LabeledAction | undefined;
  dismiss?: LabeledAction | undefined;
}
export function Notice(p: NoticeProps) {
  const tone = p.tone ?? "info";
  const solid = Boolean(p.solid);
  const colors = toneColors[tone];
  const color = solid ? "$onAccent" : colors.color;
  const actionBtn = p.action ? (
    <Button
      size="sm"
      variant={solid ? "secondary" : "ghost"}
      alignSelf={solid ? "center" : "flex-start"}
      onPress={p.action.onPress}
    >
      {p.action.label}
    </Button>
  ) : null;
  return (
    <Row
      alignItems={solid ? "center" : "flex-start"}
      gap="$sm"
      paddingHorizontal="$md"
      paddingVertical={solid ? "$sm" : "$md"}
      borderRadius={solid ? undefined : "$control"}
      backgroundColor={solid ? "$accent" : colors.background}
      role={tone === "danger" ? "alert" : "status"}
    >
      <Icon name={p.icon ?? toneIcons[tone]} color={color} />
      <Stack flex={1} gap="$xxs">
        <Text variant="label" color={color}>
          {p.title}
        </Text>
        {typeof p.description === "string" ? (
          <Text variant="caption" color={solid ? "$onAccent" : "$colorSubtle"}>
            {p.description}
          </Text>
        ) : (
          p.description
        )}
        {solid ? null : actionBtn}
      </Stack>
      {solid ? actionBtn : null}
      {p.dismiss ? (
        <IconButton
          icon="X"
          variant={solid ? "secondary" : "ghost"}
          accessibilityLabel={p.dismiss.label}
          size="sm"
          onPress={p.dismiss.onPress}
        />
      ) : null}
    </Row>
  );
}

export type ToastProps =
  | {
      title: string;
      actions?: ReadonlyArray<LabeledAction> | undefined;
      onPress?: never;
    }
  | { title: string; onPress: () => void; actions?: never };
export function Toast(p: ToastProps) {
  const Frame = p.onPress ? Pressable : Row;
  return (
    <Frame
      onPress={p.onPress}
      gap="$md"
      paddingHorizontal="$md"
      paddingVertical="$sm"
      minHeight="$control"
      maxWidth="$sheetWidth"
      borderRadius="$control"
      backgroundColor="$surface"
      boxShadow={shadow.floating}
    >
      <Text variant="label" fontWeight="$regular" flex={1}>
        {p.title}
      </Text>
      {p.actions?.map((a) => (
        <Button key={a.label} size="sm" variant="ghost" onPress={a.onPress}>
          {a.label}
        </Button>
      ))}
    </Frame>
  );
}

export const ToastStack = ({ children }: { children: ReactNode }) => (
  <Stack
    position="absolute"
    top="$huge"
    right="$md"
    left="$md"
    alignItems="flex-end"
    gap="$sm"
    zIndex="$toast"
    pointerEvents="box-none"
    aria-live="polite"
  >
    {children}
  </Stack>
);

export const LoadingState = ({ label }: { label: string }) => (
  <Row justifyContent="center" padding="$lg" role="status" aria-busy>
    <Spinner />
    <Text variant="label" color="$colorMuted">
      {label}
    </Text>
  </Row>
);

export interface StatusLineProps {
  label: string;
  busy?: boolean | undefined;
  rounded?: boolean | undefined;
}
export const StatusLine = (p: StatusLineProps) => (
  <Row
    gap="$sm"
    paddingVertical="$sm"
    paddingHorizontal="$xl"
    borderRadius={p.rounded ? "$sm" : undefined}
    backgroundColor="$neutralSoft"
    role="status"
    aria-live="polite"
  >
    {p.busy ? <Spinner color="$colorMuted" /> : null}
    <Caption flex={1}>{p.label}</Caption>
  </Row>
);

export interface ProgressProps {
  value: number;
  max?: number | undefined;
  accessibilityLabel: string;
  tone?: Tone | undefined;
  segments?: number | undefined;
  transition?: TransitionName | undefined;
}
export function Progress(p: ProgressProps) {
  const max = p.max ?? 1;
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let f = requestAnimationFrame(() => {
      f = requestAnimationFrame(() => setPainted(true));
    });
    return () => cancelAnimationFrame(f);
  }, []);
  const r = p.value / max;
  const frac = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0;
  const fill = toneColors[p.tone ?? "accent"].solid;
  const a11y = {
    role: "progressbar",
    "aria-label": p.accessibilityLabel,
    "aria-valuemin": 0,
    "aria-valuemax": max,
    "aria-valuenow": frac * max,
  } as const;
  if (p.segments) {
    const filled = Math.round(frac * p.segments);
    return (
      <Row {...a11y} gap="$xs">
        {Array.from({ length: p.segments }, (_, i) => (
          <View
            key={i}
            flex={1}
            height="$track"
            borderRadius="$pill"
            backgroundColor={i < filled ? fill : "$neutralSoft"}
          />
        ))}
      </Row>
    );
  }
  return (
    <View
      {...a11y}
      height="$track"
      borderRadius="$pill"
      overflow="hidden"
      backgroundColor="$neutralSoft"
    >
      <View
        height="100%"
        width={`${(p.transition !== undefined && !painted ? 0 : frac) * 100}%`}
        borderRadius="$pill"
        backgroundColor={fill}
        transition={p.transition ?? null}
      />
    </View>
  );
}

export interface EmptyStateProps {
  title: string;
  description?: string | undefined;
  icon?: IconName | undefined;
  action?: ReactNode;
}
export const EmptyState = (p: EmptyStateProps) => (
  <Stack
    alignItems="center"
    gap="$md"
    paddingVertical="$xxxl"
    paddingHorizontal="$xl"
  >
    {p.icon ? (
      <Circle padding="$lg" backgroundColor="$accentSoft">
        <Icon name={p.icon} size="lg" color="$accentText" />
      </Circle>
    ) : null}
    <Text variant="title" textAlign="center">
      {p.title}
    </Text>
    {p.description ? (
      <Text color="$colorMuted" textAlign="center">
        {p.description}
      </Text>
    ) : null}
    {p.action}
  </Stack>
);
