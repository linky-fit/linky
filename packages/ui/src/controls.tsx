import type { ComponentRef, ReactNode, Ref } from "react";
import { Slider, styled, useMedia, View } from "tamagui";
import type { ColorTokens, GetProps } from "tamagui";
import { busyControlLabel } from "./busy-label";
import { Icon } from "./icons";
import type { IconName, IconSize } from "./icons";
import { Row, Stack, Text } from "./layout";
import { Spinner } from "./spinner";
import { useTourTarget } from "./tour-hooks";
import { focusRing, focusRingInset, toneColors, tooltipProps } from "./styles";
import type { TextVariant, Tone } from "./tokens";
import { border, opacity, shadow, size as sizes, space } from "./tokens";

const PressableFrame = styled(View, {
  name: "Pressable",
  // Unlike its default JSX element, a string element gets the native `disabled`, which also blocks keys and form submits.
  render: "button",
  role: "button",
  focusable: true,
  flexDirection: "row",
  alignItems: "center",
  cursor: "pointer",
  backgroundColor: "$transparent",
  borderWidth: 0,
  padding: "$none",
  focusVisibleStyle: focusRing,
  disabledStyle: { opacity: opacity.disabled, cursor: "default" },
  // Tamagui's disabled button ignores the pointer, which would hide its tooltip.
  pointerEvents: "auto",
});

export type PressableProps = Omit<
  GetProps<typeof PressableFrame>,
  "disabled"
> & {
  ref?: Ref<ComponentRef<typeof PressableFrame>> | undefined;
  disabled?: boolean | undefined;
  /** Button HTML type on the web, e.g. `"submit"` inside a form. */
  type?: "button" | "submit" | "reset" | undefined;
  /** A browser tooltip on the web; ignored on native. */
  tooltip?: string | undefined;
};

/** An unstyled, focusable press target; every pressable in the library builds on it. */
export function Pressable({
  disabled,
  tooltip,
  onPress,
  onPressIn,
  onPressOut,
  onLongPress,
  ...props
}: PressableProps) {
  return (
    <PressableFrame
      type="button"
      disabled={Boolean(disabled)}
      aria-disabled={disabled || undefined}
      onPress={disabled ? undefined : onPress}
      onPressIn={disabled ? undefined : onPressIn}
      onPressOut={disabled ? undefined : onPressOut}
      onLongPress={disabled ? undefined : onLongPress}
      {...tooltipProps(tooltip)}
      {...props}
    />
  );
}

/** A labelled callback, rendered as a button by the component that takes it. */
export interface LabeledAction {
  label: string;
  onPress: () => void;
}

const buttonVariants = {
  primary: {
    background: "$accent",
    hover: "$accentHover",
    press: "$accentPress",
    color: "$onAccent",
  },
  secondary: {
    background: "$surfaceRaised",
    hover: "$backgroundPress",
    press: "$backgroundPress",
    color: "$color",
  },
  ghost: {
    background: "$transparent",
    hover: "$neutralSoft",
    press: "$neutralSoft",
    color: "$colorSubtle",
  },
  accent: {
    background: "$accentSoft",
    hover: "$accentSoft",
    press: "$accentSoft",
    color: "$accentText",
  },
  danger: {
    background: "$danger",
    hover: "$danger",
    press: "$danger",
    color: "$onDanger",
  },
} satisfies Record<
  string,
  {
    background: ColorTokens;
    hover: ColorTokens;
    press: ColorTokens;
    color: ColorTokens;
  }
>;

export type ButtonVariant = keyof typeof buttonVariants;

export interface ButtonProps extends Omit<
  PressableProps,
  "children" | "icon" | "size" | "variant"
> {
  children?: ReactNode;
  variant?: ButtonVariant | undefined;
  size?: "sm" | "md" | undefined;
  icon?: IconName | undefined;
  loading?: boolean | undefined;
  /** Runs on a press while `disabled` (not while loading), e.g. to point at the fields a form still needs. */
  onDisabledPress?: (() => void) | undefined;
}

