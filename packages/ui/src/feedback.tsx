import { useEffect, useState, type ReactNode } from "react";
import { View } from "tamagui";
import type { TransitionName } from "./animations";
import { useIosAnnouncement } from "./announce";
import { Button, IconButton, Pressable } from "./controls";
import type { LabeledAction } from "./controls";
import { Icon } from "./icons";
import type { IconName } from "./icons";
import { Row, Stack, Text } from "./layout";
import { SafeAreaTop } from "./safe-area-edges";
import { Spinner } from "./spinner";
import { toneColors, toneIcons } from "./styles";
import type { Tone } from "./tokens";
import { shadow } from "./tokens";

export interface NoticeProps {
  title: string;
  description?: ReactNode;
  tone?: Tone | undefined;
  icon?: IconName | undefined;
  /** An app-wide banner: a compact accent strip with the action at the end of its row. */
  solid?: boolean | undefined;
  action?: LabeledAction | undefined;
  /** Shows a close button; `label` is its accessibility label. */
  dismiss?: LabeledAction | undefined;
}

export function Notice({
  title,
  description,
  tone = "info",
  icon,
  solid = false,
  action,
  dismiss,
}: NoticeProps) {
  const colors = toneColors[tone];
  const color = solid ? "$onAccent" : colors.color;
  const actionButton = action ? (
    <Button
      size="sm"
      variant={solid ? "secondary" : "ghost"}
      alignSelf={solid ? "center" : "flex-start"}
      onPress={action.onPress}
    >
      {action.label}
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
      <Icon name={icon ?? toneIcons[tone]} color={color} />
      <Stack flex={1} gap="$xxs">
        <Text variant="label" color={color}>
          {title}
        </Text>
        {typeof description === "string" ? (
          <Text variant="caption" color={solid ? "$onAccent" : "$colorSubtle"}>
            {description}
          </Text>
        ) : (
          description
        )}
        {solid ? null : actionButton}
      </Stack>
      {solid ? actionButton : null}
      {dismiss ? (
        <IconButton
          icon="X"
          variant={solid ? "secondary" : "ghost"}
          accessibilityLabel={dismiss.label}
          size="sm"
          onPress={dismiss.onPress}
        />
      ) : null}
    </Row>
  );
}

/** A toast is either pressable as a whole or carries action buttons. */
export type ToastProps =
  | {
      title: string;
      actions?: ReadonlyArray<LabeledAction> | undefined;
      /** Runs on a tap anywhere on the toast, which screen readers still meet as plain text. */
      onDismiss?: (() => void) | undefined;
      onPress?: never;
    }
  | {
      title: string;
      onPress: () => void;
      actions?: never;
      onDismiss?: never;
    };

export function Toast({ title, actions, onDismiss, onPress }: ToastProps) {
  useIosAnnouncement(title);
  const Frame = onPress ? Pressable : Row;
  return (
    <Frame
      onPress={onPress ?? onDismiss}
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
        {title}
      </Text>
      {actions?.map((action) => (
        <Button
          key={action.label}
          size="sm"
          variant="ghost"
          onPress={action.onPress}
        >
          {action.label}
        </Button>
      ))}
    </Frame>
  );
}

/** Positions toasts under the top bar, above every overlay. Keep it mounted while empty: screen readers announce only what is added to a live region they already know. */
export function ToastStack({ children }: { children: ReactNode }) {
  return (
    <Stack
      position="absolute"
      top={0}
      right="$md"
      left="$md"
      zIndex="$toast"
      pointerEvents="box-none"
      aria-live="polite"
    >
      <SafeAreaTop>
        <Stack
          marginTop="$huge"
          alignItems="flex-end"
          gap="$sm"
          pointerEvents="box-none"
        >
          {children}
        </Stack>
      </SafeAreaTop>
    </Stack>
  );
}

export function LoadingState({ label }: { label: string }) {
  return (
    <Row justifyContent="center" padding="$lg" role="status" aria-busy>
      <Spinner />
      <Text variant="label" color="$colorMuted">
        {label}
      </Text>
    </Row>
  );
}

export interface StatusLineProps {
  label: string;
  /** Shows a spinner before the label while the app waits. */
  busy?: boolean | undefined;
  /** Rounds the corners, for a line that does not span the window. */
  rounded?: boolean | undefined;
}

/** A quiet full-width line that reports a background state, e.g. waiting for sync. */
export function StatusLine({
  label,
  busy = false,
  rounded = false,
}: StatusLineProps) {
  return (
    <Row
      gap="$sm"
      paddingVertical="$sm"
      paddingHorizontal="$xl"
      borderRadius={rounded ? "$sm" : undefined}
      backgroundColor="$neutralSoft"
      role="status"
      aria-live="polite"
    >
      {busy ? <Spinner color="$colorMuted" /> : null}
      <Text variant="caption" color="$colorMuted" flex={1}>
        {label}
      </Text>
    </Row>
  );
}

export interface ProgressProps {
  /** Between 0 and `max`. */
  value: number;
  max?: number | undefined;
  accessibilityLabel: string;
  tone?: Tone | undefined;
  /** Splits the track into equal steps that fill whole, e.g. phases of a flow. */
  segments?: number | undefined;
  /**
   * Glides the fill to each new value instead of jumping, and grows it in
   * from empty on mount; `countdown` bridges values that tick once a second.
   */
  transition?: TransitionName | undefined;
}

/** The fraction one painted frame late on mount, so a transitioned fill has an empty frame to grow from. */
const useFillFraction = (fraction: number, transitions: boolean): number => {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    // The first callback runs before the mount paints; the nested one after it.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPainted(true));
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  return transitions && !painted ? 0 : fraction;
};

export function Progress({
  value,
  max = 1,
  accessibilityLabel,
  tone = "accent",
  segments,
  transition,
}: ProgressProps) {
  const ratio = value / max;
  const fraction = Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0;
  const fillFraction = useFillFraction(fraction, transition !== undefined);
  const fill = toneColors[tone].solid;
  const a11y = {
    role: "progressbar",
    "aria-label": accessibilityLabel,
    "aria-valuemin": 0,
    "aria-valuemax": max,
    "aria-valuenow": fraction * max,
  } as const;
  if (segments) {
    const filled = Math.round(fraction * segments);
    return (
      <Row {...a11y} gap="$xs">
        {Array.from({ length: segments }, (_, index) => (
          <View
            key={index}
            flex={1}
            height="$track"
            borderRadius="$pill"
            backgroundColor={index < filled ? fill : "$neutralSoft"}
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
        width={`${fillFraction * 100}%`}
        borderRadius="$pill"
        backgroundColor={fill}
        transition={transition ?? null}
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

export function EmptyState({
  title,
  description,
  icon,
  action,
}: EmptyStateProps) {
  return (
    <Stack
      alignItems="center"
      gap="$md"
      paddingVertical="$xxxl"
      paddingHorizontal="$xl"
    >
      {icon ? (
        <View padding="$lg" borderRadius="$pill" backgroundColor="$accentSoft">
          <Icon name={icon} size="lg" color="$accentText" />
        </View>
      ) : null}
      <Text variant="title" textAlign="center">
        {title}
      </Text>
      {description ? (
        <Text color="$colorMuted" textAlign="center">
          {description}
        </Text>
      ) : null}
      {action}
    </Stack>
  );
}
