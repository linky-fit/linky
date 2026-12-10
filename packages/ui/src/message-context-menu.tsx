import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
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
import { heldTouch, type HeldTouchPoint } from "./held-touch";
import { Icon, type IconName } from "./icons";
import { Row, Stack, Text } from "./layout";
import {
  messageContextMenuTargetAt,
  placeMessageContextMenu,
  type MeasureMessageContextMenuAnchor,
  type MessageContextMenuAnchor,
  type MessageContextMenuFrame,
  type MessageContextMenuTarget,
} from "./message-context-menu-placement";
import { pressedMessageScale } from "./message-gestures-props";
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
  /** Runs as the finger that opened the menu, still down, moves onto another reaction or action, e.g. for a selection haptic. */
  onHover?: (() => void) | undefined;
  /** Names the tap outside the menu that closes it. */
  closeLabel: string;
  /** Called once the menu has animated away, after a choice or a tap outside. */
  onClose: () => void;
}

const GAP = space.sm;
const REACTIONS_HEIGHT = size.control + 2 * space.xs;
const MENU_WIDTH = size.qr;
const OPEN_SPRING = { damping: 22, stiffness: 320, mass: 0.9 };
// As in Signal: each emoji rises into the bar, a hovered one grows and lifts above the finger.
const EMOJI_RISE = space.xl;
const EMOJI_STAGGER = 0.04;
const HOVERED_EMOJI = { scale: 1.5, y: -space.xl };
// A held finger points at nothing until it leaves this radius; lifting inside it leaves the menu open.
const HELD_ZONE = 40;

const sameTarget = (
  a: MessageContextMenuTarget | null,
  b: MessageContextMenuTarget | null,
) => a?.kind === b?.kind && a?.index === b?.index;

/**
 * A long-pressed message lifted above the conversation, as in Signal: the
 * screen blurs and dims, the message grows back from its pressed size and
 * moves only as far as it must, quick reactions open above it and its
 * actions below. The finger that opened it can slide onto a reaction or an
 * action and lift to choose it.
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
  onHover,
  onClose,
}: MessageContextMenuProps) {
  const window = useWindowDimensions();
  const insets = useScreenInsets();
  const [progress] = useState(() => new Animated.Value(0));
  const [previewY] = useState(() => new Animated.Value(anchor.y));
  const [previewOpacity] = useState(() => new Animated.Value(1));
  const [previewScale] = useState(
    () => new Animated.Value(pressedMessageScale),
  );
  const [hovered, setHovered] = useState<MessageContextMenuTarget | null>(null);
  const reactionsFrame = useRef<MessageContextMenuFrame | null>(null);
  const actionsFrame = useRef<MessageContextMenuFrame | null>(null);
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
      Animated.spring(previewScale, {
        toValue: 1,
        ...OPEN_SPRING,
        useNativeDriver: true,
      }),
    ]).start();
  }, [previewScale, previewTop, previewY, progress]);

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
  const reactionCount = reactions
    ? reactions.emojis.length + (reactions.more ? 1 : 0)
    : 0;
  const chooseTarget = (target: MessageContextMenuTarget) => {
    if (target.kind === "action") {
      const action = actions[target.index];
      if (action) choose(action.onPress, action.immediate)();
      return;
    }
    const emoji = reactions?.emojis[target.index];
    if (emoji !== undefined) choose(() => reactions?.onSelect(emoji))();
    else reactions?.more?.onPress();
  };
  const latest = useRef({ chooseTarget, close, onHover });
  useLayoutEffect(() => {
    latest.current = { chooseTarget, close, onHover };
  });
  useEffect(() => {
    let origin: HeldTouchPoint | null = null;
    let wandered = false;
    let current: MessageContextMenuTarget | null = null;
    const targetAt = (point: HeldTouchPoint) => {
      origin ??= point;
      wandered ||=
        Math.hypot(point.x - origin.x, point.y - origin.y) > HELD_ZONE;
      if (!wandered) return null;
      return messageContextMenuTargetAt({
        point,
        reactions: reactionsFrame.current,
        reactionCount,
        actions: actionsFrame.current,
        actionCount: actions.length,
      });
    };
    return heldTouch.follow({
      move: (point) => {
        const target = targetAt(point);
        if (sameTarget(target, current)) return;
        current = target;
        setHovered(target);
        if (target) latest.current.onHover?.();
      },
      release: (point) => {
        const target = targetAt(point);
        setHovered(null);
        if (target) latest.current.chooseTarget(target);
        else if (wandered) latest.current.close();
      },
    });
  }, [actions.length, reactionCount]);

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
    outputRange: [0.2, 1],
  });
  const rise = (index: number) => {
    const inputRange = [
      0.15 + index * EMOJI_STAGGER,
      0.75 + index * EMOJI_STAGGER,
    ];
    return {
      opacity: progress.interpolate({
        inputRange,
        outputRange: [0, 1],
        extrapolate: "clamp",
      }),
      transform: [
        {
          translateY: progress.interpolate({
            inputRange,
            outputRange: [EMOJI_RISE, 0],
            extrapolate: "clamp",
          }),
        },
      ],
    };
  };
  const isHovered = (kind: MessageContextMenuTarget["kind"], index: number) =>
    hovered?.kind === kind && hovered.index === index;
  const end = side === "end";
  const alongSide = end
    ? { right: window.width - anchor.x - anchor.width }
    : { left: anchor.x };
  const menuPop = {
    opacity: menuFade,
    transformOrigin: `${end ? "right" : "left"} top`,
    transform: [{ scale: grow }],
  };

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
            onLayout={(event) => {
              reactionsFrame.current = event.nativeEvent.layout;
            }}
            style={[
              styles.floating,
              alongSide,
              { top: previewTop - GAP - REACTIONS_HEIGHT, opacity: menuFade },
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
              {reactions.emojis.map((emoji, index) => (
                <Animated.View key={emoji} style={rise(index)}>
                  <Pressable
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
                    {...(isHovered("reaction", index) ? HOVERED_EMOJI : {})}
                    transition="fast"
                    onPress={choose(() => reactions.onSelect(emoji))}
                  >
                    <Text variant="heading">{emoji}</Text>
                  </Pressable>
                </Animated.View>
              ))}
              {reactions.more ? (
                <Animated.View style={rise(reactions.emojis.length)}>
                  <Pressable
                    aria-label={reactions.more.label}
                    width="$control"
                    height="$control"
                    justifyContent="center"
                    borderRadius="$pill"
                    backgroundColor={
                      isHovered("reaction", reactions.emojis.length)
                        ? "$backgroundPress"
                        : "$neutralSoft"
                    }
                    onPress={closing ? undefined : reactions.more.onPress}
                  >
                    <Icon name="Ellipsis" color="$colorMuted" />
                  </Pressable>
                </Animated.View>
              ) : null}
            </Row>
          </Animated.View>
        ) : null}
        {actions.length > 0 ? (
          <Animated.View
            onLayout={(event) => {
              actionsFrame.current = event.nativeEvent.layout;
            }}
            style={[
              styles.floating,
              alongSide,
              { top: previewTop + previewHeight + GAP, width: MENU_WIDTH },
              menuPop,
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
              {actions.map((action, index) => (
                <Pressable
                  key={action.label}
                  role="menuitem"
                  testID={action.testID}
                  height="$control"
                  flexDirection="row"
                  justifyContent="flex-start"
                  gap="$md"
                  paddingHorizontal="$lg"
                  backgroundColor={
                    isHovered("action", index)
                      ? "$backgroundPress"
                      : "$transparent"
                  }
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
              transform: [{ translateY: previewY }, { scale: previewScale }],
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