export function Button({
  children,
  variant = "primary",
  size = "md",
  icon,
  loading = false,
  disabled,
  onDisabledPress,
  onPress,
  ...props
}: ButtonProps) {
  const colors = buttonVariants[variant];
  const small = size === "sm";
  const explainsDisabled =
    Boolean(disabled) && !loading && onDisabledPress !== undefined;
  const button = (
    <Pressable
      {...(variant === "primary"
        ? {
            disabledStyle: { opacity: opacity.disabledFill, cursor: "default" },
          }
        : {})}
      justifyContent="center"
      gap="$sm"
      minHeight={small ? "$controlSm" : "$control"}
      paddingHorizontal={small ? "$md" : "$lg"}
      paddingVertical={small ? "$xs" : "$md"}
      borderRadius={small ? "$pill" : "$control"}
      backgroundColor={colors.background}
      hoverStyle={{ backgroundColor: colors.hover }}
      pressStyle={{ backgroundColor: colors.press, opacity: opacity.dimmed }}
      disabled={disabled || loading}
      aria-busy={loading}
      {...busyControlLabel(children)}
      onPress={onPress}
      {...props}
    >
      {loading ? (
        <Spinner color={colors.color} />
      ) : icon ? (
        <Icon name={icon} color={colors.color} />
      ) : null}
      {typeof children === "string" || typeof children === "number" ? (
        <Text
          variant={small ? "caption" : "label"}
          bold
          color={colors.color}
          textAlign="center"
          numberOfLines={1}
        >
          {children}
        </Text>
      ) : (
        children
      )}
    </Pressable>
  );
  if (!explainsDisabled) return button;
  // A natively disabled button swallows the press (and Tamagui drops it for
  // `aria-disabled` too), so a transparent, unfocusable layer over the button
  // takes it. Assistive tech keeps seeing the disabled button underneath.
  return (
    <Stack position="relative" gap="$none">
      {button}
      <Stack
        position="absolute"
        top={0}
        right={0}
        bottom={0}
        left={0}
        aria-hidden
        onPress={onDisabledPress}
      />
    </Stack>
  );
}

export interface IconButtonProps extends Omit<
  ButtonProps,
  "children" | "icon" | "size" | "aria-label"
> {
  icon: IconName;
  accessibilityLabel: string;
  size?: "sm" | "md" | "lg" | undefined;
  /** Shows a dot in the corner, e.g. for activity waiting behind the button; name it in `accessibilityLabel`. */
  indicator?: Tone | undefined;
  /** Takes touches across a `$control` square without growing the layout; only for a button with no tappable neighbour within 6px, e.g. a lone field action. */
  fullTouchTarget?: boolean | undefined;
}

const iconButtonSizes = {
  sm: {
    box: "$controlSm",
    icon: "sm",
    touchInset: (sizes.controlSm - sizes.control) / 2,
  },
  md: { box: "$control", icon: "md", touchInset: 0 },
  lg: { box: "$controlLg", icon: "lg", touchInset: 0 },
} as const satisfies Record<
  string,
  { box: `$${string}`; icon: IconSize; touchInset: number }
>;

export function IconButton({
  icon,
  accessibilityLabel,
  variant = "ghost",
  size = "md",
  loading = false,
  disabled,
  indicator,
  fullTouchTarget = false,
  ...props
}: IconButtonProps) {
  const colors = buttonVariants[variant];
  const { box, icon: iconSize, touchInset } = iconButtonSizes[size];
  const color = variant === "ghost" ? "$color" : colors.color;
  return (
    <Pressable
      aria-label={accessibilityLabel}
      position="relative"
      justifyContent="center"
      width={box}
      height={box}
      flexShrink={0}
      borderRadius="$pill"
      backgroundColor={colors.background}
      hoverStyle={{ backgroundColor: colors.hover }}
      pressStyle={{ backgroundColor: colors.press, opacity: opacity.dimmed }}
      disabled={disabled || loading}
      aria-busy={loading}
      {...props}
    >
      {loading ? (
        <Spinner color={color} />
      ) : (
        <Icon name={icon} size={iconSize} color={color} />
      )}
      {indicator ? <IndicatorDot tone={indicator} /> : null}
      {fullTouchTarget && touchInset < 0 ? (
        <View
          position="absolute"
          top={touchInset}
          right={touchInset}
          bottom={touchInset}
          left={touchInset}
          aria-hidden
        />
      ) : null}
    </Pressable>
  );
}

/** A status dot in a control's corner, cut out of the page by a ring of page fill. */
export function IndicatorDot({ tone }: { tone: Tone }) {
  return (
    <View
      position="absolute"
      top={-border.emphasis}
      right={-border.emphasis}
      padding={border.emphasis}
      borderRadius="$pill"
      backgroundColor="$background"
      aria-hidden
    >
      <View
        width="$dot"
        height="$dot"
        borderRadius="$pill"
        backgroundColor={toneColors[tone].solid}
      />
    </View>
  );
}

export interface SwitchProps {
  accessibilityLabel: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean | undefined;
}

export function Switch({
  accessibilityLabel,
  value,
  onValueChange,
  disabled,
}: SwitchProps) {
  return (
    <Pressable
      role="switch"
      aria-checked={value}
      aria-label={accessibilityLabel}
      disabled={disabled}
      onPress={() => onValueChange(!value)}
      width="$control"
      height="$iconLg"
      flexShrink={0}
      paddingHorizontal="$xxs"
      borderRadius="$pill"
      justifyContent={value ? "flex-end" : "flex-start"}
      backgroundColor={value ? "$accent" : "$neutral"}
    >
      <View
        width="$icon"
        height="$icon"
        borderRadius="$pill"
        backgroundColor="$knob"
        boxShadow={shadow.raised}
      />
    </Pressable>
  );
}

