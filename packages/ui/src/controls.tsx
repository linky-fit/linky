import type { ComponentRef, ReactNode, Ref } from "react";
import { ActivityIndicator } from "react-native";
import {
  Form as TamaguiForm,
  getVariableValue,
  isWeb,
  Slider,
  styled,
  useFormContext,
  useMedia,
  useTheme,
  View,
  type ColorTokens,
  type GetProps,
} from "tamagui";
import { Icon, type IconName, type IconSize } from "./icons";
import { Circle, Row, Stack, Text } from "./layout";
import {
  busyControlLabel,
  focusRing,
  toneColors,
  tooltipProps,
} from "./styles";
import {
  border,
  opacity,
  shadow,
  size as sizes,
  space,
  type Tone,
} from "./tokens";
import { useTourTarget } from "./tour-hooks";

export interface SpinnerProps {
  size?: "sm" | "lg" | undefined;
  color?: ColorTokens | undefined;
  accessibilityLabel?: string | undefined;
}
export function Spinner(p: SpinnerProps) {
  const color = p.color ?? "$accent";
  const themed = useTheme()[color.slice(1)];
  return (
    <ActivityIndicator
      size={(p.size ?? "sm") === "sm" ? "small" : "large"}
      color={themed ? getVariableValue(themed) : color}
      role="progressbar"
      aria-label={p.accessibilityLabel}
    />
  );
}

const PressableFrame = styled(View, {
  name: "Pressable",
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
  pointerEvents: "auto",
});

export type PressableProps = Omit<
  GetProps<typeof PressableFrame>,
  "disabled"
> & {
  ref?: Ref<ComponentRef<typeof PressableFrame>> | undefined;
  disabled?: boolean | undefined;
  type?: "button" | "submit" | "reset" | undefined;
  tooltip?: string | undefined;
};

export function Pressable({
  disabled,
  tooltip,
  onPress,
  onPressIn,
  onPressOut,
  onLongPress,
  ...rest
}: PressableProps) {
  const off = Boolean(disabled);
  return (
    <PressableFrame
      type="button"
      disabled={off}
      aria-disabled={disabled || undefined}
      onPress={off ? undefined : onPress}
      onPressIn={off ? undefined : onPressIn}
      onPressOut={off ? undefined : onPressOut}
      onLongPress={off ? undefined : onLongPress}
      {...tooltipProps(tooltip)}
      {...rest}
    />
  );
}

export interface LabeledAction {
  label: string;
  onPress: () => void;
}

const bv = (
  background: ColorTokens,
  color: ColorTokens,
  hover: ColorTokens = background,
  press: ColorTokens = hover,
) => ({ background, color, hover, press });

const buttonVariants = {
  primary: bv("$accent", "$onAccent", "$accentHover", "$accentPress"),
  secondary: bv("$surfaceRaised", "$color", "$backgroundPress"),
  ghost: bv("$transparent", "$colorSubtle", "$neutralSoft"),
  accent: bv("$accentSoft", "$accentText"),
  danger: bv("$danger", "$onDanger"),
};
export type ButtonVariant = keyof typeof buttonVariants;

const btnSurface = (v: ButtonVariant) => {
  const c = buttonVariants[v];
  return {
    backgroundColor: c.background,
    hoverStyle: { backgroundColor: c.hover },
    pressStyle: { backgroundColor: c.press, opacity: opacity.dimmed },
  };
};

export interface ButtonProps extends Omit<
  PressableProps,
  "children" | "icon" | "size" | "variant"
