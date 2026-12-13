import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
  type CSSProperties,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import {
  AccessibilityInfo,
  ActivityIndicator,
  Animated,
  FlatList,
  Keyboard,
  Linking,
  PanResponder,
  Platform,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View as NativeView,
  type FlatListProps,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import QRCodeSvg from "react-native-qrcode-svg";
import Reanimated, {
  Easing,
  Extrapolation,
  interpolate,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SvgXml } from "react-native-svg";
import {
  Anchor,
  Dialog as TamaguiDialog,
  Form as TamaguiForm,
  getVariableValue,
  Image,
  Input,
  isWeb,
  Label,
  Portal,
  ScrollView,
  Slider,
  styled,
  Theme,
  useFormContext,
  useMedia,
  useTheme,
  View,
  VisuallyHidden,
  type ColorTokens,
  type GetProps,
  type InputProps,
  type TamaguiElement,
} from "tamagui";
import type { TransitionName } from "./animations";
import {
  AbsFill,
  Cap,
  CapBold,
  CapBoldLine,
  CapLine,
  Caption,
  CaptionLine,
  Card,
  CardBox,
  Center,
  Circle,
  CoverImage,
  Icon,
  Lab,
  LabLine,
  PillRow,
  PillView,
  Row,
  ScrollList,
  SoftRow,
  Stack,
  SurfaceRow,
  Text,
  type IconName,
  type IconSize,
} from "./layout";
import { MeasuredCell } from "./list-cell";
import { MessageGestures } from "./message-gestures";
import { Reveal } from "./reveal";
import { SafeAreaEdges, SafeAreaTop } from "./safe-area-edges";
import { useScreenInsets } from "./screen-insets";
import {
  a11y,
  absFill,
  busyControlLabel,
  clamp,
  dimHover,
  dimPress,
  fieldStyle,
  fieldTrailing,
  focusRing,
  full,
  GroupedSectionContext,
  isText,
  keepInputFocus,
  layoutMessageContextMenu,
  makeTourTargetRegistry,
  messageContextMenuTargetAt,
  messageContextMenuWidth,
  MessageLiftContext,
  nearbyRowGap,
  pad,
  pressedMessageScale,
  sameMessageContextMenuTarget,
  softHover,
  springTo,
  sq,
  swipeReplySlop,
  swipeReplyThreshold,
  textVariant,
  toneColors,
  toneIcons,
  tooltipProps,
  tourCardPlacement,
  TourRegistryContext,
  TourScopeContext,
  useBackClose,
  useLatest,
  useTokenColor,
  useTourTarget,
  useWebNoDrag,
  type BaseOverlay,
  type BaseRange,
  type MessageContextMenuTarget,
  type MessageGesturesProps,
  type MessageLift,
  type MessageLiftFrame,
  type MessageLiftHold,
  type MessageLiftPoint,
  type Opt,
  type RevealProgress,
  type RevealSunk,
  type TourTarget,
  type WithDisabled,
  type WithLabel,
  type WithOptLabel,
  type WithTest,
} from "./styles";
import {
  border,
  duration,
  easing,
  enterScale,
  fontFamily,
  opacity,
  radius,
  shadow,
  size as sizes,
  space,
  typography,
  type TextVariant,
  type Tone,
} from "./tokens";

export type { TourTarget };

// --- Controls & Navigation ---

export type SpinnerProps = Opt<{ size: "sm" | "lg"; color: ColorTokens }> &
  WithOptLabel;
export const Spinner = (p: SpinnerProps) => (
  <ActivityIndicator
    size={(p.size ?? "sm") === "sm" ? "small" : "large"}
    color={useTokenColor(p.color ?? "$accent")}
    {...a11y("progressbar", p.accessibilityLabel)}
  />
);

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

export type PressableProps = Omit<GetProps<typeof PressableFrame>, "disabled"> &
  WithDisabled &
  Opt<{
    ref: Ref<ComponentRef<typeof PressableFrame>>;
    type: "button" | "submit" | "reset";
    tooltip: string;
  }>;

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
      {...(!off ? { onPress, onPressIn, onPressOut, onLongPress } : {})}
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

const btnGlyph = (
  loading: boolean,
  icon: IconName | undefined,
  color: ColorTokens,
  size: IconSize = "md",
) =>
  loading ? (
    <Spinner color={color} />
  ) : icon ? (
    <Icon name={icon} size={size} color={color} />
  ) : null;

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
      {...(variant === "primary" && {
        disabledStyle: { opacity: opacity.disabledFill, cursor: "default" },
      })}
      justifyContent="center"
      gap="$sm"
      minHeight={sm ? "$controlSm" : "$control"}
      {...pad(sm ? "$xs" : "$md", sm ? "$md" : "$lg")}
      borderRadius={sm ? "$pill" : "$control"}
      {...btnSurface(variant)}
      disabled={disabled || loading}
      aria-busy={loading}
      {...busyControlLabel(children)}
      {...rest}
    >
      {btnGlyph(loading, icon, color)}
      {isText(children) ? (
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
  return !disabled || loading || !onDisabledPress ? (
    btn
  ) : (
    <Stack position="relative" gap="$none">
      {btn}
      <AbsFill aria-hidden onPress={onDisabledPress} />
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
export const SubmitButton = (props: SubmitButtonProps) => {
  const { onSubmit } = useFormContext();
  return (
    <Button
      {...props}
      {...(isWeb ? { type: "submit" } : { onPress: onSubmit })}
    />
  );
};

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
  sm: ["$controlSm", "sm", (sizes.controlSm - sizes.control) / 2],
  md: ["$control", "md", 0],
  lg: ["$controlLg", "lg", 0],
} as const satisfies Record<string, readonly [`$${string}`, IconSize, number]>;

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
  const [dim, iconSize, inset] = iconBtnSizes[size];
  const color = variant === "ghost" ? "$color" : buttonVariants[variant].color;
  return (
    <Pressable
      aria-label={accessibilityLabel}
      position="relative"
      justifyContent="center"
      {...sq(dim)}
      flexShrink={0}
      borderRadius="$pill"
      {...btnSurface(variant)}
      disabled={disabled || loading}
      aria-busy={loading}
      {...rest}
    >
      {btnGlyph(loading, icon, color, iconSize)}
      {indicator && <IndicatorDot tone={indicator} />}
      {fullTouchTarget && inset < 0 && (
        <View position="absolute" inset={inset} aria-hidden />
      )}
    </Pressable>
  );
}

export const CloseBtn = ({
  label,
  size = "sm",
  variant = "ghost",
  ...rest
}: { label: string; onPress: () => void } & WithDisabled &
  Opt<{
    variant: ButtonVariant;
    size: "sm" | "md";
    onMouseDown: PressableProps["onMouseDown"];
  }>) => (
  <IconButton
    icon="X"
    accessibilityLabel={label}
    size={size}
    variant={variant}
    {...rest}
  />
);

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

export type SwitchProps = WithLabel &
  WithDisabled & { value: boolean; onValueChange: (value: boolean) => void };
export const Switch = (p: SwitchProps) => (
  <Pressable
    {...a11y("switch", p.accessibilityLabel)}
    aria-checked={p.value}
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

export type ChipProps = { label: string; onPress: () => void } & WithDisabled &
  WithOptLabel &
  Opt<{ selected: boolean; removable: boolean }>;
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
      {...dimHover}
    >
      <CapBoldLine color={color}>{p.label}</CapBoldLine>
      {p.removable && <Icon name="X" size="sm" color={color} />}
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
    {...pad("$md", "$sm")}
    borderRadius="$card"
    backgroundColor={selected ? "$accentSoft" : "$surface"}
    {...dimHover}
    {...rest}
  >
    {icon ? <Icon name={icon} size="lg" /> : leading}
    <CapBold textAlign="center" numberOfLines={2}>
      {label}
    </CapBold>
    {children}
  </Pressable>
);

export type SegmentedOption<T extends string> = {
  value: T;
  label: string;
} & WithDisabled;
export interface SegmentedControlProps<T extends string> {
  accessibilityLabel: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onValueChange: (value: T) => void;
}
export const SegmentedControl = <T extends string>(
  p: SegmentedControlProps<T>,
) => (
  <PillRow
    {...a11y("radiogroup", p.accessibilityLabel)}
    alignItems="stretch"
    gap="$xs"
    padding="$xs"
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
          {...pad("$xs", "$md")}
          borderRadius="$pill"
          backgroundColor={sel ? "$accent" : "$transparent"}
        >
          <CapBold
            color={sel ? "$onAccent" : "$colorSubtle"}
            textAlign="center"
            numberOfLines={2}
          >
            {o.label}
          </CapBold>
        </Pressable>
      );
    })}
  </PillRow>
);

export type StepperProps = BaseRange &
  WithLabel & { decreaseLabel: string; increaseLabel: string } & Opt<{
    valueText: string;
  }>;
export function Stepper(p: StepperProps) {
  const step = p.step ?? 1;
  const btn = (icon: "Minus" | "Plus", label: string, dir: -1 | 1) => (
    <IconButton
      icon={icon}
      accessibilityLabel={label}
      size="sm"
      variant="secondary"
      disabled={p.disabled || (dir < 0 ? p.value <= p.min : p.value >= p.max)}
      onPress={() => p.onValueChange(clamp(p.value + dir * step, p.min, p.max))}
    />
  );
  return (
    <PillRow
      {...a11y("group", p.accessibilityLabel)}
      alignSelf="flex-start"
      gap="$xs"
      padding="$xxs"
      backgroundColor="$neutralSoft"
    >
      {btn("Minus", p.decreaseLabel, -1)}
      <Lab bold minWidth="$controlSm" textAlign="center" aria-live="polite">
        {p.valueText ?? p.value}
      </Lab>
      {btn("Plus", p.increaseLabel, 1)}
    </PillRow>
  );
}