export interface ChipProps {
  label: string;
  selected?: boolean | undefined;
  onPress: () => void;
  disabled?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  /** Ends the chip with a cross and makes its press remove it, e.g. an applied filter. */
  removable?: boolean | undefined;
}

/** A selectable pill: filters, reactions and choices. */
export function Chip({
  label,
  selected = false,
  onPress,
  disabled,
  accessibilityLabel,
  removable = false,
}: ChipProps) {
  const color = selected ? "$accentText" : "$colorSubtle";
  return (
    <Pressable
      aria-pressed={removable ? undefined : selected}
      aria-label={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
      gap="$xs"
      minHeight="$controlSm"
      paddingHorizontal="$md"
      borderRadius="$pill"
      backgroundColor={selected ? "$accentSoft" : "$neutralSoft"}
      hoverStyle={{ opacity: opacity.dimmed }}
      // Chips often scroll sideways in a row no taller than they are.
      focusVisibleStyle={focusRingInset}
    >
      <Text variant="caption" bold color={color} numberOfLines={1}>
        {label}
      </Text>
      {removable ? <Icon name="X" size="sm" color={color} /> : null}
    </Pressable>
  );
}

export interface OptionTileProps extends Omit<
  PressableProps,
  "children" | "icon"
> {
  label: string;
  /** A large icon above the label; use `leading` for anything else, e.g. an avatar. */
  icon?: IconName | undefined;
  leading?: ReactNode;
  /** Makes the tile a toggle announced as pressed or not; leave it out for an action tile. */
  selected?: boolean | undefined;
  /** How large the label reads: `lg` for a figure the tile stands for, e.g. a tip of "10 %". */
  size?: "sm" | "md" | "lg" | undefined;
  /** Shown below the label, e.g. a caption. */
  children?: ReactNode;
}

const optionLabelVariant = {
  sm: "caption",
  md: "title",
  lg: "display",
} as const satisfies Record<NonNullable<OptionTileProps["size"]>, TextVariant>;

/** A tile with a picture above a short label, for a choice in a row or grid or for an action. */
export function OptionTile({
  label,
  icon,
  leading,
  selected,
  size = "sm",
  children,
  ...props
}: OptionTileProps) {
  return (
    <Pressable
      aria-pressed={selected}
      flexDirection="column"
      justifyContent="center"
      gap="$xs"
      paddingVertical="$md"
      paddingHorizontal="$sm"
      borderRadius="$card"
      backgroundColor={selected ? "$accentSoft" : "$surface"}
      hoverStyle={{ opacity: opacity.dimmed }}
      {...props}
    >
      {icon ? <Icon name={icon} size="lg" /> : leading}
      <Text
        variant={optionLabelVariant[size]}
        bold
        textAlign="center"
        numberOfLines={2}
      >
        {label}
      </Text>
      {children}
    </Pressable>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName | undefined;
  disabled?: boolean | undefined;
}

export interface SegmentedControlProps<T extends string> {
  accessibilityLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
}

export function SegmentedControl<T extends string>({
  accessibilityLabel,
  value,
  options,
  onValueChange,
}: SegmentedControlProps<T>) {
  return (
    <Row
      role="radiogroup"
      aria-label={accessibilityLabel}
      alignItems="stretch"
      gap="$xs"
      padding="$xs"
      borderRadius="$pill"
      backgroundColor="$neutralSoft"
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <Pressable
            key={option.value}
            role="radio"
            aria-checked={selected}
            disabled={option.disabled}
            onPress={() => onValueChange(option.value)}
            flex={1}
            justifyContent="center"
            minHeight="$controlSm"
            paddingHorizontal="$md"
            paddingVertical="$xs"
            borderRadius="$pill"
            gap="$xs"
            backgroundColor={selected ? "$accent" : "$transparent"}
          >
            {option.icon ? (
              <Icon
                name={option.icon}
                size="sm"
                color={selected ? "$onAccent" : "$colorSubtle"}
              />
            ) : null}
            <Text
              variant="caption"
              bold
              color={selected ? "$onAccent" : "$colorSubtle"}
              textAlign="center"
              numberOfLines={2}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </Row>
  );
}

export interface StepperProps {
  accessibilityLabel: string;
  value: number;
  valueText?: string | undefined;
  min: number;
  max: number;
  step?: number | undefined;
  onValueChange: (value: number) => void;
  decreaseLabel: string;
  increaseLabel: string;
  disabled?: boolean | undefined;
}

export function Stepper({
  accessibilityLabel,
  value,
  valueText,
  min,
  max,
  step = 1,
  onValueChange,
  decreaseLabel,
  increaseLabel,
  disabled,
}: StepperProps) {
  return (
    <Row
      role="group"
      aria-label={accessibilityLabel}
      alignSelf="flex-start"
      gap="$xs"
      padding="$xxs"
      borderRadius="$pill"
      backgroundColor="$neutralSoft"
    >
      <IconButton
        icon="Minus"
        accessibilityLabel={decreaseLabel}
        size="sm"
        variant="secondary"
        disabled={disabled || value <= min}
        onPress={() => onValueChange(Math.max(min, value - step))}
      />
      <Text
        variant="label"
        bold
        minWidth="$controlSm"
        textAlign="center"
        aria-live="polite"
      >
        {valueText ?? value}
      </Text>
      <IconButton
        icon="Plus"
        accessibilityLabel={increaseLabel}
        size="sm"
        variant="secondary"
        disabled={disabled || value >= max}
        onPress={() => onValueChange(Math.min(max, value + step))}
      />
    </Row>
  );
}

export interface SliderFieldProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number | undefined;
  onValueChange: (value: number) => void;
  disabled?: boolean | undefined;
}

export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  onValueChange,
  disabled = false,
}: SliderFieldProps) {
  return (
    <Stack gap="$sm" opacity={disabled ? opacity.disabled : undefined}>
      <Text variant="label" color="$colorSubtle">
        {label}
      </Text>
      <Slider
        value={[value]}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        onValueChange={([next]) => {
          if (next !== undefined) onValueChange(next);
        }}
        height="$iconLg"
      >
        <Slider.Track
          height="$track"
          marginTop={(sizes.iconLg - sizes.track) / 2}
          borderRadius="$pill"
          backgroundColor="$neutralSoft"
        >
          <Slider.TrackActive backgroundColor="$accent" />
        </Slider.Track>
        <Slider.Thumb
          unstyled
          index={0}
          size="$icon"
          circular
          position="absolute"
          aria-label={label}
          backgroundColor="$accent"
          hoverStyle={{ backgroundColor: "$accentHover" }}
          pressStyle={{ backgroundColor: "$accentPress" }}
          focusVisibleStyle={focusRing}
        />
      </Slider>
    </Stack>
  );
}