> {
  children?: ReactNode;
  variant?: ButtonVariant | undefined;
  size?: "sm" | "md" | undefined;
  icon?: IconName | undefined;
  loading?: boolean | undefined;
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
  ...rest
}: ButtonProps) {
  const { color } = buttonVariants[variant];
  const sm = size === "sm";
  const btn = (
    <Pressable
      {...(variant === "primary"
        ? {
            disabledStyle: { opacity: opacity.disabledFill, cursor: "default" },
          }
        : {})}
      justifyContent="center"
      gap="$sm"
      minHeight={sm ? "$controlSm" : "$control"}
      paddingHorizontal={sm ? "$md" : "$lg"}
      paddingVertical={sm ? "$xs" : "$md"}
      borderRadius={sm ? "$pill" : "$control"}
      {...btnSurface(variant)}
      disabled={disabled || loading}
      aria-busy={loading}
      {...busyControlLabel(children)}
      {...rest}
    >
      {loading ? (
        <Spinner color={color} />
      ) : icon ? (
        <Icon name={icon} color={color} />
      ) : null}
      {typeof children === "string" || typeof children === "number" ? (
        <Text
          variant={sm ? "caption" : "label"}
          bold
          color={color}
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
  if (!disabled || loading || !onDisabledPress) return btn;
  return (
    <Stack position="relative" gap="$none">
      {btn}
      <Stack
        position="absolute"
        inset={0}
        aria-hidden
        onPress={onDisabledPress}
      />
    </Stack>
  );
}

export const Form = styled(TamaguiForm, {
  name: "Form",
  gap: "$md",
  minWidth: 0,
});
export type FormProps = GetProps<typeof Form>;
export type SubmitButtonProps = Omit<ButtonProps, "onPress" | "type">;
export function SubmitButton(props: SubmitButtonProps) {
  const { onSubmit } = useFormContext();
  return (
    <Button
      {...props}
      {...(isWeb ? { type: "submit" } : { onPress: onSubmit })}
    />
  );
}

export interface IconButtonProps extends Omit<
  ButtonProps,
  "children" | "icon" | "size" | "aria-label"
> {
  icon: IconName;
  accessibilityLabel: string;
  size?: "sm" | "md" | "lg" | undefined;
  indicator?: Tone | undefined;
  fullTouchTarget?: boolean | undefined;
}
const iconBtnSizes = {
  sm: {
    box: "$controlSm",
    icon: "sm",
    inset: (sizes.controlSm - sizes.control) / 2,
  },
  md: { box: "$control", icon: "md", inset: 0 },
  lg: { box: "$controlLg", icon: "lg", inset: 0 },
} as const satisfies Record<
  string,
  { box: `$${string}`; icon: IconSize; inset: number }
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
  ...rest
}: IconButtonProps) {
  const { box, icon: iconSize, inset } = iconBtnSizes[size];
  const color = variant === "ghost" ? "$color" : buttonVariants[variant].color;
  return (
    <Pressable
      aria-label={accessibilityLabel}
      position="relative"
      justifyContent="center"
      width={box}
      height={box}
      flexShrink={0}
      borderRadius="$pill"
      {...btnSurface(variant)}
      disabled={disabled || loading}
      aria-busy={loading}
      {...rest}
    >
      {loading ? (
        <Spinner color={color} />
      ) : (
        <Icon name={icon} size={iconSize} color={color} />
      )}
      {indicator ? <IndicatorDot tone={indicator} /> : null}
      {fullTouchTarget && inset < 0 ? (
        <View position="absolute" inset={inset} aria-hidden />
      ) : null}
    </Pressable>
  );
}

export const IndicatorDot = ({ tone }: { tone: Tone }) => (
  <Circle
    position="absolute"
    top={-border.emphasis}
    right={-border.emphasis}
    padding={border.emphasis}
    backgroundColor="$background"
    aria-hidden
  >
    <Circle size="$dot" backgroundColor={toneColors[tone].solid} />
  </Circle>
);

export interface SwitchProps {
  accessibilityLabel: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
  disabled?: boolean | undefined;
}
export const Switch = (p: SwitchProps) => (
  <Pressable
    role="switch"
    aria-checked={p.value}
    aria-label={p.accessibilityLabel}
    disabled={p.disabled}
    onPress={() => p.onValueChange(!p.value)}
    width="$control"
    height="$iconLg"
    flexShrink={0}
    paddingHorizontal="$xxs"
    borderRadius="$pill"
    justifyContent={p.value ? "flex-end" : "flex-start"}
    backgroundColor={p.value ? "$accent" : "$neutral"}
  >
    <Circle size="$icon" backgroundColor="$knob" boxShadow={shadow.raised} />
  </Pressable>
);

export interface ChipProps {
  label: string;
  selected?: boolean | undefined;
  onPress: () => void;
  disabled?: boolean | undefined;
  accessibilityLabel?: string | undefined;
  removable?: boolean | undefined;
}
export function Chip(p: ChipProps) {
  const sel = Boolean(p.selected);
  const color = sel ? "$accentText" : "$colorSubtle";
  return (
    <Pressable
      aria-pressed={p.removable ? undefined : sel}
      aria-label={p.accessibilityLabel}
      onPress={p.onPress}
      disabled={p.disabled}
      gap="$xs"
      minHeight="$controlSm"
      paddingHorizontal="$md"
      borderRadius="$pill"
      backgroundColor={sel ? "$accentSoft" : "$neutralSoft"}
      hoverStyle={{ opacity: opacity.dimmed }}
    >
      <Text variant="caption" bold color={color} numberOfLines={1}>
        {p.label}
      </Text>
      {p.removable ? <Icon name="X" size="sm" color={color} /> : null}
    </Pressable>
  );
}

export interface OptionTileProps extends Omit<
  PressableProps,
  "children" | "icon"
> {
  label: string;
  icon?: IconName | undefined;
  leading?: ReactNode;
  selected?: boolean | undefined;
  children?: ReactNode;
}
export const OptionTile = ({
  label,
  icon,
  leading,
  selected,
  children,
  ...rest
}: OptionTileProps) => (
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
    {...rest}
  >
    {icon ? <Icon name={icon} size="lg" /> : leading}
    <Text variant="caption" bold textAlign="center" numberOfLines={2}>
      {label}
    </Text>
    {children}
  </Pressable>
);

export interface SegmentedOption<T extends string> {
  value: T;
  label: string;
  disabled?: boolean | undefined;
}
export interface SegmentedControlProps<T extends string> {
  accessibilityLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
}
export function SegmentedControl<T extends string>(
  p: SegmentedControlProps<T>,
) {
  return (
    <Row
      role="radiogroup"
      aria-label={p.accessibilityLabel}
      alignItems="stretch"
      gap="$xs"
      padding="$xs"
      borderRadius="$pill"
      backgroundColor="$neutralSoft"
    >
      {p.options.map((o) => {
        const sel = o.value === p.value;
        return (
          <Pressable
            key={o.value}
            role="radio"
            aria-checked={sel}
            disabled={o.disabled}
            onPress={() => p.onValueChange(o.value)}
            flex={1}
            justifyContent="center"
            minHeight="$controlSm"
            paddingHorizontal="$md"
            paddingVertical="$xs"
            borderRadius="$pill"
            backgroundColor={sel ? "$accent" : "$transparent"}
          >
            <Text
              variant="caption"
              bold
              color={sel ? "$onAccent" : "$colorSubtle"}
              textAlign="center"
              numberOfLines={2}
            >
              {o.label}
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
export function Stepper(p: StepperProps) {
  const step = p.step ?? 1;
  const btn = (
    icon: "Minus" | "Plus",
    label: string,
    atLimit: boolean,
    next: number,
  ) => (
    <IconButton
      icon={icon}
      accessibilityLabel={label}
      size="sm"
      variant="secondary"
      disabled={p.disabled || atLimit}
      onPress={() => p.onValueChange(next)}
    />
  );
  return (
    <Row
      role="group"
      aria-label={p.accessibilityLabel}
      alignSelf="flex-start"
      gap="$xs"
      padding="$xxs"
      borderRadius="$pill"
      backgroundColor="$neutralSoft"
    >
      {btn(
        "Minus",
        p.decreaseLabel,
        p.value <= p.min,
        Math.max(p.min, p.value - step),
      )}
      <Text
        variant="label"
        bold
        minWidth="$controlSm"
        textAlign="center"
        aria-live="polite"
      >
        {p.valueText ?? p.value}
      </Text>
      {btn(
        "Plus",
        p.increaseLabel,
        p.value >= p.max,
        Math.min(p.max, p.value + step),
      )}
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
export const SliderField = (p: SliderFieldProps) => (
  <Stack gap="$sm" opacity={p.disabled ? opacity.disabled : undefined}>
    <Text variant="label" color="$colorSubtle">
      {p.label}
    </Text>
    <Slider
      value={[p.value]}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      disabled={Boolean(p.disabled)}
      onValueChange={([n]) => {
        if (n !== undefined) p.onValueChange(n);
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
        aria-label={p.label}
        backgroundColor="$accent"
        hoverStyle={{ backgroundColor: "$accentHover" }}
        pressStyle={{ backgroundColor: "$accentPress" }}
        focusVisibleStyle={focusRing}
      />
    </Slider>
  </Stack>
);

export interface FloatingActionButtonProps {
  icon: IconName;
  label: string;
  onPress: () => void;
  testID?: string | undefined;
  tourTarget?: string | undefined;
}
export function FloatingActionButton(p: FloatingActionButtonProps) {
  const { wide } = useMedia();
  const off = wide ? "$xxl" : "$xl";
  return (
    <Stack
      ref={useTourTarget(p.tourTarget)}
      position="absolute"
      right={off}
      bottom={off}
      zIndex="$sticky"
    >
      {wide ? (
        <Button
          icon={p.icon}
          borderRadius="$pill"
          boxShadow={shadow.raised}
          onPress={p.onPress}
          testID={p.testID}
        >
          {p.label}
        </Button>
      ) : (
        <IconButton
          icon={p.icon}
          accessibilityLabel={p.label}
          variant="primary"
          size="lg"
          boxShadow={shadow.raised}
          onPress={p.onPress}
          testID={p.testID}
          tooltip={p.label}
        />
      )}
    </Stack>
  );
}

export const floatingActionButtonClearance = sizes.controlLg + space.xxxl;