export type SliderFieldProps = BaseRange & { label: string };
export const SliderField = (p: SliderFieldProps) => (
  <Stack gap="$sm" opacity={p.disabled ? opacity.disabled : undefined}>
    <Lab color="$colorSubtle">{p.label}</Lab>
    <Slider
      value={[p.value]}
      min={p.min}
      max={p.max}
      step={p.step ?? 1}
      disabled={Boolean(p.disabled)}
      onValueChange={([n]) => n !== undefined && p.onValueChange(n)}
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

export type FloatingActionButtonProps = {
  icon: IconName;
  label: string;
  onPress: () => void;
} & WithTest &
  Opt<{ tourTarget: string }>;
export function FloatingActionButton(p: FloatingActionButtonProps) {
  const { wide } = useMedia();
  const off = wide ? "$xxl" : "$xl";
  const shared = {
    boxShadow: shadow.raised,
    onPress: p.onPress,
    testID: p.testID,
  };
  return (
    <Stack
      ref={useTourTarget(p.tourTarget)}
      position="absolute"
      right={off}
      bottom={off}
      zIndex="$sticky"
    >
      {wide ? (
        <Button icon={p.icon} borderRadius="$pill" {...shared}>
          {p.label}
        </Button>
      ) : (
        <IconButton
          icon={p.icon}
          accessibilityLabel={p.label}
          variant="primary"
          size="lg"
          tooltip={p.label}
          {...shared}
        />
      )}
    </Stack>
  );
}
export const floatingActionButtonClearance = sizes.controlLg + space.xxxl;

export type TopBarProps = {
  content?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
} & Opt<{
  title: string;
  large: boolean;
}>;
export function TopBar(p: TopBarProps) {
  const heading =
    p.content ??
    (p.title ? (
      <Text
        variant={p.large ? "heading" : "title"}
        color="$colorStrong"
        {...a11y("heading", p.title)}
        numberOfLines={1}
      >
        {p.title.slice(0, 1).toUpperCase() + p.title.slice(1).toLowerCase()}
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
          <Row minWidth="$control">{p.leading}</Row>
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

export type NavItem<T extends string = string> = {
  value: T;
  label: string;
  leading?: ReactNode;
} & WithDisabled &
  WithTest &
  Opt<{ icon: IconName; tourTarget: string }>;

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
  const bg = active ? "$accentSoft" : "$transparent";
  const tab = variant === "tab";
  return (
    <Pressable
      ref={useTourTarget(item.tourTarget)}
      aria-label={item.label}
      testID={item.testID}
      disabled={item.disabled}
      onPress={() => onValueChange(item.value)}
      justifyContent="center"
      {...(tab
        ? {
            role: "tab",
            "aria-selected": active,
            flex: 1,
            minHeight: "$control",
          }
        : {
            "aria-current": active ? "page" : undefined,
            tooltip: item.label,
            ...sq("$avatar"),
            borderRadius: "$control",
            backgroundColor: bg,
            hoverStyle: {
              backgroundColor: active ? "$accentSoft" : "$neutralSoft",
            },
            transition: "fast",
          })}
    >
      {tab ? (
        <PillRow
          justifyContent="center"
          width="$controlLg"
          height="$controlSm"
          backgroundColor={bg}
        >
          {glyph}
        </PillRow>
      ) : (
        glyph
      )}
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
      {...a11y("tablist", p.accessibilityLabel)}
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

export interface NavigationRailProps<T extends string> extends TabBarProps<T> {
  footerItems?: readonly NavItem<T>[] | undefined;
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
      {...a11y("navigation", p.accessibilityLabel)}
      flexShrink={0}
      alignItems="center"
      gap="$sm"
      paddingTop="$lg"
      paddingHorizontal="$sm"
      paddingBottom="$md"
      backgroundColor="$surface"
    >
      {!!p.header && <Stack marginBottom="$lg">{p.header}</Stack>}
      <Stack flex={1} gap="$sm">
        {p.items.map(render)}
      </Stack>
      {p.footerItems?.map(render)}
    </Stack>
  );
}

// --- Overlays & Guided Tour ---

const fade = { opacity: 0 } as const;
const anim = <T,>(s: T) => ({ enterStyle: s, exitStyle: s });
const modalSurface = {
  backgroundColor: "$surface",
  boxShadow: shadow.floating,
} as const;
const placements = {
  center: {
    portal: { padding: "$xxl" },
    content: {
      ...anim({ opacity: 0, scale: enterScale.subtle }),
      gap: "$md",
      padding: "$xl",
      width: "$sheetWidth",
      borderRadius: "$card",
      ...modalSurface,
    },
  },
  fullScreen: {
    portal: { padding: "$none" },
    content: {
      ...anim(fade),
      gap: "$md",
      padding: "$xl",
      ...full,
      borderRadius: "$none",
      backgroundColor: "$background",
    },
  },
  bottom: {
    portal: {
      paddingTop: "$huge",
      paddingHorizontal: "$none",
      paddingBottom: "$none",
      justifyContent: "flex-end",
    },
    content: {
      ...anim({ opacity: 0, y: space.huge }),
      gap: "$sm",
      paddingHorizontal: "$xl",
      paddingTop: "$md",
      paddingBottom: "$xxl",
      width: "100%",
      maxWidth: "$sheetWidth",
      borderTopLeftRadius: "$sheet",
      borderTopRightRadius: "$sheet",
      ...modalSurface,
    },
  },
} as const;

const focusOutsideDialogs = () => {
  if (!isWeb) return null;
  const el = document.activeElement;
  return el instanceof HTMLElement &&
    el !== document.body &&
    !el.closest("dialog, [role=dialog]")
    ? el
    : null;
};

type ModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  placement: keyof typeof placements;
  described: boolean;
  testID?: string | undefined;
  children: ReactNode;
};

function MountedModal(p: ModalProps) {
  const [opener, setOpener] = useState(() =>
    p.open ? focusOutsideDialogs() : null,
  );
  const [wasOpen, setWasOpen] = useState(p.open);
  if (isWeb && p.open !== wasOpen) {
    setWasOpen(p.open);
    if (p.open) setOpener(focusOutsideDialogs());
  }
  useBackClose(p.open, () => p.onOpenChange(false));
  const behavior: Pick<
    GetProps<typeof TamaguiDialog.Content>,
    "tabIndex" | "onOpenAutoFocus" | "onCloseAutoFocus"
  > = isWeb
    ? {
        tabIndex: -1,
        onOpenAutoFocus: (e) => {
          e.preventDefault();
          if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
        },
        onCloseAutoFocus: (e) => {
          e.preventDefault();
          if (!focusOutsideDialogs()) opener?.focus();
        },
      }
    : {};
  const s = placements[p.placement];
  return (
    <TamaguiDialog modal open={p.open} onOpenChange={p.onOpenChange}>
      <TamaguiDialog.Portal {...s.portal} zIndex="$overlay">
        <TamaguiDialog.Overlay
          key="overlay"
          backgroundColor="$scrim"
          transition="fast"
          enterStyle={fade}
          exitStyle={fade}
          onPress={() => p.onOpenChange(false)}
        />
        <TamaguiDialog.Content
          key="content"
          borderWidth={0}
          maxWidth="100%"
          {...behavior}
          {...s.content}
          {...(!p.described ? { "aria-describedby": undefined } : {})}
          testID={p.testID}
          transition="base"
          maxHeight="100%"
        >
          {p.children}
        </TamaguiDialog.Content>
      </TamaguiDialog.Portal>
    </TamaguiDialog>
  );
}

function Modal(p: ModalProps) {
  const [seen, setSeen] = useState(p.open);
  if (p.open && !seen) setSeen(true);
  return seen ? <MountedModal {...p} /> : null;
}

const ModalTitle = styled(TamaguiDialog.Title, { fontFamily: "$body" });

export type DialogProps = BaseOverlay &
  WithTest & { actions?: ReactNode; children?: ReactNode } & Opt<{
    description: string;
    closeLabel: string;
    fullScreen: boolean;
  }>;
export function Dialog(p: DialogProps) {
  const titleText = (
    <ModalTitle flex={1} {...textVariant("title")} color="$color">
      {p.title}
    </ModalTitle>
  );
  const body = (
    <>
      {p.hideTitle && <VisuallyHidden>{titleText}</VisuallyHidden>}
      {(!p.hideTitle || !!p.closeLabel) && (
        <Row justifyContent="flex-end">
          {!p.hideTitle && titleText}
          {!!p.closeLabel && (
            <CloseBtn
              label={p.closeLabel}
              onPress={() => p.onOpenChange(false)}
            />
          )}
        </Row>
      )}
      {p.description !== undefined && (
        <TamaguiDialog.Description
          fontFamily="$body"
          {...textVariant("label")}
          fontWeight="$regular"
          color="$colorSubtle"
        >
          {p.description}
        </TamaguiDialog.Description>
      )}
      {p.fullScreen ? (
        <Stack flex={1} minHeight={0}>
          {p.children}
        </Stack>
      ) : (
        <ScrollList flexShrink={1}>
          <Stack gap="$sm">{p.children}</Stack>
        </ScrollList>
      )}
      {!!p.actions && <Stack gap="$sm">{p.actions}</Stack>}
    </>
  );
  return (
    <Modal
      open={p.open}
      onOpenChange={p.onOpenChange}
      placement={p.fullScreen ? "fullScreen" : "center"}
      described={p.description !== undefined}
      testID={p.testID}
    >
      {p.fullScreen ? <SafeAreaEdges>{body}</SafeAreaEdges> : body}
    </Modal>
  );
}

export type SheetProps = BaseOverlay & { children?: ReactNode };
export function Sheet(p: SheetProps) {
  const { wide } = useMedia();
  const titleText = (
    <ModalTitle
      {...textVariant("label")}
      color="$colorMuted"
      paddingVertical="$xs"
    >
      {p.title}
    </ModalTitle>
  );
  return (
    <Modal
      open={p.open}
      onOpenChange={p.onOpenChange}
      placement={wide ? "center" : "bottom"}
      described={false}
    >
      {p.hideTitle ? <VisuallyHidden>{titleText}</VisuallyHidden> : titleText}
      <ScrollList flexShrink={1}>
        <Stack gap="$xs">{p.children}</Stack>
      </ScrollList>
    </Modal>
  );
}

export function TourTargets({ children }: { readonly children: ReactNode }) {
  const [registry] = useState(makeTourTargetRegistry);
  return <TourRegistryContext value={registry}>{children}</TourRegistryContext>;
}
export const TourTargetScope = ({
  active,
  children,
}: {
  readonly active: boolean;
  readonly children: ReactNode;
}) => <TourScopeContext value={active}>{children}</TourScopeContext>;

export type GuidedTourProps = {
  title: string;
  description: string;
  step: number;
  total: number;
  target: TourTarget | null;
  back: LabeledAction;
  next: LabeledAction;
  skip: LabeledAction;
} & Opt<{ adaptive: boolean }>;

const scrimBands = ({ top, left, width, height }: TourTarget) => [
  { top: 0, left: 0, right: 0, height: Math.max(0, top) },
  { top: top + height, left: 0, right: 0, bottom: 0 },
  { top, left: 0, width: Math.max(0, left), height },
  { top, left: left + width, right: 0, height },
];

export function GuidedTour(p: GuidedTourProps) {
  const adaptive = Boolean(p.adaptive);
  const { height } = useWindowDimensions();
  const [kbHeight, setKbHeight] = useState(0);
  useEffect(() => {
    const subs = [
      Keyboard.addListener("keyboardDidShow", (e) =>
        setKbHeight(e.endCoordinates.height),
      ),
      Keyboard.addListener("keyboardDidHide", () => setKbHeight(0)),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);
  useEffect(() => {
    if (Platform.OS === "ios")
      AccessibilityInfo.announceForAccessibility(
        `${p.title}. ${p.description}`,
      );
  }, [p.title, p.description]);
  const placement = tourCardPlacement(
    p.target,
    height,
    adaptive ? kbHeight : 0,
  );
  const explanation = (
    <>
      <Row justifyContent="space-between">
        <Text variant="title" flex={1}>
          {p.title}
        </Text>
        <Caption>
          {p.step} / {p.total}
        </Caption>
      </Row>
      <Text color="$colorSubtle">{p.description}</Text>
    </>
  );
  return (
    <Portal zIndex="$overlay">
      <AbsFill
        pointerEvents="box-none"
        aria-live={adaptive ? undefined : "polite"}
      >
        {p.target && (
          <>
            {scrimBands(p.target).map((band, i) => (
              <View
                key={i}
                position="absolute"
                {...band}
                backgroundColor="$scrim"
                pointerEvents="none"
                aria-hidden
              />
            ))}
            <View
              position="absolute"
              {...p.target}
              borderWidth={border.emphasis}
              borderColor="$accent"
              borderRadius="$card"
              pointerEvents="none"
              aria-hidden
            />
          </>
        )}
        <Stack
          position="absolute"
          left="$xl"
          right="$xl"
          {...placement.edge}
          alignItems="center"
          pointerEvents="box-none"
        >
          <Card
            {...a11y("dialog", p.title)}
            width="100%"
            maxWidth="$sheetWidth"
            maxHeight={adaptive ? placement.maxHeight : undefined}
            boxShadow={shadow.floating}
          >
            {adaptive ? (
              <ScrollView flexGrow={0} flexShrink={1}>
                <Stack accessible tabIndex={0} aria-live="polite">
                  {explanation}
                </Stack>
              </ScrollView>
            ) : (
              explanation
            )}
            <Row flexWrap="wrap" justifyContent="flex-end" gap="$sm">
              <Button variant="ghost" onPress={p.skip.onPress}>
                {p.skip.label}
              </Button>
              <Button
                variant="secondary"
                disabled={p.step <= 1}
                onPress={p.back.onPress}
              >
                {p.back.label}
              </Button>
              <Button onPress={p.next.onPress}>{p.next.label}</Button>
            </Row>
          </Card>
        </Stack>
      </AbsFill>
    </Portal>
  );
}

// --- Display & Feedback ---

const svgCache = new Map<string, string | Promise<string>>();
const fetchSvg = (uri: string): Promise<string> => {
  const hit = svgCache.get(uri);
  if (hit) return Promise.resolve(hit);
  const p = fetch(uri)
    .then((r) =>
      r.ok ? r.text() : Promise.reject(new Error(`${uri}: ${r.status}`)),
    )
    .then((text) => {
      const oldest = svgCache.size >= 200 ? svgCache.keys().next().value : null;
      if (oldest) svgCache.delete(oldest);
      svgCache.set(uri, text);
      return text;
    })
    .catch((e) => {
      if (svgCache.get(uri) === p) svgCache.delete(uri);
      throw e;
    });
  svgCache.set(uri, p);
  return p;
};
const isSvgUri = (uri: string) => {
  try {
    return /(\.|\/)svg$/iu.test(new URL(uri).pathname);
  } catch {
    return false;
  }
};

function SvgPhoto({ uri, onError }: { uri: string; onError: () => void }) {
  const cached = svgCache.get(uri);
  const [loaded, setLoaded] = useState<{ uri: string; xml: string } | null>(
    null,
  );
  const errRef = useLatest(onError);
  useEffect(() => {
    if (typeof svgCache.get(uri) === "string") return;
    let alive = true;
    fetchSvg(uri).then(
      (xml) => alive && setLoaded({ uri, xml }),
      () => alive && errRef.current(),
    );
    return () => void (alive = false);
  }, [errRef, uri]);
  return (
    <SvgXml
      xml={
        typeof cached === "string"
          ? cached
          : loaded?.uri === uri
            ? loaded.xml
            : null
      }
      {...full}
    />
  );
}

const avatarSizes = {
  xs: { box: "$iconLg", text: "caption", icon: "sm" },
  sm: { box: "$controlSm", text: "caption", icon: "sm" },
  md: { box: "$avatar", text: "label", icon: "lg" },
  lg: { box: "$hero", text: "display", icon: "xl" },
} as const satisfies Record<
  string,
  { box: `$${string}`; text: TextVariant; icon: IconSize }
>;
export type AvatarSize = keyof typeof avatarSizes;

const initials = (name: string) =>
  name
    .trim()
    .split(/\s+/u)
    .slice(0, 2)
    .map((s) => Array.from(s)[0] ?? "")
    .join("")
    .toUpperCase() || "?";
const initialsTones: readonly Tone[] = ["accent", "info", "warning", "danger"];
const initialsTone = (name: string): Tone => {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) | 0;
  return initialsTones[Math.abs(h) % initialsTones.length] ?? "accent";
};

export type AvatarProps = { name: string } & Opt<{
  uri: string;
  size: AvatarSize;
  indicator: Tone;
  fallback: string;
  icon: IconName;
  tone: Tone;
  onError: (uri: string) => void;
  raised: boolean;
}>;
export function Avatar(p: AvatarProps) {
  const size = p.size ?? "md";
  const dim = avatarSizes[size];
  const [failed, setFailed] = useState<string>();
  const { uri } = p;
  const showPhoto = uri !== undefined && uri !== failed;
  const glyph = p.fallback ?? (size === "xs" ? null : initials(p.name));
  const tint = toneColors[p.tone ?? initialsTone(p.name)];
  const onErr = () => {
    if (!uri) return;
    setFailed(uri);
    p.onError?.(uri);
  };
  return (
    <View position="relative" flexShrink={0} {...a11y("img", p.name)}>
      <Circle
        size={dim.box}
        overflow="hidden"
        backgroundColor={
          showPhoto
            ? p.raised
              ? "$surfaceRaised"
              : "$surface"
            : tint.background
        }
      >
        {showPhoto ? (
          !isWeb && isSvgUri(uri) ? (
            <SvgPhoto uri={uri} onError={onErr} />
          ) : (
            <CoverImage src={uri} aria-hidden onError={onErr} />
          )
        ) : p.icon ? (
          <Icon name={p.icon} size={dim.icon} color={tint.color} />
        ) : glyph !== null ? (
          <Text variant={dim.text} bold color={tint.color}>
            {glyph}
          </Text>
        ) : null}
      </Circle>
      {p.indicator && <IndicatorDot tone={p.indicator} />}
    </View>
  );
}

export type AvatarGroupProps = {
  people: readonly Pick<AvatarProps, "name" | "uri">[];
} & Opt<{
  max: number;
  size: AvatarSize;
}>;
const AvatarRing = styled(PillView, {
  padding: border.emphasis,
  backgroundColor: "$background",
});
export function AvatarGroup(p: AvatarGroupProps) {
  const max = p.max ?? 5;
  const size = p.size ?? "sm";
  const hidden = p.people.length - max;
  return (
    <Row gap="$none">
      {p.people.slice(0, max).map((person, i) => (
        <AvatarRing
          key={`${i}-${person.name}`}
          marginLeft={i === 0 ? space.none : -space.md}
        >
          <Avatar name={person.name} uri={person.uri} size={size} raised />
        </AvatarRing>
      ))}
      {hidden > 0 && (
        <AvatarRing marginLeft={-space.md}>
          <Circle size={avatarSizes[size].box} backgroundColor="$surfaceRaised">
            <CapBold color="$colorSubtle">+{hidden}</CapBold>
          </Circle>
        </AvatarRing>
      )}
    </Row>
  );
}

export type StatusDotProps = WithLabel & WithTest & { tone: Tone };
export const StatusDot = (p: StatusDotProps) => (
  <Circle
    {...a11y("img", p.accessibilityLabel)}
    testID={p.testID}
    size="$dot"
    flexShrink={0}
    backgroundColor={toneColors[p.tone].solid}
  />
);

export type PillProps = { label: string; leading?: ReactNode } & WithOptLabel &
  WithTest &
  Opt<{ hint: string; tone: Tone; size: "sm" | "md"; onPress: () => void }>;
function PillFrame(
  p: Omit<PillProps, "tone"> & {
    colors: { background: ColorTokens; color: ColorTokens };
  },
) {
  const Frame = p.onPress ? Pressable : Row;
  const sm = p.size === "sm";
  return (
    <Frame
      testID={p.testID}
      onPress={p.onPress}
      aria-label={p.accessibilityLabel}
      alignSelf="flex-start"
      $platform-web={{ display: "inline-flex" }}
      gap="$xs"
      minHeight={sm ? "$none" : "$controlSm"}
      {...pad(sm ? "$xxs" : "$none", sm ? "$sm" : "$md")}
      borderRadius="$pill"
      backgroundColor={p.colors.background}
    >
      {p.leading}
      <Text
        variant={sm ? "caption" : "label"}
        bold
        color={p.colors.color}
        numberOfLines={1}
        flexShrink={1}
      >
        {p.label}
      </Text>
      {!!p.hint && (
        <CapLine color={p.colors.color} flexShrink={1}>
          {p.hint}
        </CapLine>
      )}
    </Frame>
  );
}
export const Pill = ({ tone = "accent", ...rest }: PillProps) => (
  <PillFrame {...rest} colors={toneColors[tone]} />
);

export type PaymentRail = "cashu" | "onchain";
const rs = (
  icon: IconName,
  sbg: ColorTokens,
  sfg: ColorTokens,
  bg: ColorTokens,
  fg: ColorTokens,
) => ({
  icon,
  solid: { background: sbg, color: sfg },
  soft: { background: bg, color: fg },
});
const railStyles = {
  cashu: rs("Bean", "$cashu", "$onCashu", "$cashuSoft", "$cashuText"),
  onchain: rs(
    "Bitcoin",
    "$onchain",
    "$onOnchain",
    "$onchainSoft",
    "$onchainText",
  ),
} as const;
export type RailPillProps = Pick<
  PillProps,
  "label" | "hint" | "size" | "onPress" | "testID" | "accessibilityLabel"
> & { rail: PaymentRail } & Opt<{ emphasis: "solid" | "soft" }>;
export function RailPill({ rail, emphasis = "soft", ...rest }: RailPillProps) {
  const s = railStyles[rail];
  const colors = s[emphasis];
  return (
    <PillFrame
      {...rest}
      colors={colors}
      leading={<Icon name={s.icon} size="sm" color={colors.color} />}
    />
  );
}

export type AmountProps = { value: string } & Opt<{
  unit: string;
  caption: string;
  size: "md" | "lg" | "xl";
}>;
const amountSpec = {
  md: { main: "display", unit: "label" },
  lg: { main: "amount", unit: "title" },
  xl: { main: "headline", unit: "display" },
} as const satisfies Record<
  NonNullable<AmountProps["size"]>,
  { main: TextVariant; unit: TextVariant }
>;
const scaledText = (v: TextVariant, s: number) => ({
  fontSize: typography.size[v] * s,
  lineHeight: typography.lineHeight[v] * s,
});

export function Amount(p: AmountProps) {
  const { main, unit: uVar } = amountSpec[p.size ?? "lg"];
  const ref = useRef<TamaguiElement>(null);
  const { width } = useWindowDimensions();
  const key = `${main}:${p.value} ${p.unit ?? ""}@${width}`;
  const [fit, setFit] = useState({ key, scale: 1 });
  const scale = fit.key === key ? fit.scale : 1;
  const shrink = useCallback(() => {
    const node = ref.current;
    if (
      isWeb &&
      node instanceof HTMLElement &&
      node.clientWidth > 0 &&
      node.scrollWidth > node.clientWidth
    )
      setFit({ key, scale: (scale * node.clientWidth) / node.scrollWidth });
  }, [key, scale]);
  useLayoutEffect(shrink, [shrink]);
  return (
    <Stack gap="$xs" alignItems="center" maxWidth="100%">
      <Text
        ref={ref}
        onLayout={shrink}
        variant={main}
        {...scaledText(main, scale)}
        numberOfLines={1}
        adjustsFontSizeToFit
        color="$colorStrong"
        textAlign="center"
        fontVariant={["tabular-nums"]}
      >
        {p.value}
        {!!p.unit && (
          <Text
            variant={uVar}
            {...scaledText(uVar, scale)}
            fontWeight="$semibold"
            color="$colorMuted"
          >
            {` ${p.unit}`}
          </Text>
        )}
      </Text>
      {!!p.caption && <Caption textAlign="center">{p.caption}</Caption>}
    </Stack>
  );
}

export type NearbyBadgeTone = "accent" | "info" | "neutral";
export interface NearbyBadge {
  label: string;
  tone: NearbyBadgeTone;
}
export type NearbyAvatarProps = {
  name: string;
  onPress: () => void;
} & WithOptLabel &
  Opt<{ imageUrl: string; label: string; isSelf: boolean; badge: NearbyBadge }>;
export function NearbyAvatar(p: NearbyAvatarProps) {
  const { badge } = p;
  const bc = badge && toneColors[badge.tone];
  return (
    <Pressable
      onPress={p.onPress}
      aria-label={
        p.accessibilityLabel ?? (badge ? `${p.name}, ${badge.label}` : p.name)
      }
      flexDirection="column"
      width="$row"
      flexShrink={0}
      {...dimPress}
    >
      <PillView
        padding="$xxs"
        borderWidth={border.emphasis}
        borderColor={p.isSelf ? "$neutral" : "$accent"}
      >
        <Avatar name={p.name} uri={p.imageUrl} />
      </PillView>
      <View
        height={typography.lineHeight.caption + 2 * border.emphasis}
        marginTop={-space.sm}
        marginHorizontal={-nearbyRowGap / 2}
        alignSelf="stretch"
        alignItems="center"
      >
        {badge && bc && (
          <PillView
            padding={border.emphasis}
            backgroundColor="$background"
            maxWidth="100%"
          >
            <PillView paddingHorizontal="$xxs" backgroundColor={bc.background}>
              <CapBoldLine color={bc.color}>{badge.label}</CapBoldLine>
            </PillView>
          </PillView>
        )}
      </View>
      {!!p.label && (
        <Cap
          color="$colorSubtle"
          numberOfLines={1}
          textAlign="center"
          alignSelf="stretch"
          marginTop="$xxs"
        >
          {p.label}
        </Cap>
      )}
    </Pressable>
  );
}

export type NearbyRowProps = { children?: ReactNode } & WithOptLabel;
export const NearbyRow = ({ children, accessibilityLabel }: NearbyRowProps) => (
  <ScrollView
    horizontal
    showsHorizontalScrollIndicator={false}
    {...a11y("group", accessibilityLabel)}
    flexGrow={0}
    marginHorizontal={-space.xl}
    contentContainerStyle={{
      gap: nearbyRowGap,
      paddingHorizontal: space.xl,
      paddingVertical: space.xs,
    }}
  >
    {children}
  </ScrollView>
);

export type NearbyBannerProps = { label: string } & Opt<{
  onPress: () => void;
}>;
export function NearbyBanner({ label, onPress }: NearbyBannerProps) {
  const Frame = onPress ? Pressable : Row;
  return (
    <Frame
      {...(onPress ? { onPress, ...dimPress } : { role: "status" })}
      gap="$sm"
      {...pad("$sm", "$xl")}
      backgroundColor="$surfaceRaised"
    >
      <Icon name="Radio" size="sm" color="$accent" />
      <LabLine flex={1}>{label}</LabLine>
      {onPress && <Icon name="ChevronRight" size="sm" color="$colorMuted" />}
    </Frame>
  );
}

export type NoticeProps = { title: string; description?: ReactNode } & Opt<{
  tone: Tone;
  icon: IconName;
  solid: boolean;
  action: LabeledAction;
  dismiss: LabeledAction;
}>;
export function Notice(p: NoticeProps) {
  const tone = p.tone ?? "info";
  const solid = Boolean(p.solid);
  const colors = toneColors[tone];
  const color = solid ? "$onAccent" : colors.color;
  const actionBtn = p.action && (
    <Button
      size="sm"
      variant={solid ? "secondary" : "ghost"}
      alignSelf={solid ? "center" : "flex-start"}
      onPress={p.action.onPress}
    >
      {p.action.label}
    </Button>
  );
  return (
    <Row
      alignItems={solid ? "center" : "flex-start"}
      gap="$sm"
      {...pad(solid ? "$sm" : "$md", "$md")}
      borderRadius={solid ? undefined : "$control"}
      backgroundColor={solid ? "$accent" : colors.background}
      role={tone === "danger" ? "alert" : "status"}
    >
      <Icon name={p.icon ?? toneIcons[tone]} color={color} />
      <Stack flex={1} gap="$xxs">
        <Lab color={color}>{p.title}</Lab>
        {typeof p.description === "string" ? (
          <Cap color={solid ? "$onAccent" : "$colorSubtle"}>
            {p.description}
          </Cap>
        ) : (
          p.description
        )}
        {!solid && actionBtn}
      </Stack>
      {solid && actionBtn}
      {p.dismiss && (
        <CloseBtn
          label={p.dismiss.label}
          variant={solid ? "secondary" : "ghost"}
          onPress={p.dismiss.onPress}
        />
      )}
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
  const Frame = p.onPress ? Pressable : SurfaceRow;
  return (
    <Frame
      onPress={p.onPress}
      gap="$md"
      {...pad("$sm", "$md")}
      minHeight="$control"
      maxWidth="$sheetWidth"
      borderRadius="$control"
      backgroundColor="$surface"
      boxShadow={shadow.floating}
    >
      <Lab fontWeight="$regular" flex={1}>
        {p.title}
      </Lab>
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
    <Lab color="$colorMuted">{label}</Lab>
  </Row>
);

export type StatusLineProps = { label: string } & Opt<{
  busy: boolean;
  rounded: boolean;
}>;
export const StatusLine = (p: StatusLineProps) => (
  <Row
    gap="$sm"
    {...pad("$sm", "$xl")}
    borderRadius={p.rounded ? "$sm" : undefined}
    backgroundColor="$neutralSoft"
    role="status"
    aria-live="polite"
  >
    {p.busy && <Spinner color="$colorMuted" />}
    <Caption flex={1}>{p.label}</Caption>
  </Row>
);

export type ProgressProps = WithLabel & { value: number } & Opt<{
    max: number;
    tone: Tone;
    segments: number;
    transition: TransitionName;
  }>;
export function Progress(p: ProgressProps) {
  const max = p.max ?? 1;
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    let f = requestAnimationFrame(
      () => void (f = requestAnimationFrame(() => setPainted(true))),
    );
    return () => cancelAnimationFrame(f);
  }, []);
  const r = p.value / max;
  const frac = Number.isFinite(r) ? clamp(r, 0, 1) : 0;
  const fill = toneColors[p.tone ?? "accent"].solid;
  const aria = {
    ...a11y("progressbar", p.accessibilityLabel),
    "aria-valuemin": 0,
    "aria-valuemax": max,
    "aria-valuenow": frac * max,
  } as const;
  if (p.segments) {
    const filled = Math.round(frac * p.segments);
    return (
      <Row {...aria} gap="$xs">
        {Array.from({ length: p.segments }, (_, i) => (
          <PillView
            key={i}
            flex={1}
            height="$track"
            backgroundColor={i < filled ? fill : "$neutralSoft"}
          />
        ))}
      </Row>
    );
  }
  return (
    <PillView
      {...aria}
      height="$track"
      overflow="hidden"
      backgroundColor="$neutralSoft"
    >
      <PillView
        height="100%"
        width={`${(p.transition !== undefined && !painted ? 0 : frac) * 100}%`}
        backgroundColor={fill}
        transition={p.transition ?? null}
      />
    </PillView>
  );
}

export type EmptyStateProps = { title: string; action?: ReactNode } & Opt<{
  description: string;
  icon: IconName;
}>;
export const EmptyState = (p: EmptyStateProps) => (
  <Stack alignItems="center" gap="$md" {...pad("$xxxl", "$xl")}>
    {p.icon && (
      <Circle padding="$lg" backgroundColor="$accentSoft">
        <Icon name={p.icon} size="lg" color="$accentText" />
      </Circle>
    )}
    <Text variant="title" textAlign="center">
      {p.title}
    </Text>
    {!!p.description && (
      <Text color="$colorMuted" textAlign="center">
        {p.description}
      </Text>
    )}
    {p.action}
  </Stack>
);

// --- Lists & Diagnostics ---

export type ListRowProps = {
  title: ReactNode;
  description?: ReactNode;
  leading?: ReactNode;
  trailing?: ReactNode;
  action?: ReactNode;
} & WithDisabled &
  WithOptLabel &
  WithTest &
  Opt<{
    meta: string;
    icon: IconName;
    iconTone: Tone;
    value: string | number;
    onPress: () => void;
    chevron: boolean;
    selected: boolean;
    active: boolean;
    expanded: boolean;
    destructive: boolean;
    tourTarget: string;
  }>;

export function ListRow(p: ListRowProps) {
  const grouped = useContext(GroupedSectionContext);
  const target = useTourTarget(p.tourTarget);
  const embedded = p.action !== undefined;
  const active = Boolean(p.active);
  const chevron = p.chevron ?? p.onPress !== undefined;
  const Frame = p.onPress ? Pressable : Row;
  const radiusTok = grouped ? "$none" : "$control";
  const bg = active ? "$accentSoft" : "$transparent";
  const hi = p.onPress && !active && !embedded ? "$neutralSoft" : bg;
  const titleColor = p.destructive
    ? "$dangerText"
    : active
      ? "$accentText"
      : "$color";
  const tone = p.iconTone && toneColors[p.iconTone];
  const frame = (
    <Frame
      ref={embedded ? undefined : target}
      testID={embedded ? undefined : p.testID}
      onPress={p.onPress}
      disabled={Boolean(p.disabled)}
      aria-label={p.accessibilityLabel}
      aria-pressed={p.onPress ? p.selected : undefined}
      aria-current={active ? "true" : undefined}
      aria-expanded={p.expanded}
      gap="$md"
      minHeight="$controlLg"
      marginHorizontal={embedded ? "$none" : -space.md}
      paddingLeft="$md"
      paddingRight={embedded ? "$none" : "$md"}
      paddingVertical="$sm"
      borderRadius={radiusTok}
      backgroundColor={bg}
      hoverStyle={{ backgroundColor: hi }}
      pressStyle={{ backgroundColor: hi }}
    >
      {p.icon && tone ? (
        <View
          padding="$sm"
          borderRadius="$control"
          backgroundColor={tone.background}
        >
          <Icon name={p.icon} color={tone.color} />
        </View>
      ) : p.icon ? (
        <Icon name={p.icon} size="sm" color="$colorMuted" />
      ) : (
        p.leading
      )}
      <Stack flex={1} gap="$xxs">
        <Row gap="$sm" alignItems="baseline">
          {typeof p.title === "string" ? (
            <Text flex={1} color={titleColor} numberOfLines={1}>
              {p.title}
            </Text>
          ) : (
            <Stack flex={1}>{p.title}</Stack>
          )}
          {!!p.meta && <Caption flexShrink={0}>{p.meta}</Caption>}
        </Row>
        {typeof p.description === "string" ? (
          <Caption numberOfLines={2}>{p.description}</Caption>
        ) : (
          p.description
        )}
      </Stack>
      {(p.value !== undefined || !!p.trailing) && (
        <Row flexShrink={0} maxWidth="50%" justifyContent="flex-end">
          {p.value !== undefined && (
            <LabLine
              fontWeight="$regular"
              color="$colorMuted"
              flexShrink={1}
              aria-label={
                !p.onPress && typeof p.title === "string" ? p.title : undefined
              }
            >
              {p.value}
            </LabLine>
          )}
          {p.trailing}
        </Row>
      )}
      {p.selected ? (
        <Icon name="Check" color="$accent" />
      ) : chevron ? (
        <Icon name="ChevronRight" size="sm" color="$colorMuted" />
      ) : null}
    </Frame>
  );
  return !embedded ? (
    frame
  ) : (
    <Row
      ref={target}
      testID={p.testID}
      gap="$md"
      marginHorizontal={-space.md}
      paddingRight="$md"
      borderRadius={radiusTok}
      hoverStyle={p.onPress ? { backgroundColor: "$neutralSoft" } : null}
    >
      <Stack flex={1} minWidth={0}>
        {frame}
      </Stack>
      {p.action}
    </Row>
  );
}

export type ContactRowProps = {
  name: string;
  preview?: ReactNode;
  onPress: () => void;
} & WithOptLabel &
  Opt<{
    avatarName: string;
    avatarUri: string;
    avatarIcon: IconName;
    status: string;
    time: string;
    unread: boolean;
    badge: string;
    selected: boolean;
  }>;
export const ContactRow = (p: ContactRowProps) => (
  <ListRow
    leading={
      <Avatar
        name={p.avatarName ?? p.name}
        uri={p.avatarUri}
        icon={p.avatarIcon}
        indicator={p.unread ? "accent" : undefined}
      />
    }
    title={
      <Row gap="$sm">
        <Text
          fontWeight="$semibold"
          color={p.selected ? "$accentText" : "$colorStrong"}
          numberOfLines={1}
          flexShrink={1}
        >
          {p.name}
        </Text>
        {!!p.badge && <Pill label={p.badge} tone="warning" size="sm" />}
        {!!p.status && (
          <Caption
            numberOfLines={1}
            flexBasis={0}
            flexGrow={1}
            minWidth={0}
            dir="auto"
          >
            {p.status}
          </Caption>
        )}
      </Row>
    }
    description={p.preview}
    meta={p.time}
    chevron={false}
    active={p.selected}
    onPress={p.onPress}
    accessibilityLabel={p.accessibilityLabel ?? p.name}
  />
);

export interface VirtualListHandle {
  scrollToStart: (options?: { animated?: boolean }) => void;
  scrollToKey: (key: string, options?: { animated?: boolean }) => void;
}
export type VirtualListProps<T> = {
  data: ReadonlyArray<T>;
  keyOf: (item: T) => string;
  renderItem: (item: T) => ReactElement | null;
} & WithTest &
  Opt<{
    header: ReactElement;
    empty: ReactElement;
    footer: ReactElement;
    bottomInset: number;
    inverted: boolean;
    onEndReached: () => void;
    onAwayFromStartChange: (away: boolean) => void;
    onViewableKeysChange: (keys: ReadonlyArray<string>) => void;
    renderScrollComponent: FlatListProps<T>["renderScrollComponent"];
    gap: "none" | "xxs" | "xs";
    gutter: "lg" | "xl";
    ref: Ref<VirtualListHandle>;
  }>;

const ON_SCREEN = [
  { itemVisiblePercentThreshold: 50 },
  { viewAreaCoveragePercentThreshold: 50 },
];
const LIST_STYLE = { flex: 1 } as const;

export function VirtualList<T>({ ref, ...p }: VirtualListProps<T>) {
  const { data, keyOf, renderItem, inverted = false } = p;
  const listRef = useRef<FlatList<T>>(null);
  const st = useRef({
    away: false,
    startOffset: 0,
    fromStart: 0,
    following: true,
    seekingStart: false,
    rows: 0,
    list: 0,
  });
  const [following, setFollowing] = useState(true);
  const [overflowing, setOverflowing] = useState(false);
  const cbs = useLatest({
    viewable: p.onViewableKeysChange,
    away: p.onAwayFromStartChange,
  });
  const scrollTo = (offset: number, animated: boolean) =>
    listRef.current?.scrollToOffset({ offset, animated });
  const scrollIndex = (index: number, animated = true) =>
    listRef.current?.scrollToIndex({ index, viewPosition: 0.5, animated });
  const measure = useCallback((part: "rows" | "list", len: number) => {
    st.current[part] = len;
    setOverflowing(st.current.rows > st.current.list);
  }, []);
  const viewabilityPairs = useMemo<
    NonNullable<FlatListProps<T>["viewabilityConfigCallbackPairs"]>
  >(() => {
    const byRule = ON_SCREEN.map((): ReadonlyArray<string> => []);
    return ON_SCREEN.map((viewabilityConfig, rule) => ({
      viewabilityConfig,
      onViewableItemsChanged: ({ viewableItems }) => {
        byRule[rule] = viewableItems.flatMap(({ key }) => (key ? [key] : []));
        cbs.current.viewable?.([...new Set(byRule.flat())]);
      },
    }));
  }, [cbs]);

  const tracksStart = inverted || p.onAwayFromStartChange !== undefined;
  useImperativeHandle(
    ref,
    () => ({
      scrollToStart: (opts) => {
        if (tracksStart && st.current.fromStart < 1) return;
        const animated = opts?.animated ?? true;
        st.current.seekingStart = tracksStart && !animated;
        scrollTo(st.current.startOffset, animated);
      },
      scrollToKey: (key, opts) => {
        const index = data.findIndex((item) => keyOf(item) === key);
        if (index < 0) return;
        st.current.seekingStart = false;
        scrollIndex(index, opts?.animated);
      },
    }),
    [data, keyOf, tracksStart],
  );

  const onScroll = useMemo(
    () =>
      tracksStart
        ? (e: NativeSyntheticEvent<NativeScrollEvent>) => {
            const s = st.current;
            const start = -(e.nativeEvent.contentInset?.top ?? 0);
            const from = e.nativeEvent.contentOffset.y - start;
            s.startOffset = start;
            s.fromStart = from;
            if (s.seekingStart)
              if (from < 1) s.seekingStart = false;
              else scrollTo(start, false);
            const follows = from <= 80;
            if (follows !== s.following) setFollowing((s.following = follows));
            const away = from > 160;
            if (away !== s.away) cbs.current.away?.((s.away = away));
          }
        : undefined,
    [cbs, tracksStart],
  );
  const contentContainerStyle = useMemo(
    () => ({
      paddingHorizontal: space[p.gutter ?? "xl"],
      paddingTop: space.lg,
      paddingBottom: space.lg + (p.bottomInset ?? 0),
      gap: space[p.gap ?? "xs"],
    }),
    [p.bottomInset, p.gap, p.gutter],
  );
  const maintainVisibleContentPosition = useMemo(
    () =>
      inverted && overflowing && !following
        ? { minIndexForVisible: 0 }
        : undefined,
    [following, inverted, overflowing],
  );

  return (
    <FlatList
      ref={listRef}
      testID={p.testID}
      data={data}
      keyExtractor={keyOf}
      renderItem={useCallback(
        ({ item }: { item: T }) => renderItem(item),
        [renderItem],
      )}
      ListHeaderComponent={p.header}
      ListEmptyComponent={useMemo(
        () => (p.empty ? <NativeView>{p.empty}</NativeView> : undefined),
        [p.empty],
      )}
      ListFooterComponent={p.footer}
      inverted={inverted}
      renderScrollComponent={p.renderScrollComponent}
      onEndReached={p.onEndReached}
      onEndReachedThreshold={1}
      onScroll={onScroll}
      onScrollBeginDrag={
        tracksStart ? () => void (st.current.seekingStart = false) : undefined
      }
      viewabilityConfigCallbackPairs={
        p.onViewableKeysChange ? viewabilityPairs : undefined
      }
      CellRendererComponent={p.onViewableKeysChange ? MeasuredCell : undefined}
      scrollEventThrottle={tracksStart ? 16 : undefined}
      onScrollToIndexFailed={({ averageItemLength, index }) => {
        scrollTo(averageItemLength * index, false);
        setTimeout(() => scrollIndex(index), 100);
      }}
      onLayout={
        inverted
          ? (e) => measure("list", e.nativeEvent.layout.height)
          : undefined
      }
      onContentSizeChange={
        inverted
          ? (_, h) => {
              measure("rows", h);
              if (st.current.following && st.current.fromStart >= 1)
                scrollTo(st.current.startOffset, true);
            }
          : undefined
      }
      maintainVisibleContentPosition={maintainVisibleContentPosition}
      style={LIST_STYLE}
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      removeClippedSubviews={Platform.OS === "android"}
      initialNumToRender={12}
      maxToRenderPerBatch={8}
      windowSize={7}
    />
  );
}

export interface SwipeAction {
  icon: IconName;
  label: string;
  tone: Tone;
  onTrigger: () => void;
}
export type SwipeRowProps = { children?: ReactNode } & WithTest &
  Opt<{ swipeLeft: SwipeAction; swipeRight: SwipeAction }>;

const REVEAL_W = 88;
const TILE_GAP = space.sm;
type Side = "left" | "right";
let activeClose: (() => void) | null = null;

export function SwipeRow(p: SwipeRowProps) {
  const [offset] = useState(() => new Animated.Value(0));
  const [revealed, setRevealed] = useState<Side | null>(null);
  const [open, setOpen] = useState<Side | null>(null);
  const [armed, setArmed] = useState(false);
  const actionsRef = useLatest({ left: p.swipeLeft, right: p.swipeRight });
  const st = useRef<{ width: number; swiped: boolean; openSide: Side | null }>({
    width: 360,
    swiped: false,
    openSide: null,
  });
  const frame = useRef<TamaguiElement>(null);
  const actionArea = useRef<TamaguiElement>(null);

  const api = useMemo(() => {
    const rest = (s: Side | null) =>
      s === "left" ? -REVEAL_W : s === "right" ? REVEAL_W : 0;
    const drag = (dx: number) => {
      const lim = 0.6 * st.current.width;
      const tot = rest(st.current.openSide) + dx;
      const side: Side | null = tot < 0 ? "left" : tot > 0 ? "right" : null;
      if (!side || !actionsRef.current[side])
        return { side: null, x: 0, trig: false };
      const x = clamp(tot, -lim, lim);
      return {
        side,
        x,
        trig: Math.abs(x) >= Math.max(0.4 * st.current.width, 1.5 * REVEAL_W),
      };
    };
    const settle = (side: Side | null) => {
      if (side) activeClose = close;
      else if (activeClose === close) activeClose = null;
      setOpen((st.current.openSide = side));
      setArmed(false);
      if (side) setRevealed(side);
      springTo(
        offset,
        rest(side),
        (done) => done && !st.current.openSide && setRevealed(null),
      );
    };
    const close = () => settle(null);
    return {
      close,
      move: (dx: number) => {
        if (activeClose && activeClose !== close) activeClose();
        activeClose = close;
        const r = drag(dx);
        offset.setValue(r.x);
        setRevealed(r.side);
        setArmed(r.trig);
      },
      release: (dx: number) => {
        const r = drag(dx);
        if (r.side && r.trig) {
          settle(null);
          actionsRef.current[r.side]?.onTrigger();
        } else settle(r.side && Math.abs(r.x) >= REVEAL_W / 2 ? r.side : null);
      },
      runOpen: () => {
        const side = st.current.openSide;
        settle(null);
        if (side) actionsRef.current[side]?.onTrigger();
      },
    };
  }, [actionsRef, offset]);

  useEffect(
    () => () => void (activeClose === api.close && (activeClose = null)),
    [api],
  );
  useWebNoDrag(frame, true, {
    onClickCapture: (e) => {
      const onAct =
        actionArea.current instanceof Node &&
        e.target instanceof Node &&
        actionArea.current.contains(e.target);
      if (st.current.swiped) st.current.swiped = false;
      else if (st.current.openSide && !onAct) api.close();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
  });
  useEffect(() => {
    const node = frame.current;
    if (!isWeb || !open || !(node instanceof Node)) return;
    const out = (e: Event) =>
      e.target instanceof Node && !node.contains(e.target) && api.close();
    document.addEventListener("pointerdown", out, true);
    return () => document.removeEventListener("pointerdown", out, true);
  }, [open, api]);

  const responder = useMemo(() => {
    const horiz = (_e: unknown, g: { dx: number; dy: number }) =>
      Math.abs(g.dx) > 10 && Math.abs(g.dx) > 2 * Math.abs(g.dy);
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: horiz,
      onMoveShouldSetPanResponderCapture: horiz,
      onPanResponderGrant: () => void (st.current.swiped = true),
      onPanResponderMove: (_e, g) => api.move(g.dx),
      onPanResponderRelease: (_e, g) => {
        api.release(g.dx);
        setTimeout(() => void (st.current.swiped = false), 0);
      },
      onPanResponderTerminate: () => {
        st.current.swiped = false;
        api.release(0);
      },
    });
  }, [api]);

  const tileW = useMemo(
    () => ({
      right: offset.interpolate({
        inputRange: [TILE_GAP, TILE_GAP + 1],
        outputRange: [0, 1],
        extrapolateLeft: "clamp",
        extrapolateRight: "extend",
      }),
      left: offset.interpolate({
        inputRange: [-TILE_GAP - 1, -TILE_GAP],
        outputRange: [1, 0],
        extrapolateLeft: "extend",
        extrapolateRight: "clamp",
      }),
    }),
    [offset],
  );

  const action = revealed
    ? p[revealed === "left" ? "swipeLeft" : "swipeRight"]
    : null;
  const tc = action && toneColors[action.tone];
  const fg = armed ? "$background" : tc?.color;
  return (
    <View
      ref={frame}
      testID={p.testID}
      position="relative"
      overflow="hidden"
      marginHorizontal={-space.md}
      onLayout={(e) =>
        void (st.current.width = e.nativeEvent.layout.width || 360)
      }
    >
      {revealed && action && tc && fg && (
        <Animated.View
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            [revealed === "left" ? "right" : "left"]: 0,
            width: tileW[revealed],
          }}
        >
          <Center
            ref={actionArea}
            flex={1}
            overflow="hidden"
            borderRadius="$control"
            backgroundColor={armed ? tc.color : tc.background}
            cursor={open ? "pointer" : undefined}
            onPress={open ? api.runOpen : undefined}
            aria-hidden
          >
            <Icon name={action.icon} size="sm" color={fg} />
            <CapLine color={fg}>{action.label}</CapLine>
          </Center>
        </Animated.View>
      )}
      <Animated.View
        {...responder.panHandlers}
        style={{ transform: [{ translateX: offset }] }}
      >
        <View paddingHorizontal="$md">{p.children}</View>
      </Animated.View>
    </View>
  );
}

export type DataColumn = { key: string; label: string } & Opt<{ span: number }>;
export interface DataRow {
  key: string;
  cells: readonly ReactNode[];
}
export type DataTableProps = WithLabel & {
  columns: readonly DataColumn[];
  rows: readonly DataRow[];
} & Opt<{ fill: boolean }>;
export function DataTable(p: DataTableProps) {
  const colW = (c: DataColumn) =>
    p.fill
      ? { flex: c.span ?? 1, flexBasis: 0 }
      : { width: (c.span ?? 1) * sizes.column };
  const table = (
    <Stack {...a11y("table", p.accessibilityLabel)} gap="$none">
      <Row role="row" gap="$none" backgroundColor="$neutralSoft">
        {p.columns.map((c) => (
          <Lab key={c.key} role="columnheader" {...colW(c)} padding="$sm">
            {c.label}
          </Lab>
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
              {isText(row.cells[i]) ? (
                <Cap userSelect="text">{row.cells[i]}</Cap>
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

export type DisclosureProps = { title: string; children?: ReactNode } & Opt<{
  defaultOpen: boolean;
}>;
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
        <LabLine flexShrink={1}>{p.title}</LabLine>
      </Pressable>
      {open && p.children}
    </Stack>
  );
}

export const CodeBlock = (p: { children: string } & WithTest) => (
  <Cap
    testID={p.testID}
    mono
    userSelect="text"
    $platform-web={{ wordBreak: "break-all" }}
    padding="$md"
    borderRadius="$control"
    backgroundColor="$neutralSoft"
    color="$colorStrong"
  >
    {p.children}
  </Cap>
);

export type DataValueProps = { value: string } & Opt<{ previewLength: number }>;
export function DataValue(p: DataValueProps) {
  const len = p.previewLength ?? 40;
  return !isWeb && p.value.length > len ? (
    <Disclosure title={p.value.slice(0, len)}>
      <CodeBlock>{p.value}</CodeBlock>
    </Disclosure>
  ) : (
    <Cap
      userSelect="text"
      numberOfLines={1}
      flexShrink={1}
      {...(isWeb ? { title: p.value } : {})}
    >
      {isWeb ? p.value.slice(0, len) : p.value}
    </Cap>
  );
}

export type TimelineRowProps = {
  time: string;
  channel: string;
  tag: string;
  summary: string;
  onPress: () => void;
} & WithTest &
  Opt<{
    clientLabel: string;
    tone: Tone;
    selected: boolean;
    related: boolean;
    id: string;
  }>;
const compactFull = {
  flexGrow: 0,
  flexShrink: 0,
  flexBasis: "auto",
  width: "100%",
} as const;
const monoCol = {
  mono: true,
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
      {...pad("$xs", "$sm")}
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
      {...softHover}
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
        <Caption {...monoCol} width="$hero">
          {p.time}
        </Caption>
        {!!p.clientLabel && (
          <Caption {...monoCol} width="$row">
            {p.clientLabel}
          </Caption>
        )}
        <CapBoldLine
          {...monoCol}
          color={c.color}
          backgroundColor={c.background}
          borderRadius="$sm"
          paddingHorizontal="$xs"
          width="$hero"
        >
          {p.channel}
        </CapBoldLine>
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
        <CapLine
          mono
          width="$column"
          $compact={{ width: "100%" }}
          flexShrink={0}
        >
          {p.tag}
        </CapLine>
        <Caption flex={1} $compact={compactFull} numberOfLines={2}>
          {p.summary}
        </Caption>
      </Row>
    </Pressable>
  );
}

// --- Fields ---

export const FieldFrame = (
  p: { id: string; label: string; children: ReactNode } & WithDisabled &
    Opt<{ hideLabel: boolean; hint: string; error: string }>,
) => (
  <Stack gap="$xs" opacity={p.disabled ? opacity.disabled : 1}>
    {!p.hideLabel && (
      <Label
        unstyled
        htmlFor={p.id}
        fontFamily="$body"
        {...textVariant("label")}
        color="$colorSubtle"
      >
        {p.label}
      </Label>
    )}
    {p.children}
    {Boolean(p.error || p.hint) && (
      <Cap
        id={`${p.id}-description`}
        color={p.error ? "$dangerText" : "$colorMuted"}
        role={p.error ? "alert" : undefined}
      >
        {p.error || p.hint}
      </Cap>
    )}
  </Stack>
);

export interface TextFieldProps extends Omit<InputProps, "size"> {
  label: string;
  hideLabel?: boolean | undefined;
  hint?: string | undefined;
  error?: string | undefined;
  invalid?: boolean | undefined;
  trailing?: ReactNode;
  ref?: Ref<ComponentRef<typeof Input>> | undefined;
}
export function TextField({
  label,
  hideLabel,
  hint,
  error,
  invalid = false,
  trailing,
  id,
  disabled,
  multiline = false,
  ...rest
}: TextFieldProps) {
  const genId = useId();
  const fieldId = id ?? genId;
  const [tw, setTw] = useState<number>(sizes.controlSm);
  const bad = Boolean(error) || invalid;
  return (
    <FieldFrame
      id={fieldId}
      label={label}
      hideLabel={hideLabel}
      hint={hint}
      error={error}
      disabled={disabled}
    >
      <Stack position="relative">
        <Input
          unstyled
          {...fieldStyle}
          id={fieldId}
          aria-label={label}
          aria-invalid={bad}
          aria-describedby={
            error || hint ? `${fieldId}-description` : undefined
          }
          backgroundColor={bad ? "$dangerSoft" : "$neutralSoft"}
          disabled={disabled}
          multiline={multiline}
          {...(multiline
            ? { rows: 4, whiteSpace: "pre-wrap" }
            : { textOverflow: "ellipsis" })}
          paddingRight={trailing ? fieldTrailing.textPadding(tw) : "$md"}
          render={
            multiline ? (
              <textarea
                spellCheck={rest.spellCheck}
                style={{ resize: "none" }}
              />
            ) : (
              <input spellCheck={rest.spellCheck} />
            )
          }
          {...rest}
        />
        {!!trailing && (
          <Row
            position="absolute"
            right={fieldTrailing.inset}
            {...(multiline
              ? { bottom: fieldTrailing.inset }
              : { top: 0, bottom: 0 })}
            maxWidth="50%"
            onLayout={(e) => setTw(e.nativeEvent.layout.width)}
          >
            {typeof trailing === "string" ? (
              <CaptionLine flexShrink={1}>{trailing}</CaptionLine>
            ) : (
              trailing
            )}
          </Row>
        )}
      </Stack>
    </FieldFrame>
  );
}

const bodyFontCss: CSSProperties = {
  fontFamily: fontFamily.body,
  fontSize: typography.size.body,
  lineHeight: `${typography.lineHeight.body}px`,
};

export type SelectOption<T extends string = string> = {
  value: T;
  label: string;
} & WithDisabled;
export type SelectFieldProps<T extends string = string> = {
  label: string;
  value: T;
  options: readonly SelectOption<T>[];
  onValueChange: (value: T) => void;
} & WithDisabled &
  Opt<{ hideLabel: boolean }>;

export function SelectField<T extends string>(p: SelectFieldProps<T>) {
  const id = useId();
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  return (
    <FieldFrame
      id={id}
      label={p.label}
      hideLabel={p.hideLabel}
      disabled={p.disabled}
    >
      {isWeb ? (
        <div style={{ position: "relative" }}>
          <select
            id={id}
            aria-label={p.label}
            value={p.value}
            disabled={p.disabled}
            onChange={(e) => {
              const next = p.options.find((o) => o.value === e.target.value);
              if (next) p.onValueChange(next.value);
            }}
            style={{
              ...bodyFontCss,
              minHeight: sizes.control,
              width: "100%",
              padding: space.md,
              paddingRight: space.md + sizes.icon + space.sm,
              appearance: "none",
              borderRadius: radius.control,
              border: `${border.hairline}px solid transparent`,
              background: getVariableValue(theme.neutralSoft),
              color: getVariableValue(theme.color),
              cursor: p.disabled ? "default" : "pointer",
            }}
          >
            {p.options.map((o) => (
              <option key={o.value} value={o.value} disabled={o.disabled}>
                {o.label}
              </option>
            ))}
          </select>
          <Row
            position="absolute"
            right="$md"
            top={0}
            bottom={0}
            pointerEvents="none"
          >
            <Icon name="ChevronDown" color="$colorMuted" />
          </Row>
        </div>
      ) : (
        <>
          <Pressable
            id={id}
            aria-label={p.label}
            aria-haspopup="listbox"
            disabled={p.disabled}
            onPress={() => setOpen(true)}
            {...fieldStyle}
            justifyContent="space-between"
          >
            <Text numberOfLines={1}>
              {p.options.find((o) => o.value === p.value)?.label ?? ""}
            </Text>
            <Icon name="ChevronDown" color="$colorMuted" />
          </Pressable>
          <Sheet open={open} onOpenChange={setOpen} title={p.label}>
            {p.options.map((o) => (
              <ListRow
                key={o.value}
                title={o.label}
                selected={o.value === p.value}
                disabled={o.disabled}
                chevron={false}
                onPress={() => {
                  p.onValueChange(o.value);
                  setOpen(false);
                }}
              />
            ))}
          </Sheet>
        </>
      )}
    </FieldFrame>
  );
}

const insetSm = (sizes.control - sizes.controlSm) / 2;
const padY = (sizes.control - typography.lineHeight.body) / 2;
const composerRight = (trailing: ReactNode) =>
  trailing ? sizes.controlSm + 2 * insetSm : space.lg;
const composerBase = {
  minHeight: sizes.control,
  maxHeight: sizes.column,
  borderRadius: radius.sheet,
} as const;
const finePointer = () =>
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia("(hover: hover) and (pointer: fine)").matches;

function WebComposerBox(p: {
  placeholder: string;
  empty: boolean;
  disabled: boolean;
  trailing: ReactNode;
  children: (ctx: {
    style: CSSProperties;
    setFocused: (v: boolean) => void;
  }) => ReactNode;
}) {
  const theme = useTheme();
  const [focused, setFocused] = useState(false);
  const text: CSSProperties = {
    ...bodyFontCss,
    paddingBlock: padY,
    paddingInline: space.lg,
    paddingRight: composerRight(p.trailing),
  };
  const style: CSSProperties = {
    ...text,
    ...composerBase,
    overflowY: "auto",
    overflowWrap: "anywhere",
    border: "none",
    boxSizing: "border-box",
    background: getVariableValue(focused ? theme.surfaceRaised : theme.surface),
    transition: `background ${duration.fast}ms ${easing.standard}`,
    color: getVariableValue(theme.color),
    outline: "none",
    cursor: p.disabled ? "not-allowed" : "text",
    opacity: p.disabled ? opacity.disabled : 1,
  };
  return (
    <div style={{ position: "relative", minWidth: 0 }}>
      {p.children({ style, setFocused })}
      {p.empty && (
        <span
          aria-hidden
          style={{
            ...text,
            ...absFill,
            color: getVariableValue(theme.placeholderColor),
            pointerEvents: "none",
          }}
        >
          {p.placeholder}
        </span>
      )}
      {!!p.trailing && (
        <div
          onMouseDown={keepInputFocus}
          style={{ position: "absolute", right: insetSm, bottom: insetSm }}
        >
          {p.trailing}
        </div>
      )}
    </div>
  );
}

export interface MessageInputHandle {
  focus: () => void;
}
export type MessageInputProps = {
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
  trailing?: ReactNode;
} & WithDisabled &
  WithTest &
  Opt<{
    onCaretChange: (caret: number) => void;
    onSubmit: () => void;
    onPasteImages: (files: File[]) => void;
    ref: Ref<MessageInputHandle>;
  }>;

export function MessageInput({ ref, ...p }: MessageInputProps) {
  const theme = useTheme();
  const area = useRef<HTMLTextAreaElement>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const disabled = Boolean(p.disabled);
  useImperativeHandle(
    ref,
    () => ({
      focus: () => {
        if (isWeb) return area.current?.focus();
        const node = input.current;
        if (!node) return;
        if (
          Platform.OS === "android" &&
          node.isFocused() &&
          !Keyboard.isVisible()
        ) {
          node.blur();
          requestAnimationFrame(() => input.current?.focus());
          return;
        }
        node.focus();
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    const el = area.current;
    if (!isWeb || !el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, sizes.column)}px`;
  }, [p.value]);

  if (isWeb) {
    return (
      <WebComposerBox
        placeholder={p.placeholder}
        empty={p.value === ""}
        disabled={disabled}
        trailing={p.trailing}
      >
        {({ style, setFocused }) => (
          <textarea
            ref={area}
            data-testid={p.testID}
            rows={1}
            value={p.value}
            aria-label={p.placeholder}
            disabled={disabled}
            onChange={(e) => {
              p.onChangeText(e.target.value);
              p.onCaretChange?.(e.target.selectionEnd);
            }}
            onSelect={() =>
              p.onCaretChange?.(area.current?.selectionEnd ?? p.value.length)
            }
            onKeyDown={(e) => {
              if (
                e.key !== "Enter" ||
                e.shiftKey ||
                e.nativeEvent.isComposing ||
                !p.onSubmit ||
                !finePointer()
              )
                return;
              e.preventDefault();
              p.onSubmit();
            }}
            onPaste={(e) => {
              if (!p.onPasteImages || disabled) return;
              const imgs = Array.from(e.clipboardData.files).filter((f) =>
                f.type.startsWith("image/"),
              );
              if (!imgs.length) return;
              e.preventDefault();
              p.onPasteImages(imgs);
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={{
              ...style,
              display: "block",
              width: "100%",
              resize: "none",
            }}
          />
        )}
      </WebComposerBox>
    );
  }
  return (
    <View position="relative" opacity={disabled ? opacity.disabled : 1}>
      <TextInput
        ref={input}
        testID={p.testID}
        multiline
        value={p.value}
        onChangeText={p.onChangeText}
        onSelectionChange={(e) =>
          p.onCaretChange?.(e.nativeEvent.selection.end)
        }
        placeholder={p.placeholder}
        placeholderTextColor={getVariableValue(theme.placeholderColor)}
        selectionColor={getVariableValue(theme.selectionColor)}
        accessibilityLabel={p.placeholder}
        editable={!disabled}
        textAlignVertical="center"
        style={{
          ...composerBase,
          paddingVertical: padY,
          paddingLeft: space.lg,
          paddingRight: composerRight(p.trailing),
          backgroundColor: getVariableValue(theme.surface),
          color: getVariableValue(theme.color),
          fontFamily: "Manrope_400Regular",
          fontSize: typography.size.body,
          lineHeight: typography.lineHeight.body,
        }}
      />
      {!!p.trailing && (
        <View position="absolute" right={insetSm} bottom={insetSm}>
          {p.trailing}
        </View>
      )}
    </View>
  );
}

export interface RichTextInputProps extends Omit<
  HTMLAttributes<HTMLDivElement>,
  "children" | "className" | "contentEditable" | "placeholder" | "style"
> {
  placeholder: string;
  empty: boolean;
  disabled?: boolean | undefined;
  trailing?: ReactNode;
  ref?: Ref<HTMLDivElement> | undefined;
}
export function RichTextInput({
  placeholder,
  empty,
  disabled = false,
  trailing,
  ref,
  onFocus,
  onBlur,
  ...rest
}: RichTextInputProps) {
  if (!isWeb) {
    return (
      <View position="relative">
        <Input
          unstyled
          {...fieldStyle}
          multiline
          minHeight="$controlLg"
          maxHeight="$column"
          paddingRight={
            trailing ? fieldTrailing.textPadding(sizes.controlSm) : "$md"
          }
          placeholder={placeholder}
          aria-label={placeholder}
          disabled={disabled}
        />
        {!!trailing && (
          <View
            position="absolute"
            right={fieldTrailing.inset}
            bottom={fieldTrailing.inset}
          >
            {trailing}
          </View>
        )}
      </View>
    );
  }
  return (
    <WebComposerBox
      placeholder={placeholder}
      empty={empty}
      disabled={disabled}
      trailing={trailing}
    >
      {({ style, setFocused }) => (
        <div
          {...rest}
          ref={ref}
          {...a11y("textbox", placeholder)}
          aria-multiline
          aria-disabled={disabled}
          contentEditable={!disabled}
          suppressContentEditableWarning
          tabIndex={disabled ? -1 : 0}
          onFocus={(e) => {
            setFocused(true);
            onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            onBlur?.(e);
          }}
          style={{ ...style, whiteSpace: "pre-wrap" }}
        />
      )}
    </WebComposerBox>
  );
}

// --- Payments & Media ---

export type KeypadKey =
  | "0"
  | "1"
  | "2"
  | "3"
  | "4"
  | "5"
  | "6"
  | "7"
  | "8"
  | "9"
  | "."
  | "C"
  | "⌫";
export type KeypadProps = WithLabel &
  WithDisabled & {
    onKeyPress: (key: KeypadKey) => void;
    labels: { clear: string; decimal: string; delete: string };
  } & Opt<{ decimal: boolean }>;

export function Keypad(p: KeypadProps) {
  const rows: readonly (readonly KeypadKey[])[] = [
    ["1", "2", "3"],
    ["4", "5", "6"],
    ["7", "8", "9"],
    [p.decimal ? "." : "C", "0", "⌫"],
  ];
  const labelFor: Partial<Record<KeypadKey, string>> = {
    C: p.labels.clear,
    ".": p.labels.decimal,
    "⌫": p.labels.delete,
  };
  return (
    <Stack {...a11y("group", p.accessibilityLabel)} gap="$xs">
      {rows.map((keys) => (
        <Row key={keys.join("")} gap="$xs">
          {keys.map((k) => (
            <Button
              key={k}
              variant="ghost"
              flex={1}
              minHeight="$row"
              borderRadius="$card"
              disabled={p.disabled}
              aria-label={labelFor[k] ?? k}
              onPress={() => p.onKeyPress(k)}
            >
              {k === "⌫" ? (
                <Icon name="Delete" size="lg" color="$colorSubtle" />
              ) : (
                <Text
                  variant="display"
                  fontWeight="$semibold"
                  color={k === "C" ? "$colorMuted" : "$colorStrong"}
                >
                  {k === "." ? p.labels.decimal : k}
                </Text>
              )}
            </Button>
          ))}
        </Row>
      ))}
    </Stack>
  );
}

export type QRCodeProps = WithLabel &
  WithTest & { value: string } & Opt<{
    onPress: () => void;
    badge: IconName;
    tooltip: string;
  }>;
export function QRCode(p: QRCodeProps) {
  const theme = useTheme();
  const Frame = p.onPress ? Pressable : View;
  return (
    <Frame
      testID={p.testID}
      {...a11y(p.onPress ? "button" : "img", p.accessibilityLabel)}
      {...tooltipProps(p.tooltip)}
      onPress={p.onPress}
      position="relative"
      padding="$lg"
      borderRadius="$card"
      backgroundColor="$qrBackground"
      alignSelf="center"
    >
      <QRCodeSvg
        value={p.value}
        size={sizes.qr}
        color={getVariableValue(theme.qrForeground)}
        backgroundColor={getVariableValue(theme.qrBackground)}
        ecl={p.badge ? "H" : "M"}
      />
      {p.badge && (
        <Center {...absFill} pointerEvents="none">
          <Circle size="$controlLg" backgroundColor="$qrBackground">
            <Circle size="$iconXl" backgroundColor="$qrForeground">
              <Icon name={p.badge} color="$qrBackground" />
            </Circle>
          </Circle>
        </Center>
      )}
    </Frame>
  );
}

export type PaymentBannerProps = { title: string } & Opt<{
  amount: string;
  unit: string;
  avatar: { name: string; uri?: string | undefined };
  direction: "in" | "out";
  pending: boolean;
  contained: boolean;
  onDismiss: () => void;
}>;

const EXIT = 120;
const hostStyle = StyleSheet.create({
  box: { pointerEvents: "box-none", width: "100%", alignItems: "center" },
});

export function PaymentBanner(p: PaymentBannerProps) {
  const dismiss = p.pending ? undefined : p.onDismiss;
  const [offset] = useState(() => new Animated.Value(0));
  const dismissRef = useLatest(dismiss);
  const st = useRef({ swiped: false, dismissing: false });
  const card = useRef<TamaguiElement>(null);

  useEffect(() => {
    if (dismiss) return;
    st.current.dismissing = st.current.swiped = false;
    offset.stopAnimation();
    offset.setValue(0);
  }, [dismiss, offset]);
  useWebNoDrag(card, Boolean(dismiss), { touchNone: true });

  const opacity = useMemo(
    () =>
      offset.interpolate({
        inputRange: [-EXIT, 0],
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
    [offset],
  );
  const responder = useMemo(() => {
    const up = (_e: unknown, g: { dx: number; dy: number }) =>
      Boolean(dismissRef.current) &&
      !st.current.dismissing &&
      g.dy < -8 &&
      Math.abs(g.dy) > Math.abs(g.dx);
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onMoveShouldSetPanResponder: up,
      onMoveShouldSetPanResponderCapture: up,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        st.current.swiped = true;
        offset.stopAnimation();
      },
      onPanResponderMove: (_e, g) => offset.setValue(Math.min(0, g.dy)),
      onPanResponderRelease: (_e, g) => {
        setTimeout(() => void (st.current.swiped = false), 0);
        if (
          !dismissRef.current ||
          !(g.dy <= -32 || (g.dy < -8 && g.vy <= -0.4))
        )
          return springTo(offset, 0);
        st.current.dismissing = true;
        Animated.timing(offset, {
          toValue: -EXIT,
          duration: duration.fast,
          useNativeDriver: false,
        }).start(
          ({ finished }) =>
            finished && st.current.dismissing && dismissRef.current?.(),
        );
      },
      onPanResponderTerminate: () => {
        st.current.swiped = false;
        if (!st.current.dismissing) springTo(offset, 0);
      },
    });
  }, [dismissRef, offset]);

  const Frame = dismiss ? Pressable : Row;
  const out = p.direction === "out";
  const badgePos = {
    position: "absolute",
    right: -space.xs,
    bottom: -space.xs,
    size: "$iconLg",
    backgroundColor: "$surface",
  } as const;
  const swipeable = (
    <Animated.View
      {...responder.panHandlers}
      {...(isWeb ? { onClickCapture: undefined } : {})}
      style={[hostStyle.box, { transform: [{ translateY: offset }], opacity }]}
    >
      <Frame
        ref={card}
        role="status"
        aria-live="assertive"
        cursor={dismiss ? "pointer" : "default"}
        pointerEvents="auto"
        onPress={
          dismiss
            ? () => {
                if (st.current.swiped) st.current.swiped = false;
                else if (!st.current.dismissing) dismiss();
              }
            : undefined
        }
        width="100%"
        maxWidth="$sheetWidth"
        gap="$md"
        alignItems="center"
        {...pad("$md", "$lg")}
        borderRadius="$card"
        backgroundColor="$surface"
        boxShadow={shadow.floating}
        transition="slow"
        enterStyle={{ opacity: 0, y: -space.huge }}
      >
        <View position="relative">
          {p.avatar ? (
            <Avatar name={p.avatar.name} uri={p.avatar.uri} size="md" raised />
          ) : (
            <Circle
              size="$avatar"
              backgroundColor={p.pending ? "$neutralSoft" : "$accentSoft"}
            >
              <Icon
                name={
                  p.pending
                    ? p.direction === "in"
                      ? "ArrowDown"
                      : "ArrowUp"
                    : "Check"
                }
                size="lg"
                color={p.pending ? "$warning" : "$accent"}
              />
            </Circle>
          )}
          {p.pending ? (
            <Circle key="pending" {...badgePos}>
              <Spinner />
            </Circle>
          ) : p.direction ? (
            <Circle
              key={p.direction}
              {...badgePos}
              transition="slow"
              enterStyle={{ opacity: 0, scale: enterScale.pop }}
            >
              <Circle
                size="$icon"
                backgroundColor={out ? "$warning" : "$accent"}
              >
                <Icon
                  name={out ? "ArrowUp" : "ArrowDown"}
                  size="sm"
                  color={out ? "$onOnchain" : "$onAccent"}
                />
              </Circle>
            </Circle>
          ) : null}
        </View>
        <Stack flex={1} gap="$none">
          <Lab numberOfLines={2}>{p.title}</Lab>
          {!!p.avatar?.name && <CaptionLine>{p.avatar.name}</CaptionLine>}
        </Stack>
        {!!p.amount && (
          <Row gap="$xs" alignItems="baseline" flexShrink={0}>
            <Text
              variant="title"
              color="$colorStrong"
              fontVariant={["tabular-nums"]}
            >
              {p.amount}
            </Text>
            {!!p.unit && <Caption>{p.unit}</Caption>}
          </Row>
        )}
      </Frame>
    </Animated.View>
  );
  const banner = (
    <View
      position="absolute"
      top={0}
      left={0}
      right={0}
      zIndex="$overlay"
      alignItems="center"
      padding="$md"
      pointerEvents="box-none"
    >
      {p.contained ? swipeable : <SafeAreaTop>{swipeable}</SafeAreaTop>}
    </View>
  );
  return p.contained ? banner : <Portal zIndex="$overlay">{banner}</Portal>;
}

export type MediaFrameProps = WithLabel & { children: ReactNode } & Opt<{
    aspectRatio: number;
    fill: boolean;
  }>;
export const MediaFrame = (p: MediaFrameProps) => (
  <CardBox
    aria-label={p.accessibilityLabel}
    position="relative"
    width="100%"
    maxWidth="$sheetWidth"
    {...(p.fill
      ? { flex: 1, minHeight: 0 }
      : { aspectRatio: p.aspectRatio ?? 1 })}
    alignSelf="center"
  >
    {p.children}
  </CardBox>
);

export type DeviceFrameProps = GetProps<typeof Stack> & { children: ReactNode };
export const DeviceFrame = ({ children, ...rest }: DeviceFrameProps) => (
  <Stack
    width="$device"
    padding="$sm"
    borderRadius="$device"
    backgroundColor="$bezel"
    boxShadow={shadow.floating}
    {...rest}
  >
    <Stack
      position="relative"
      aspectRatio={390 / 844}
      overflow="hidden"
      borderRadius={radius.device - space.sm}
      backgroundColor="$background"
    >
      {children}
    </Stack>
  </Stack>
);

export type CameraPreviewProps = Opt<{
  videoRef: Ref<HTMLVideoElement>;
  mirrored: boolean;
}>;
export const CameraPreview = ({ videoRef, mirrored }: CameraPreviewProps) =>
  isWeb ? (
    <video
      ref={videoRef}
      autoPlay
      muted
      playsInline
      style={{
        ...absFill,
        ...full,
        objectFit: "cover",
        borderRadius: "inherit",
        transform: mirrored ? "scaleX(-1)" : undefined,
      }}
    />
  ) : null;

export interface VideoEmbedProps {
  src: string;
  title: string;
}
export const VideoEmbed = (p: VideoEmbedProps) =>
  isWeb ? (
    <CardBox width="100%" aspectRatio={16 / 9}>
      <iframe
        src={p.src}
        title={p.title}
        allow="encrypted-media; fullscreen; picture-in-picture"
        loading="lazy"
        referrerPolicy="strict-origin-when-cross-origin"
        style={{ ...full, border: 0 }}
      />
    </CardBox>
  ) : null;

export interface ImageCropCenter {
  x: number;
  y: number;
}
export type ImageCropPreviewProps = WithLabel &
  WithDisabled & {
    uri: string;
    imageWidth: number;
    imageHeight: number;
    center: ImageCropCenter;
    zoom: number;
    onCenterChange: (center: ImageCropCenter) => void;
  };
export function ImageCropPreview(p: ImageCropPreviewProps) {
  const { imageWidth, imageHeight, zoom, onCenterChange, disabled } = p;
  const [viewport, setViewport] = useState(sizes.qr);
  const dragStart = useRef(p.center);
  const latest = useLatest(p.center);
  const scale = Math.max(viewport / imageWidth, viewport / imageHeight) * zoom;
  const responder = useMemo(() => {
    const can = () => !disabled;
    // eslint-disable-next-line react-hooks/refs
    return PanResponder.create({
      onStartShouldSetPanResponder: can,
      onMoveShouldSetPanResponder: can,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => void (dragStart.current = latest.current),
      onPanResponderMove: (_e, g) => {
        if (scale <= 0) return;
        const half = Math.min(imageWidth, imageHeight) / zoom / 2;
        onCenterChange({
          x: clamp(dragStart.current.x - g.dx / scale, half, imageWidth - half),
          y: clamp(
            dragStart.current.y - g.dy / scale,
            half,
            imageHeight - half,
          ),
        });
      },
    });
  }, [disabled, imageHeight, imageWidth, latest, onCenterChange, scale, zoom]);
  return (
    <CardBox
      aria-label={p.accessibilityLabel}
      position="relative"
      width="100%"
      maxWidth="$qr"
      height={viewport}
      alignSelf="center"
      onLayout={(e) =>
        e.nativeEvent.layout.width > 0 &&
        setViewport(e.nativeEvent.layout.width)
      }
    >
      <Image
        src={p.uri}
        pointerEvents="none"
        position="absolute"
        width={imageWidth * scale}
        height={imageHeight * scale}
        left={viewport / 2 - p.center.x * scale}
        top={viewport / 2 - p.center.y * scale}
        aria-hidden
      />
      <AbsFill
        borderRadius="$pill"
        borderWidth={border.emphasis}
        borderColor="$accent"
        pointerEvents="none"
      />
      <NativeView {...responder.panHandlers} style={StyleSheet.absoluteFill} />
    </CardBox>
  );
}

export interface DocumentPage {
  uri: string;
  accessibilityLabel: string;
  width: number;
  height: number;
}
export const DocumentPages = ({
  pages,
}: {
  pages: readonly DocumentPage[];
}) => (
  <ScrollView
    width="100%"
    maxWidth="$contentWidth"
    alignSelf="center"
    contentContainerStyle={{
      gap: space.md,
      flexGrow: 1,
      justifyContent: "center",
    }}
  >
    {pages.map((p) => (
      <Image
        key={p.uri}
        src={p.uri}
        aria-label={p.accessibilityLabel}
        width="100%"
        aspectRatio={p.width / p.height}
        objectFit="contain"
        borderRadius="$sm"
      />
    ))}
  </ScrollView>
);

// --- Messaging ---

export const DaySeparator = ({ label }: { label: string }) => (
  <Caption
    bold
    alignSelf="center"
    flexShrink={0}
    marginVertical="$sm"
    {...pad("$xs", "$md")}
    borderRadius="$pill"
    overflow="hidden"
    backgroundColor="$surface"
  >
    {label}
  </Caption>
);

export type ReplyPreviewProps = { author: string; body: string } & Opt<{
  onPress: () => void;
  dismiss: LabeledAction;
}>;
export function ReplyPreview(p: ReplyPreviewProps) {
  const Quote = p.onPress ? Pressable : Stack;
  return (
    <SoftRow gap="$sm" padding="$sm">
      <Quote
        onPress={p.onPress}
        flex={1}
        alignItems="stretch"
        flexDirection="row"
        gap="$sm"
      >
        <PillView
          width={border.emphasis}
          alignSelf="stretch"
          backgroundColor="$accent"
        />
        <Stack flex={1} gap="$xxs">
          <CapBoldLine color="$accentText">{p.author}</CapBoldLine>
          <Cap color="$colorSubtle" numberOfLines={2}>
            {p.body}
          </Cap>
        </Stack>
      </Quote>
      {p.dismiss && (
        <CloseBtn
          label={p.dismiss.label}
          onMouseDown={keepInputFocus}
          onPress={p.dismiss.onPress}
        />
      )}
    </SoftRow>
  );
}

export interface MessageComposerMenu {
  label: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: ReactNode;
}
export type MessageComposerFrameProps = {
  children: ReactNode;
  header?: ReactNode;
  actions?: ReactNode;
} & Opt<{
  headerOpenProgress: RevealProgress;
  actionsShown: boolean;
  actionsSunk: RevealSunk;
  menu: MessageComposerMenu;
}>;
export function MessageComposerFrame(p: MessageComposerFrameProps) {
  const { wide } = useMedia();
  const { menu } = p;
  return (
    <Stack
      gap="$none"
      paddingHorizontal="$lg"
      paddingBottom="$md"
      backgroundColor="$background"
    >
      <Reveal
        shown={Boolean(p.header)}
        axis="y"
        openProgress={p.headerOpenProgress}
      >
        {!!p.header && (
          <Stack gap="$sm" paddingBottom="$sm">
            {p.header}
          </Stack>
        )}
      </Reveal>
      <Stack flexDirection="column-reverse" gap="$sm">
        <Stack
          gap="$none"
          $wide={{ flexDirection: "row", alignItems: "flex-end" }}
        >
          <Row
            gap="$none"
            alignItems="flex-end"
            minWidth={0}
            $wide={{ flex: 1 }}
          >
            <Reveal shown={menu !== undefined} axis="x">
              {menu && (
                <Stack paddingRight="$sm">
                  <IconButton
                    icon="Plus"
                    variant="secondary"
                    accessibilityLabel={menu.label}
                    aria-expanded={menu.open}
                    rotate={menu.open ? "45deg" : "0deg"}
                    transition="base"
                    onMouseDown={keepInputFocus}
                    onPress={() => menu.onOpenChange(!menu.open)}
                  />
                </Stack>
              )}
            </Reveal>
            <Stack flex={1} minWidth={0}>
              {p.children}
            </Stack>
          </Row>
          <Reveal
            key={wide ? "beside" : "below"}
            shown={Boolean(p.actions) && (p.actionsShown ?? true)}
            axis={wide ? "x" : "y"}
            sunk={wide ? undefined : p.actionsSunk}
          >
            {!!p.actions && (
              <Row
                gap="$sm"
                paddingTop="$sm"
                $wide={{ paddingTop: "$none", paddingLeft: "$sm" }}
              >
                {p.actions}
              </Row>
            )}
          </Reveal>
        </Stack>
        {menu?.open && (
          <Row
            {...a11y("group", menu.label)}
            gap="$sm"
            padding="$sm"
            borderRadius="$card"
            backgroundColor="$surface"
            transition="base"
            enterStyle={{ opacity: 0, y: space.md }}
            onMouseDown={keepInputFocus}
          >
            {menu.items}
          </Row>
        )}
      </Stack>
    </Stack>
  );
}

export interface ComposerMenuItemProps extends Omit<
  PressableProps,
  "children" | "icon"
> {
  label: string;
  icon: IconName;
  tone?: Tone | undefined;
}
export function ComposerMenuItem({
  label,
  icon,
  tone = "accent",
  ...rest
}: ComposerMenuItemProps) {
  const c = toneColors[tone];
  return (
    <Pressable
      flex={1}
      maxWidth="$hero"
      flexDirection="column"
      gap="$xs"
      paddingVertical="$sm"
      borderRadius="$control"
      hoverStyle={{ backgroundColor: "$surfaceRaised" }}
      pressStyle={{ backgroundColor: "$backgroundPress" }}
      {...rest}
    >
      <Circle size="$controlLg" backgroundColor={c.background}>
        <Icon name={icon} size="lg" color={c.color} />
      </Circle>
      <CapLine textAlign="center">{label}</CapLine>
    </Pressable>
  );
}

export type LinkPreviewProps = {
  title: string;
  site: string;
  href: string;
} & Opt<{
  description: string;
  imageUri: string;
  faviconUri: string;
}>;
export const LinkPreview = (p: LinkPreviewProps) => (
  <Anchor
    href={p.href}
    target="_blank"
    rel="noopener noreferrer"
    textDecorationLine="none"
  >
    <SurfaceRow alignItems="flex-start" gap="$sm" padding="$sm">
      {!!p.imageUri && (
        <Image
          src={p.imageUri}
          {...sq("$avatar")}
          borderRadius="$sm"
          objectFit="cover"
          aria-hidden
        />
      )}
      <Stack flex={1} gap="$xxs">
        <Row gap="$xs">
          {!!p.faviconUri && (
            <Image
              src={p.faviconUri}
              {...sq("$iconSm")}
              borderRadius="$sm"
              aria-hidden
            />
          )}
          <CapLine color="$accentText" flexShrink={1}>
            {p.site}
          </CapLine>
        </Row>
        <Lab numberOfLines={2}>{p.title}</Lab>
        {!!p.description && (
          <Caption numberOfLines={2}>{p.description}</Caption>
        )}
      </Stack>
    </SurfaceRow>
  </Anchor>
);

export type FileAttachmentProps = { name: string } & Opt<{
  meta: string;
  icon: IconName;
  onPress: () => void;
  loading: boolean;
}>;
export const FileAttachment = (p: FileAttachmentProps) => (
  <Pressable
    gap="$sm"
    padding="$sm"
    borderRadius="$control"
    backgroundColor="$surface"
    disabled={!p.onPress || Boolean(p.loading)}
    aria-busy={Boolean(p.loading)}
    {...busyControlLabel(p.name)}
    onPress={p.onPress}
  >
    <View padding="$sm" borderRadius="$sm" backgroundColor="$accentSoft">
      <Icon name={p.icon ?? "FileText"} color="$accentText" />
    </View>
    <Stack flex={1} gap="$xxs">
      <LabLine>{p.name}</LabLine>
      {!!p.meta && <Caption>{p.meta}</Caption>}
    </Stack>
  </Pressable>
);

export type ImageAttachmentProps = WithLabel & {
  uri: string;
  errorLabel: string;
} & Opt<{
    aspectRatio: number;
    onPress: () => void;
  }>;
export function ImageAttachment(p: ImageAttachmentProps) {
  const [res, setRes] = useState<{
    uri: string;
    state: "loaded" | "failed";
  } | null>(null);
  const state = res?.uri === p.uri ? res.state : "loading";
  return (
    <Pressable
      width="100%"
      aspectRatio={p.aspectRatio ?? 4 / 3}
      justifyContent="center"
      overflow="hidden"
      borderRadius="$control"
      backgroundColor="$neutralSoft"
      aria-label={p.accessibilityLabel}
      aria-busy={state === "loading"}
      disabled={!p.onPress || state !== "loaded"}
      onPress={p.onPress}
    >
      {state === "failed" ? (
        <Stack alignItems="center" gap="$xs" padding="$lg">
          <Icon name="FileText" color="$colorMuted" />
          <Caption>{p.errorLabel}</Caption>
        </Stack>
      ) : (
        <CoverImage
          src={p.uri}
          aria-hidden
          onLoad={() => setRes({ uri: p.uri, state: "loaded" })}
          onError={() => setRes({ uri: p.uri, state: "failed" })}
        />
      )}
    </Pressable>
  );
}

export type AttachmentDraft = { id: string; name: string } & Opt<{
  previewUri: string;
}>;
export type AttachmentTrayProps = WithLabel &
  WithDisabled & {
    items: readonly AttachmentDraft[];
    removeLabel: (item: AttachmentDraft) => string;
    onRemove: (id: string) => void;
  } & Opt<{ add: LabeledAction }>;
export const AttachmentTray = (p: AttachmentTrayProps) => (
  <ScrollView
    horizontal
    {...a11y("group", p.accessibilityLabel)}
    contentContainerStyle={{ gap: space.sm }}
    flexGrow={0}
  >
    {p.items.map((item) => (
      <Center
        key={item.id}
        position="relative"
        {...sq("$row")}
        borderRadius="$control"
        overflow="hidden"
        backgroundColor="$neutralSoft"
      >
        {item.previewUri ? (
          <CoverImage src={item.previewUri} aria-label={item.name} />
        ) : (
          <Stack alignItems="center" gap="$xxs" paddingHorizontal="$xs">
            <Icon name="FileText" color="$colorMuted" />
            <CapLine color="$colorSubtle">{item.name}</CapLine>
          </Stack>
        )}
        <View position="absolute" top="$xxs" right="$xxs">
          <CloseBtn
            label={p.removeLabel(item)}
            variant="secondary"
            disabled={p.disabled}
            onPress={() => p.onRemove(item.id)}
          />
        </View>
      </Center>
    ))}
    {p.add && (
      <Pressable
        {...sq("$row")}
        justifyContent="center"
        borderRadius="$control"
        borderWidth={border.hairline}
        borderStyle="dashed"
        borderColor="$borderColorHover"
        aria-label={p.add.label}
        disabled={p.disabled}
        onPress={p.add.onPress}
      >
        <Icon name="Plus" color="$colorMuted" />
      </Pressable>
    )}
  </ScrollView>
);

export type EmojiPickerProps = WithLabel & {
  emojis: readonly string[];
  onSelect: (emoji: string) => void;
} & Opt<{ more: LabeledAction }>;
const emojiTile = {
  ...sq("$control"),
  justifyContent: "center",
  borderRadius: "$pill",
} as const;
export const EmojiPicker = (p: EmojiPickerProps) => (
  <Row {...a11y("group", p.accessibilityLabel)} flexWrap="wrap" gap="$xs">
    {p.emojis.map((emoji) => (
      <Pressable
        key={emoji}
        aria-label={emoji}
        {...emojiTile}
        {...softHover}
        onPress={() => p.onSelect(emoji)}
      >
        <Text variant="heading">{emoji}</Text>
      </Pressable>
    ))}
    {p.more && (
      <Pressable
        aria-label={p.more.label}
        {...emojiTile}
        {...softHover}
        onPress={p.more.onPress}
      >
        <Icon name="Plus" color="$colorMuted" />
      </Pressable>
    )}
  </Row>
);

export interface EmojiCatalogGroup {
  key: string;
  label: string;
  icon: IconName;
  emojis: readonly string[];
}
export interface EmojiCatalogSearch {
  label: string;
  clearLabel: string;
  emptyLabel: string;
  results: (query: string) => readonly string[];
}
export type EmojiCatalogProps = WithLabel & {
  groups: readonly EmojiCatalogGroup[];
  onSelect: (emoji: string) => void;
} & Opt<{ search: EmojiCatalogSearch }>;
export function EmojiCatalog(p: EmojiCatalogProps) {
  const { search } = p;
  const [activeKey, setActiveKey] = useState(p.groups[0]?.key ?? "");
  const [query, setQuery] = useState("");
  const active = p.groups.find((g) => g.key === activeKey) ?? p.groups[0];
  const searching = search !== undefined && query.trim() !== "";
  const shown = searching
    ? { key: "search", label: search.label, emojis: search.results(query) }
    : active;
  return (
    <Stack gap="$sm">
      {search && (
        <TextField
          label={search.label}
          hideLabel
          placeholder={search.label}
          value={query}
          onChangeText={setQuery}
          autoCapitalize="none"
          autoCorrect={false}
          trailing={
            query ? (
              <CloseBtn
                label={search.clearLabel}
                onPress={() => setQuery("")}
              />
            ) : undefined
          }
        />
      )}
      {!searching && (
        <Row role="tablist" gap="$xxs" justifyContent="space-between">
          {p.groups.map((g) => (
            <IconButton
              key={g.key}
              icon={g.icon}
              accessibilityLabel={g.label}
              size="sm"
              variant={g.key === active?.key ? "secondary" : "ghost"}
              role="tab"
              aria-selected={g.key === active?.key}
              onPress={() => setActiveKey(g.key)}
            />
          ))}
        </Row>
      )}
      {shown && shown.emojis.length > 0 ? (
        <ScrollView key={shown.key} maxHeight="$qr" flexGrow={0}>
          <EmojiPicker
            accessibilityLabel={`${p.accessibilityLabel}: ${shown.label}`}
            emojis={shown.emojis}
            onSelect={p.onSelect}
          />
        </ScrollView>
      ) : searching ? (
        <Text color="$colorMuted" paddingVertical="$sm" textAlign="center">
          {search.emptyLabel}
        </Text>
      ) : null}
    </Stack>
  );
}

// --- Message Bubble ---

export type MessageGroupPosition = "single" | "first" | "middle" | "last";
export interface MessageBubbleProps
  extends
    Pick<
      ViewProps,
      | "accessible"
      | "accessibilityLabel"
      | "accessibilityHint"
      | "accessibilityRole"
      | "aria-label"
    >,
    Pick<
      MessageGesturesProps,
      "onLongPress" | "liftKey" | "onSwipeReply" | "onSwipeArm"
    > {
  readonly [attribute: `data-${string}`]: string | undefined;
  onMouseEnter?: (() => void) | undefined;
  onMouseLeave?: (() => void) | undefined;
  onContextMenu?: ((event: { preventDefault: () => void }) => void) | undefined;
  direction: "incoming" | "outgoing";
  children: ReactNode;
  time?: ReactNode;
  timeTone?: "muted" | "warning" | undefined;
  seenLabel?: string | undefined;
  pending?: boolean | undefined;
  timeBelow?: boolean | undefined;
  timeOverlay?: boolean | undefined;
  plain?: boolean | undefined;
  textLabel?: string | undefined;
  groupPosition?: MessageGroupPosition | undefined;
  footer?: ReactNode;
  accessory?: ReactNode;
  testID?: string | undefined;
}

const groupedCorners = (out: boolean, pos: MessageGroupPosition) => {
  const top =
    pos === "middle" || pos === "last" ? radius.messageJoin : radius.message;
  const bot =
    pos === "first" || pos === "middle" ? radius.messageJoin : radius.message;
  return {
    borderTopLeftRadius: out ? radius.message : top,
    borderBottomLeftRadius: out ? radius.message : bot,
    borderTopRightRadius: out ? top : radius.message,
    borderBottomRightRadius: out ? bot : radius.message,
  };
};

export function MessageTimeReserve({
  label,
  withIcon = false,
}: Opt<{ label: string; withIcon: boolean }>) {
  if (!label && !withIcon) return null;
  const reserved = ` \u00A0\u00A0${(label ?? "").replace(/ /g, "\u00A0")}${withIcon ? "\u00A0\u2003\u00A0\u2060" : ""}`;
  return (
    <Cap
      color="$transparent"
      userSelect="none"
      selectable={false}
      aria-hidden
      importantForAccessibility="no"
      style={
        isWeb
          ? { visibility: "hidden" }
          : Platform.OS === "android"
            ? { color: "rgba(0,0,0,0.004)" }
            : undefined
      }
    >
      {reserved}
    </Cap>
  );
}

export const MessageLink = ({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) =>
  isWeb ? (
    <Anchor
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      color="$infoText"
      textDecorationLine="underline"
      fontFamily="$body"
      {...textVariant("body")}
    >
      {children}
    </Anchor>
  ) : (
    <Text
      role="link"
      suppressHighlighting
      onPress={() => void Linking.openURL(href)}
      color="$infoText"
      textDecorationLine="underline"
    >
      {children}
    </Text>
  );

export function MessageBubble({
  direction,
  children,
  time,
  timeTone = "muted",
  seenLabel,
  pending = false,
  timeBelow = false,
  timeOverlay = false,
  plain = false,
  textLabel,
  groupPosition = "single",
  footer,
  accessory,
  onLongPress,
  liftKey,
  onSwipeReply,
  onSwipeArm,
  testID,
  ...props
}: MessageBubbleProps) {
  const outgoing = direction === "outgoing";
  const hasTime = Boolean(time) || seenLabel !== undefined;
  const isStr = typeof children === "string";
  const reservedTime =
    hasTime &&
    !timeBelow &&
    typeof time === "string" &&
    (plain || (!timeOverlay && isStr))
      ? time
      : undefined;
  const overlaid =
    hasTime && !timeBelow && (timeOverlay || reservedTime !== undefined);

  const timeText =
    typeof time === "string" ? (
      time ? (
        <Cap color={timeTone === "warning" ? "$warningText" : "$colorMuted"}>
          {time}
        </Cap>
      ) : null
    ) : (
      time
    );
  const timeNode =
    seenLabel === undefined ? (
      timeText
    ) : (
      <Row gap="$xxs" flexShrink={0}>
        {!!time && timeText}
        <Stack {...a11y("img", seenLabel)}>
          <Icon name="CheckCheck" size="sm" color="$colorMuted" />
        </Stack>
      </Row>
    );

  const content =
    plain || isStr ? (
      <Text
        userSelect="text"
        selectable
        aria-label={
          !isWeb && reservedTime !== undefined
            ? (textLabel ?? (isStr ? children : undefined))
            : undefined
        }
      >
        {children}
        {reservedTime !== undefined && (
          <MessageTimeReserve
            label={reservedTime}
            withIcon={seenLabel !== undefined}
          />
        )}
      </Text>
    ) : (
      children
    );

  const surfaceProps = {
    testID,
    ...pad("$sm", "$md"),
    ...groupedCorners(outgoing, groupPosition),
    backgroundColor: outgoing ? "$background" : "$bubble",
    opacity: pending ? opacity.dimmed : 1,
  } as const;

  const surface =
    hasTime && !overlaid && !timeBelow ? (
      <Row {...surfaceProps} flexWrap="nowrap" alignItems="flex-end" gap="$sm">
        <Stack gap="$xs" flexShrink={1}>
          {content}
        </Stack>
        <Row flexShrink={0} justifyContent="flex-end">
          {timeNode}
        </Row>
      </Row>
    ) : (
      <Stack
        {...surfaceProps}
        {...(overlaid ? { position: "relative" } : {})}
        gap="$xs"
      >
        {content}
        {overlaid ? (
          <View
            position="absolute"
            right="$md"
            bottom="$sm"
            pointerEvents="none"
          >
            {timeNode}
          </View>
        ) : hasTime ? (
          <Row justifyContent="flex-end">{timeNode}</Row>
        ) : null}
      </Stack>
    );

  const align = outgoing ? "flex-end" : "flex-start";
  const renderRow = (renderBubble: (c: ReactNode) => ReactNode) => (
    <Stack
      {...props}
      alignSelf={align}
      alignItems={align}
      maxWidth="85%"
      gap="$xs"
      marginTop={
        groupPosition === "single" || groupPosition === "first"
          ? "$sm"
          : "$none"
      }
    >
      {renderBubble(
        <>
          <Theme name={outgoing ? "outgoing" : null}>{surface}</Theme>
          {!!accessory && (
            <Row
              position="absolute"
              top="$none"
              bottom="$none"
              width="$none"
              gap="$none"
              justifyContent={align}
              {...(outgoing ? { left: "$none" } : { right: "$none" })}
            >
              {accessory}
            </Row>
          )}
        </>,
      )}
      {footer}
    </Stack>
  );

  return !onLongPress && !onSwipeReply ? (
    renderRow((c) => (
      <View position="relative" maxWidth="100%">
        {c}
      </View>
    ))
  ) : (
    <MessageGestures
      onLongPress={onLongPress}
      liftKey={liftKey}
      onSwipeReply={onSwipeReply}
      onSwipeArm={onSwipeArm}
    >
      {({ renderBubble }) => renderRow(renderBubble)}
    </MessageGestures>
  );
}

// --- Message Context Menu ---

export type MessageContextMenuAction = {
  icon: IconName;
  label: string;
  onPress: () => void;
} & WithTest &
  Opt<{ destructive: boolean; immediate: boolean }>;
export type MessageContextMenuReactions = {
  label: string;
  emojis: readonly string[];
  onSelect: (emoji: string) => void;
} & Opt<{ selected: readonly string[]; more: LabeledAction }>;
export type MessageContextMenuContent = Readonly<{
  liftKey: string;
  preview: ReactNode;
  side: "start" | "end";
  reactions?: MessageContextMenuReactions | undefined;
  actions: readonly MessageContextMenuAction[];
}>;
export type MessageContextMenuProps = Readonly<{
  lift: MessageLift;
  menu: MessageContextMenuContent | null;
  closeLabel: string;
  onLift?: (() => void) | undefined;
  onHover?: (() => void) | undefined;
  onClose: () => void;
  children: ReactNode;
}>;

const OPEN_SPRING = { damping: 22, stiffness: 320, mass: 0.9 };
const FADE = { duration: duration.fast, easing: Easing.out(Easing.quad) };
const HELD_ZONE = 40;
const IND_SIZE = sizes.controlSm;

type MenuTargets = Readonly<{
  reactions: MessageLiftFrame | null;
  reactionCount: number;
  actions: MessageLiftFrame | null;
  actionCount: number;
  origin: MessageLiftPoint;
  host: MessageLiftPoint;
}>;

const isTarget = (
  t: MessageContextMenuTarget | null,
  kind: MessageContextMenuTarget["kind"],
  index: number,
) => {
  "worklet";
  return t?.kind === kind && t.index === index;
};

const clearLift = (lift: MessageLift) => {
  "worklet";
  lift.liftedKey.set(null);
  lift.active.set(false);
  lift.source.set(null);
  lift.finger.set(null);
};

export function MessageContextMenu(p: MessageContextMenuProps) {
  const { lift, menu } = p;
  const { height: windowHeight } = useWindowDimensions();
  const insets = useScreenInsets();
  const [hold, setHold] = useState<MessageLiftHold | null>(null);
  const stateRef = useRef<{
    closing: boolean;
    then?: (() => void) | undefined;
    close?: () => void;
    choose?: (t: MessageContextMenuTarget) => void;
    props: MessageContextMenuProps;
  }>({ closing: false, props: p });
  const hovered = useSharedValue<MessageContextMenuTarget | null>(null);
  const targets = useSharedValue<MenuTargets | null>(null);
  const wandered = useSharedValue(false);
  const rise = useSharedValue(0);
  const { source, finger, progress, hostView } = lift;

  useAnimatedReaction(
    () => source.get(),
    (cur) => runOnJS(setHold)(cur?.hold ?? null),
  );

  const held = menu && hold?.liftKey === menu.liftKey ? hold : null;
  const shown = menu && held ? { menu, hold: held } : null;
  const reactionCount = menu?.reactions
    ? menu.reactions.emojis.length + (menu.reactions.more ? 1 : 0)
    : 0;
  const actionCount = menu?.actions.length ?? 0;
  const { top: safeTop, bottom: safeBottom } = insets;
  const layout = useMemo(
    () =>
      held && menu
        ? layoutMessageContextMenu({
            hold: held,
            side: menu.side,
            reactionCount,
            actionCount,
            windowHeight,
            safeTop,
            safeBottom,
          })
        : null,
    [actionCount, held, menu, reactionCount, safeBottom, safeTop, windowHeight],
  );

  const dispatch = useCallback(
    (
      event: "lift" | "hover" | "close" | "closed" | "choose",
      target?: MessageContextMenuTarget,
    ) => {
      const s = stateRef.current;
      if (event === "lift") s.props.onLift?.();
      else if (event === "hover") s.props.onHover?.();
      else if (event === "close") s.close?.();
      else if (event === "choose" && target) s.choose?.(target);
      else {
        s.closing = false;
        const then = s.then;
        s.then = undefined;
        then?.();
        s.props.onClose();
      }
    },
    [],
  );

  const close = (then?: () => void, immediate = false) => {
    if (stateRef.current.closing || !shown) return;
    stateRef.current.closing = true;
    runOnUI(() => {
      hovered.set(null);
      targets.set(null);
      if (immediate) lift.liftedKey.set(null);
      progress.set(
        withTiming(0, FADE, (done) => {
          "worklet";
          if (!done) return;
          clearLift(lift);
          runOnJS(dispatch)("closed");
        }),
      );
    })();
    if (!immediate) stateRef.current.then = then;
    else if (then) requestAnimationFrame(then);
  };

  useLayoutEffect(() => {
    Object.assign(stateRef.current, {
      close,
      props: p,
      choose: (t: MessageContextMenuTarget) => {
        if (t.kind === "action") {
          const a = menu?.actions[t.index];
          if (a) close(a.onPress, a.immediate);
          return;
        }
        const emoji = menu?.reactions?.emojis[t.index];
        if (emoji !== undefined) close(() => menu?.reactions?.onSelect(emoji));
        else if (!stateRef.current.closing) menu?.reactions?.more?.onPress();
      },
    });
  });

  useLayoutEffect(() => {
    if (!held || !layout || stateRef.current.closing) return;
    const nextRise = layout.previewTop - held.row.y;
    const nextTargets: MenuTargets = {
      reactions: layout.reactions,
      reactionCount,
      actions: layout.actions,
      actionCount,
      origin: held.origin,
      host: { x: held.host.pageX, y: held.host.pageY },
    };
    const key = held.liftKey;
    runOnUI(() => {
      rise.set(nextRise);
      targets.set(finger.get()?.down ? nextTargets : null);
      if (lift.liftedKey.get() === key) return;
      hovered.set(null);
      wandered.set(false);
      lift.liftedKey.set(key);
      progress.set(withSpring(1, OPEN_SPRING));
      runOnJS(dispatch)("lift");
    })();
  }, [
    actionCount,
    dispatch,
    finger,
    held,
    hovered,
    layout,
    lift,
    progress,
    reactionCount,
    rise,
    targets,
    wandered,
  ]);

  useEffect(() => {
    if (menu) return;
    stateRef.current.closing = false;
    stateRef.current.then = undefined;
    runOnUI(() => {
      clearLift(lift);
      lift.progress.set(0);
      hovered.set(null);
      targets.set(null);
    })();
  }, [hovered, lift, menu, targets]);

  useAnimatedReaction(
    () => ({ cur: finger.get(), at: targets.get() }),
    ({ cur, at }) => {
      if (!cur || !at) return;
      const point = { x: cur.x - at.host.x, y: cur.y - at.host.y };
      if (
        !wandered.get() &&
        Math.hypot(point.x - at.origin.x, point.y - at.origin.y) > HELD_ZONE
      )
        wandered.set(true);
      const t = wandered.get()
        ? messageContextMenuTargetAt({ point, ...at })
        : null;
      if (cur.down) {
        if (sameMessageContextMenuTarget(t, hovered.get())) return;
        hovered.set(t);
        if (t) runOnJS(dispatch)("hover");
        return;
      }
      hovered.set(null);
      targets.set(null);
      if (cur.canceled) return;
      if (t) runOnJS(dispatch)("choose", t);
      else if (wandered.get()) runOnJS(dispatch)("close");
    },
  );

  const isOpen = shown !== null;
  useBackClose(isOpen, () => stateRef.current.close?.());

  const fadeStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const popStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      progress.get(),
      [0.25, 1],
      [0, 1],
      Extrapolation.CLAMP,
    ),
    transform: [{ scale: interpolate(progress.get(), [0, 1], [0.85, 1]) }],
  }));
  const previewStyle = useAnimatedStyle(() => {
    const v = progress.get();
    return {
      opacity: v > 0 ? 1 : 0,
      transform: [
        { translateY: v * rise.get() },
        { scale: pressedMessageScale + (1 - pressedMessageScale) * v },
      ],
    };
  });

  const reactions = shown?.menu.reactions;
  return (
    <MessageLiftContext value={lift}>
      <NativeView ref={hostView} collapsable={false} style={menuStyles.fill}>
        {p.children}
        <NativeView
          style={StyleSheet.absoluteFill}
          pointerEvents={isOpen ? "box-none" : "none"}
        >
          <SwipeReplyIndicator lift={lift} />
          {shown && layout && (
            <>
              <Reanimated.View style={[StyleSheet.absoluteFill, fadeStyle]}>
                <Pressable
                  {...absFill}
                  backgroundColor="$scrim"
                  aria-label={p.closeLabel}
                  onPress={() => close()}
                  testID="message-menu-backdrop"
                />
              </Reanimated.View>
              {reactions && layout.reactions && (
                <Reanimated.View
                  style={[
                    menuStyles.floating,
                    { left: layout.reactions.x, top: layout.reactions.y },
                    popStyle,
                  ]}
                >
                  <PillRow
                    {...a11y("group", reactions.label)}
                    gap="$xxs"
                    padding="$xs"
                    backgroundColor="$surfaceRaised"
                    boxShadow={shadow.floating}
                  >
                    {reactions.emojis.map((emoji, i) => {
                      const sel = reactions.selected?.includes(emoji) ?? false;
                      return (
                        <EmojiSlot key={emoji} index={i} hovered={hovered}>
                          <Pressable
                            aria-label={emoji}
                            aria-pressed={sel}
                            {...emojiTile}
                            backgroundColor={
                              sel ? "$neutralSoft" : "$transparent"
                            }
                            pressStyle={{ scale: 1.25 }}
                            onPress={() =>
                              close(() => reactions.onSelect(emoji))
                            }
                          >
                            <Text variant="heading">{emoji}</Text>
                          </Pressable>
                        </EmojiSlot>
                      );
                    })}
                    {reactions.more && (
                      <Pressable
                        aria-label={reactions.more.label}
                        {...emojiTile}
                        overflow="hidden"
                        backgroundColor="$neutralSoft"
                        onPress={() =>
                          !stateRef.current.closing && reactions.more?.onPress()
                        }
                      >
                        <HoverFill
                          hovered={hovered}
                          kind="reaction"
                          index={reactions.emojis.length}
                        />
                        <Icon name="Ellipsis" color="$colorMuted" />
                      </Pressable>
                    )}
                  </PillRow>
                </Reanimated.View>
              )}
              {layout.actions && (
                <Reanimated.View
                  style={[
                    menuStyles.floating,
                    {
                      left: layout.actions.x,
                      top: layout.actions.y,
                      width: messageContextMenuWidth,
                      transformOrigin:
                        shown.menu.side === "end" ? "right top" : "left top",
                    },
                    popStyle,
                  ]}
                >
                  <Stack
                    role="menu"
                    gap="$none"
                    paddingVertical="$xs"
                    borderRadius="$card"
                    backgroundColor="$surfaceRaised"
                    boxShadow={shadow.floating}
                    overflow="hidden"
                  >
                    {shown.menu.actions.map((a, i) => {
                      const color = a.destructive ? "$dangerText" : "$color";
                      return (
                        <Pressable
                          key={a.label}
                          role="menuitem"
                          testID={a.testID}
                          height="$control"
                          justifyContent="flex-start"
                          gap="$md"
                          paddingHorizontal="$lg"
                          pressStyle={{ backgroundColor: "$backgroundPress" }}
                          onPress={() => close(a.onPress, a.immediate)}
                        >
                          <HoverFill
                            hovered={hovered}
                            kind="action"
                            index={i}
                          />
                          <Icon name={a.icon} color={color} />
                          <Text numberOfLines={1} flexShrink={1} color={color}>
                            {a.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </Stack>
                </Reanimated.View>
              )}
              <Reanimated.View
                pointerEvents="none"
                style={[
                  menuStyles.preview,
                  {
                    left: shown.hold.row.x,
                    top: shown.hold.row.y,
                    width: shown.hold.row.width,
                    height: layout.previewHeight,
                  },
                  previewStyle,
                ]}
              >
                {shown.menu.preview}
              </Reanimated.View>
            </>
          )}
        </NativeView>
      </NativeView>
    </MessageLiftContext>
  );
}

function EmojiSlot(p: {
  readonly index: number;
  readonly hovered: SharedValue<MessageContextMenuTarget | null>;
  readonly children: ReactNode;
}) {
  const { index, hovered } = p;
  const style = useAnimatedStyle(() => {
    const on = isTarget(hovered.get(), "reaction", index);
    return {
      transform: [
        { translateY: withTiming(on ? -space.xl : 0, FADE) },
        { scale: withTiming(on ? 1.5 : 1, FADE) },
      ],
    };
  });
  return <Reanimated.View style={style}>{p.children}</Reanimated.View>;
}

function HoverFill(p: {
  readonly hovered: SharedValue<MessageContextMenuTarget | null>;
  readonly kind: MessageContextMenuTarget["kind"];
  readonly index: number;
}) {
  const { hovered, kind, index } = p;
  const style = useAnimatedStyle(() => ({
    opacity: isTarget(hovered.get(), kind, index) ? 1 : 0,
  }));
  return (
    <Reanimated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
    >
      <Stack flex={1} backgroundColor="$backgroundPress" />
    </Reanimated.View>
  );
}

function SwipeReplyIndicator({ lift }: { readonly lift: MessageLift }) {
  const { swipeAnchor, swipeTravel, swipeArmed } = lift;
  const style = useAnimatedStyle(() => {
    const anchor = swipeAnchor.get();
    const travel = swipeTravel.get();
    const shown = interpolate(
      travel,
      [swipeReplySlop, swipeReplyThreshold],
      [0, 1],
      Extrapolation.CLAMP,
    );
    return {
      opacity: anchor ? shown : 0,
      transform: [
        { translateX: (anchor?.x ?? 0) + travel / 2 - IND_SIZE / 2 },
        { translateY: (anchor?.y ?? 0) - IND_SIZE / 2 },
        { scale: (0.45 + 0.55 * shown) * (swipeArmed.get() ? 1.15 : 1) },
      ],
    };
  });
  const armedStyle = useAnimatedStyle(() => ({
    opacity: withTiming(swipeArmed.get() ? 1 : 0, { duration: 100 }),
  }));
  return (
    <Reanimated.View pointerEvents="none" style={[menuStyles.indicator, style]}>
      <Center flex={1} backgroundColor="$surfaceRaised">
        <Icon name="Reply" size="sm" color="$colorMuted" />
      </Center>
      <Reanimated.View style={[StyleSheet.absoluteFill, armedStyle]}>
        <Center flex={1} backgroundColor="$accent">
          <Icon name="Reply" size="sm" color="$onAccent" />
        </Center>
      </Reanimated.View>
    </Reanimated.View>
  );
}

const menuStyles = StyleSheet.create({
  fill: { flex: 1 },
  floating: { position: "absolute", maxWidth: "100%" },
  preview: {
    position: "absolute",
    overflow: "hidden",
    borderRadius: radius.message,
  },
  indicator: {
    position: "absolute",
    left: 0,
    top: 0,
    width: IND_SIZE,
    height: IND_SIZE,
    borderRadius: IND_SIZE / 2,
    overflow: "hidden",
  },
});
