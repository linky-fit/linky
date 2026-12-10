import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  BackHandler,
  Easing,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { Portal } from "tamagui";
import { Pressable } from "./controls";
import { Icon, type IconName } from "./icons";
import { Row, Stack, Text } from "./layout";
import {
  placeMessageContextMenu,
  type MeasureMessageContextMenuAnchor,
  type MessageContextMenuAnchor,
} from "./message-context-menu-placement";
import { useScreenInsets } from "./screen-insets";
import { duration, radius, shadow, size, space } from "./tokens";

export interface MessageContextMenuAction {
  icon: IconName;
  label: string;
  destructive?: boolean | undefined;
  /** Runs the action at press time instead of after the menu finishes closing, e.g. Reply opening the keyboard alongside the fade-out. */
  immediate?: boolean | undefined;
  onPress: () => void;
  testID?: string | undefined;
}

export interface MessageContextMenuReactions {
  /** Names the row of emojis. */
  label: string;
  emojis: readonly string[];
  /** The emojis the user already reacted with, shown pressed. */
  selected?: readonly string[] | undefined;
  onSelect: (emoji: string) => void;
  /** A last button that replaces the menu with the full catalog; `label` is its accessibility label. */
  more?: { label: string; onPress: () => void } | undefined;
}

export interface MessageContextMenuProps {
  /** Where the message sits on screen; the preview starts there and moves only as far as the menus need. */
  anchor: MessageContextMenuAnchor;
  /** Re-measures where the underlying message sits right before closing, e.g. after a keyboard dismissal shifted it. */
  measureReturnAnchor?: MeasureMessageContextMenuAnchor | undefined;
  /** The message drawn over its own place, laid out at the anchor's width. */
  preview: ReactNode;
  /** The side the message hugs, which the emojis and the menu align to. */
  side: "start" | "end";
  reactions?: MessageContextMenuReactions | undefined;
  actions: readonly MessageContextMenuAction[];
  /**
   * Fills the screen under the dimming, e.g. a native blur, which fades
   * itself in while `shown` and out after: a blur under a fading view stays
   * unblurred until the fade ends.
   */
  backdrop?: ((shown: boolean) => ReactNode) | undefined;
  /** Called once the lifted copy is on screen; hiding the message itself sooner blinks, as the menu mounts a frame after the press. */
  onLift?: (() => void) | undefined;
  /** Called as soon as an immediate action (like Reply) starts fading the overlay out, so the underlying message reappears behind the dissolve. */
  onReleaseLift?: (() => void) | undefined;
  /** Names the tap outside the menu that closes it. */
  closeLabel: string;
  /** Called once the menu has animated away, after a choice or a tap outside. */
  onClose: () => void;
}

const GAP = space.sm;
const REACTIONS_HEIGHT = size.control + 2 * space.xs;
const MENU_WIDTH = size.qr;
const OPEN_SPRING = { damping: 22, stiffness: 320, mass: 0.9 };

/**
 * A long-pressed message lifted above the conversation, as on iOS: the
 * screen blurs and dims, the message moves only as far as it must, quick
 * reactions open above it and its actions below.
 */