export interface FloatingActionButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID?: string | undefined;
  /** Registers the button as this tour target. */
  tourTarget?: string | undefined;
}

/**
 * A screen's main action in its bottom corner: a round icon on phones, a
 * labelled pill on wide screens. The parent is the positioned frame, and its
 * scrolling content keeps `floatingActionButtonClearance` free at the end.
 */
export function FloatingActionButton({
  icon,
  label,
  onPress,
  testID,
  tourTarget,
}: FloatingActionButtonProps) {
  const { wide } = useMedia();
  return (
    <Stack
      ref={useTourTarget(tourTarget)}
      position="absolute"
      right={wide ? "$xxl" : "$xl"}
      bottom={wide ? "$xxl" : "$xl"}
      zIndex="$sticky"
    >
      {wide ? (
        <Button
          icon={icon}
          borderRadius="$pill"
          boxShadow={shadow.raised}
          onPress={onPress}
          testID={testID}
        >
          {label}
        </Button>
      ) : (
        <IconButton
          icon={icon}
          accessibilityLabel={label}
          variant="primary"
          size="lg"
          boxShadow={shadow.raised}
          onPress={onPress}
          testID={testID}
          tooltip={label}
        />
      )}
    </Stack>
  );
}

/** Room a scrolling body keeps free below its content for a `FloatingActionButton`. */
export const floatingActionButtonClearance = sizes.controlLg + space.xxxl;

export function CallControl({
  icon,
  label,
  onPress,
  testID,
  variant = "secondary",
}: LabeledAction & {
  icon: IconName;
  testID?: string;
  variant?: "primary" | "secondary" | "danger";
}) {
  const colors = buttonVariants[variant];
  return (
    <Pressable
      flex={1}
      flexDirection="column"
      gap="$sm"
      aria-label={label}
      testID={testID}
      onPress={onPress}
      pressStyle={{ opacity: opacity.dimmed }}
    >
      <Stack
        width="$row"
        height="$row"
        borderRadius="$pill"
        backgroundColor={colors.background}
        alignItems="center"
        justifyContent="center"
      >
        <Icon name={icon} size="lg" color={colors.color} />
      </Stack>
      <Text variant="label" textAlign="center">
        {label}
      </Text>
    </Pressable>
  );
}