export function MessageContextMenu({
  anchor,
  measureReturnAnchor,
  preview,
  side,
  reactions,
  actions,
  backdrop,
  closeLabel,
  onLift,
  onReleaseLift,
  onClose,
}: MessageContextMenuProps) {
  const window = useWindowDimensions();
  const insets = useScreenInsets();
  const [progress] = useState(() => new Animated.Value(0));
  const [previewY] = useState(() => new Animated.Value(anchor.y));
  const [previewOpacity] = useState(() => new Animated.Value(1));
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const pendingActionFrame = useRef<number | null>(null);
  const menuHeight = actions.length * size.control + 2 * space.xs;
  const reactionsHeight = reactions ? REACTIONS_HEIGHT : 0;
  const { previewTop, previewHeight } = placeMessageContextMenu({
    anchor,
    screenHeight: window.height,
    safeTop: insets.top,
    safeBottom: insets.bottom,
    reactionsHeight,
    menuHeight,
  });

  useEffect(() => {
    if (closingRef.current) return;
    Animated.parallel([
      Animated.spring(progress, {
        toValue: 1,
        ...OPEN_SPRING,
        useNativeDriver: true,
      }),
      Animated.spring(previewY, {
        toValue: previewTop,
        ...OPEN_SPRING,
        useNativeDriver: true,
      }),
    ]).start();
  }, [previewTop, previewY, progress]);

  useEffect(
    () => () => {
      if (pendingActionFrame.current !== null)
        cancelAnimationFrame(pendingActionFrame.current);
    },
    [],
  );

  const close = (then?: () => void, immediate = false) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    if (immediate) {
      // Reveal the underlying row right away while the lifted copy crossfades out behind the clearing scrim, avoiding a missing-bubble gap before focus() shifts the list.
      onReleaseLift?.();
      // Submit the native-driver fades a frame before running Reply/Edit so focusing the input never stalls the fade-out on iOS.
      Animated.timing(previewOpacity, {
        toValue: 0,
        duration: 75,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start();
      Animated.timing(progress, {
        toValue: 0,
        duration: duration.fast,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(() => {
        onClose();
      });
      if (then) {
        pendingActionFrame.current = requestAnimationFrame(() => {
          pendingActionFrame.current = null;
          then();
        });
      }
      return;
    }
    const animateBack = (targetY: number) => {
      Animated.parallel([
        Animated.timing(progress, {
          toValue: 0,
          duration: duration.fast,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
        Animated.timing(previewY, {
          toValue: targetY,
          duration: duration.fast,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]).start(() => {
        then?.();
        onClose();
      });
    };
    if (measureReturnAnchor) {
      measureReturnAnchor((live) => animateBack(live?.y ?? anchor.y));
    } else {
      animateBack(anchor.y);
    }
  };
  // Android back closes the menu, not the screen behind it.
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      close();
      return true;
    });
    return () => back.remove();
  });
  const choose = (run: () => void, immediate?: boolean) => () =>
    close(run, immediate);

  const fade = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const menuFade = progress.interpolate({
    inputRange: [0.25, 1],
    outputRange: [0, 1],
    extrapolate: "clamp",
  });
  const grow = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [0.4, 1],
  });
  const end = side === "end";
  const alongSide = end
    ? { right: window.width - anchor.x - anchor.width }
    : { left: anchor.x };
  const popFrom = (vertical: "top" | "bottom") => ({
    opacity: menuFade,
    transformOrigin: `${end ? "right" : "left"} ${vertical}`,
    transform: [{ scale: grow }],
  });

  return (
    <Portal zIndex="$overlay">
      <View
        style={StyleSheet.absoluteFill}
        pointerEvents={closing ? "box-only" : "box-none"}
      >
        {backdrop?.(!closing)}
        <Animated.View style={[StyleSheet.absoluteFill, { opacity: fade }]}>
          <Pressable
            position="absolute"
            inset={0}
            backgroundColor="$scrim"
            aria-label={closeLabel}
            onPress={() => close()}
            testID="message-menu-backdrop"
          />
        </Animated.View>
        {reactions ? (
          <Animated.View
            style={[
              styles.floating,
              alongSide,
              { top: previewTop - GAP - REACTIONS_HEIGHT },
              popFrom("bottom"),
            ]}
          >
            <Row
              role="group"
              aria-label={reactions.label}
              gap="$xxs"
              padding="$xs"
              borderRadius="$pill"
              backgroundColor="$surfaceRaised"
              boxShadow={shadow.floating}
            >
              {reactions.emojis.map((emoji) => (
                <Pressable
                  key={emoji}
                  aria-label={emoji}
                  aria-pressed={reactions.selected?.includes(emoji) ?? false}
                  width="$control"
                  height="$control"
                  justifyContent="center"
                  borderRadius="$pill"
                  backgroundColor={
                    reactions.selected?.includes(emoji)
                      ? "$neutralSoft"
                      : "$transparent"
                  }
                  pressStyle={{ scale: 1.25 }}
                  transition="fast"
                  onPress={choose(() => reactions.onSelect(emoji))}
                >
                  <Text variant="heading">{emoji}</Text>
                </Pressable>
              ))}
              {reactions.more ? (
                <Pressable
                  aria-label={reactions.more.label}
                  width="$control"
                  height="$control"
                  justifyContent="center"
                  borderRadius="$pill"
                  backgroundColor="$neutralSoft"
                  onPress={closing ? undefined : reactions.more.onPress}
                >
                  <Icon name="Ellipsis" color="$colorMuted" />
                </Pressable>
              ) : null}
            </Row>
          </Animated.View>
        ) : null}
        {actions.length > 0 ? (
          <Animated.View
            style={[
              styles.floating,
              alongSide,
              { top: previewTop + previewHeight + GAP, width: MENU_WIDTH },
              popFrom("top"),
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
              {actions.map((action) => (
                <Pressable
                  key={action.label}
                  role="menuitem"
                  testID={action.testID}
                  height="$control"
                  flexDirection="row"
                  justifyContent="flex-start"
                  gap="$md"
                  paddingHorizontal="$lg"
                  pressStyle={{ backgroundColor: "$backgroundPress" }}
                  onPress={choose(action.onPress, action.immediate)}
                >
                  <Icon
                    name={action.icon}
                    color={action.destructive ? "$dangerText" : "$color"}
                  />
                  <Text
                    numberOfLines={1}
                    flexShrink={1}
                    color={action.destructive ? "$dangerText" : "$color"}
                  >
                    {action.label}
                  </Text>
                </Pressable>
              ))}
            </Stack>
          </Animated.View>
        ) : null}
        {/* Drawn after reactions and actions so the returning bubble always glides above the fading menu. */}
        <Animated.View
          pointerEvents="none"
          onLayout={onLift}
          style={[
            styles.preview,
            {
              top: 0,
              left: anchor.x,
              width: anchor.width,
              height: previewHeight,
              opacity: previewOpacity,
              transform: [{ translateY: previewY }],
            },
          ]}
        >
          {preview}
        </Animated.View>
      </View>
    </Portal>
  );
}

const styles = StyleSheet.create({
  floating: { position: "absolute", maxWidth: "100%" },
  preview: {
    position: "absolute",
    overflow: "hidden",
    borderRadius: radius.message,
  },
});
