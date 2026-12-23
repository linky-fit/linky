import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  BackHandler,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  interpolate,
  measure,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { Pressable } from "./controls";
import { Icon, type IconName } from "./icons";
import { Row, Stack, Text } from "./layout";
import {
  layoutMessageContextMenu,
  messageContextMenuTargetAt,
  messageContextMenuWidth,
  sameMessageContextMenuTarget,
  type MessageContextMenuTarget,
} from "./message-context-menu-placement";
import {
  pressedMessageScale,
  swipeReplySlop,
  swipeReplyThreshold,
} from "./message-gestures-props";
import {
  MessageLiftContext,
  type MessageLift,
  type MessageLiftFrame,
  type MessageLiftHold,
  type MessageLiftPoint,
} from "./message-lift";
import { useScreenInsets } from "./screen-insets";
import { duration, radius, shadow, size, space, zIndex } from "./tokens";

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
  /** A last button that hands over to the full catalog: the app sets `menu` to null and opens its sheet. `label` is its accessibility label. */
  more?: { label: string; onPress: () => void } | undefined;
}

/** What the menu shows for the held message. */
export interface MessageContextMenuContent {
  /** The held message's `liftKey`, as its `MessageBubble` got it. */
  readonly liftKey: string;
  /** The message's row drawn again over its own place, at the row's width. */
  readonly preview: ReactNode;
  /** The side the message hugs, which the emojis and the actions align to. */
  readonly side: "start" | "end";
  readonly reactions?: MessageContextMenuReactions | undefined;
  readonly actions: readonly MessageContextMenuAction[];
}

export interface MessageContextMenuProps {
  /** The conversation's lift state, from `useMessageLift`. */
  readonly lift: MessageLift;
  /** The held message's menu, from its `onLongPress` until `onClose`; null while none is open. */
  readonly menu: MessageContextMenuContent | null;
  /** Names the tap outside the menu that closes it. */
  readonly closeLabel: string;
  /** Called in the frame the lifted copy replaces the message, e.g. for a haptic. */
  readonly onLift?: (() => void) | undefined;
  /** Called as the held finger moves onto another reaction or action, e.g. for a selection haptic. */
  readonly onHover?: (() => void) | undefined;
  /** Called once the menu has animated away, after a choice, a tap outside or back. */
  readonly onClose: () => void;
  /** The conversation, whose messages reach the lift state; the menu covers it. */
  readonly children: ReactNode;
}

const OPEN_SPRING = { damping: 22, stiffness: 320, mass: 0.9 };
const FADE = { duration: duration.fast, easing: Easing.out(Easing.quad) };
const PREVIEW_FADE = { duration: 75, easing: Easing.out(Easing.quad) };
const HOVER = { duration: duration.fast };
// As in Signal: each emoji rises into the bar, a hovered one grows and lifts above the finger.
const EMOJI_RISE = space.xl;
const EMOJI_STAGGER = 0.04;
const HOVERED_EMOJI = { scale: 1.5, y: -space.xl };
// A held finger points at nothing until it leaves this radius; lifting inside it leaves the menu open.
const HELD_ZONE = 40;
const INDICATOR_SIZE = size.controlSm;
const ICON_POP_SPRING = { damping: 14, stiffness: 320 };

type RelayEvent = "lift" | "hover" | "close" | "closed";

interface MenuHandlers {
  readonly close: () => void;
  readonly chooseTarget: (target: MessageContextMenuTarget) => void;
  readonly onLift?: (() => void) | undefined;
  readonly onHover?: (() => void) | undefined;
  readonly onClose: () => void;
}

interface MenuTargets {
  readonly reactions: MessageLiftFrame | null;
  readonly reactionCount: number;
  readonly actions: MessageLiftFrame | null;
  readonly actionCount: number;
  readonly origin: MessageLiftPoint;
  readonly host: MessageLiftPoint;
}

/** Where an open menu's copy rests and where a held finger can choose. */
interface MenuPlacement {
  readonly hold: number;
  readonly rise: number;
  readonly targets: MenuTargets;
}

interface MenuMotion {
  readonly previewY: SharedValue<number>;
  readonly previewScale: SharedValue<number>;
  readonly previewOpacity: SharedValue<number>;
  readonly hovered: SharedValue<MessageContextMenuTarget | null>;
  /** Where the held finger can choose, while it is still down. */
  readonly targets: SharedValue<MenuTargets | null>;
  readonly wandered: SharedValue<boolean>;
  readonly revealedHold: SharedValue<number>;
  readonly placement: SharedValue<MenuPlacement | null>;
}

const useMenuMotion = (): MenuMotion => {
  const previewY = useSharedValue(0);
  const previewScale = useSharedValue(pressedMessageScale);
  const previewOpacity = useSharedValue(0);
  const hovered = useSharedValue<MessageContextMenuTarget | null>(null);
  const targets = useSharedValue<MenuTargets | null>(null);
  const wandered = useSharedValue(false);
  const revealedHold = useSharedValue(0);
  const placement = useSharedValue<MenuPlacement | null>(null);
  return useMemo(
    () => ({
      previewY,
      previewScale,
      previewOpacity,
      hovered,
      targets,
      wandered,
      revealedHold,
      placement,
    }),
    [
      hovered,
      placement,
      previewOpacity,
      previewScale,
      previewY,
      revealedHold,
      targets,
      wandered,
    ],
  );
};

/** Swaps the held message for its lifted copy, a frame after the copy mounted so it is on screen. */
const revealMenu = (
  lift: MessageLift,
  motion: MenuMotion,
  reveal: { readonly hold: number; readonly liftKey: string },
  relay: (event: RelayEvent) => void,
) => {
  "worklet";
  requestAnimationFrame(() => {
    const placed = motion.placement.get();
    if (
      placed?.hold !== reveal.hold ||
      lift.source.get()?.hold.id !== reveal.hold ||
      motion.revealedHold.get() === reveal.hold
    )
      return;
    motion.revealedHold.set(reveal.hold);
    motion.targets.set(lift.finger.get()?.down ? placed.targets : null);
    motion.hovered.set(null);
    motion.wandered.set(false);
    lift.liftedKey.set(reveal.liftKey);
    motion.previewOpacity.set(1);
    motion.previewY.set(0);
    motion.previewScale.set(pressedMessageScale);
    motion.previewY.set(withSpring(placed.rise, OPEN_SPRING));
    motion.previewScale.set(withSpring(1, OPEN_SPRING));
    lift.progress.set(withSpring(1, OPEN_SPRING));
    runOnJS(relay)("lift");
  });
};

/** Animates the menu away; the copy returns to where its message is now, or fades over it for an immediate action. */
const closeMenu = (
  lift: MessageLift,
  motion: MenuMotion,
  immediate: boolean,
  relay: (event: RelayEvent) => void,
) => {
  "worklet";
  motion.hovered.set(null);
  motion.targets.set(null);
  const done = (finished?: boolean) => {
    "worklet";
    if (!finished) return;
    lift.liftedKey.set(null);
    motion.previewOpacity.set(0);
    lift.active.set(false);
    lift.source.set(null);
    lift.finger.set(null);
    runOnJS(relay)("closed");
  };
  if (immediate) {
    lift.liftedKey.set(null);
    motion.previewOpacity.set(withTiming(0, PREVIEW_FADE));
    lift.progress.set(withTiming(0, FADE, done));
    return;
  }
  const source = lift.source.get();
  const host = measure(lift.hostView);
  const row = source ? measure(source.row) : null;
  const back =
    source && host && row
      ? row.pageY + lift.frameOffsetY.get() - host.pageY - source.hold.row.y
      : 0;
  motion.previewY.set(withTiming(back, FADE));
  lift.progress.set(withTiming(0, FADE, done));
};

const resetMenu = (lift: MessageLift, motion: MenuMotion) => {
  "worklet";
  lift.liftedKey.set(null);
  lift.progress.set(0);
  lift.active.set(false);
  lift.source.set(null);
  lift.finger.set(null);
  motion.previewOpacity.set(0);
  motion.hovered.set(null);
  motion.targets.set(null);
};

const isTarget = (
  target: MessageContextMenuTarget | null,
  kind: MessageContextMenuTarget["kind"],
  index: number,
) => {
  "worklet";
  return target?.kind === kind && target.index === index;
};

/**
 * Wraps a conversation and lifts a long-pressed message above it, as in
 * Signal: the screen dims, the message grows back from its pressed size and
 * moves only as far as it must, quick reactions open above it and its
 * actions below, aligned to the bubble's edge. The finger that held the
 * message can slide onto a reaction or an action and lift to choose it.
 * Everything that moves runs on the UI thread; the overlay stays mounted and
 * lets touches through while no menu is open.
 */
export function MessageContextMenu({
  lift,
  menu,
  closeLabel,
  onLift,
  onHover,
  onClose,
  children,
}: MessageContextMenuProps) {
  const window = useWindowDimensions();
  const insets = useScreenInsets();
  const motion = useMenuMotion();
  const [hold, setHold] = useState<MessageLiftHold | null>(null);
  const closing = useRef(false);
  const pendingThen = useRef<(() => void) | undefined>(undefined);
  const { source, finger, progress, hostView } = lift;
  const {
    hovered,
    targets,
    wandered,
    revealedHold,
    placement,
    previewY,
    previewScale,
    previewOpacity,
  } = motion;

  useAnimatedReaction(
    () => source.get(),
    (current) => runOnJS(setHold)(current?.hold ?? null),
  );

  const held = menu && hold?.liftKey === menu.liftKey ? hold : null;
  const shown = menu && held ? { menu, hold: held } : null;
  const side = menu?.side;
  const reactionCount = menu?.reactions
    ? menu.reactions.emojis.length + (menu.reactions.more ? 1 : 0)
    : 0;
  const actionCount = menu?.actions.length ?? 0;
  const layout = useMemo(
    () =>
      held && side
        ? layoutMessageContextMenu({
            hold: held,
            side,
            reactionCount,
            actionCount,
            windowHeight: window.height,
            safeTop: insets.top,
            safeBottom: insets.bottom,
          })
        : null,
    [
      actionCount,
      held,
      insets.bottom,
      insets.top,
      reactionCount,
      side,
      window.height,
    ],
  );
  // In the commit, so the copy's `onLayout` finds it; again when the open menu changes shape, e.g. a decrypted attachment adding Share.
  useLayoutEffect(() => {
    if (closing.current) return;
    placement.set(
      held && layout
        ? {
            hold: held.id,
            rise: layout.previewTop - held.row.y,
            targets: {
              reactions: layout.reactions,
              reactionCount,
              actions: layout.actions,
              actionCount,
              origin: held.origin,
              host: { x: held.host.pageX, y: held.host.pageY },
            },
          }
        : null,
    );
  }, [actionCount, held, layout, placement, reactionCount]);
  useAnimatedReaction(
    () => placement.get(),
    (now, before) => {
      if (!now || before?.hold !== now.hold || revealedHold.get() !== now.hold)
        return;
      if (targets.get()) targets.set(now.targets);
      previewY.set(withSpring(now.rise, OPEN_SPRING));
    },
  );

  const latest = useRef<MenuHandlers | null>(null);
  const relay = useCallback((event: RelayEvent) => {
    const current = latest.current;
    if (event === "lift") current?.onLift?.();
    else if (event === "hover") current?.onHover?.();
    else if (event === "close") current?.close();
    else {
      closing.current = false;
      const then = pendingThen.current;
      pendingThen.current = undefined;
      then?.();
      current?.onClose();
    }
  }, []);
  const choose = useCallback(
    (target: MessageContextMenuTarget) => latest.current?.chooseTarget(target),
    [],
  );

  const close = (then?: () => void, immediate = false) => {
    if (closing.current || !shown) return;
    closing.current = true;
    runOnUI(closeMenu)(lift, motion, immediate, relay);
    if (!immediate) pendingThen.current = then;
    // A frame later, so focusing the input for Reply never holds up the fade's start.
    else if (then) requestAnimationFrame(then);
  };
  const openMore = () => {
    if (!closing.current) menu?.reactions?.more?.onPress();
  };
  const chooseTarget = (target: MessageContextMenuTarget) => {
    if (target.kind === "action") {
      const action = menu?.actions[target.index];
      if (action) close(action.onPress, action.immediate);
      return;
    }
    const reactions = menu?.reactions;
    const emoji = reactions?.emojis[target.index];
    if (emoji !== undefined) close(() => reactions?.onSelect(emoji));
    else openMore();
  };
  useLayoutEffect(() => {
    latest.current = { close, chooseTarget, onLift, onHover, onClose };
  });

  useAnimatedReaction(
    () => ({ current: finger.get(), at: targets.get() }),
    ({ current, at }) => {
      if (!current || !at) return;
      const point = { x: current.x - at.host.x, y: current.y - at.host.y };
      if (
        !wandered.get() &&
        Math.hypot(point.x - at.origin.x, point.y - at.origin.y) > HELD_ZONE
      )
        wandered.set(true);
      const target = wandered.get()
        ? messageContextMenuTargetAt({ point, ...at })
        : null;
      if (current.down) {
        if (sameMessageContextMenuTarget(target, hovered.get())) return;
        hovered.set(target);
        if (target) runOnJS(relay)("hover");
        return;
      }
      hovered.set(null);
      targets.set(null);
      if (current.canceled) return;
      if (target) runOnJS(choose)(target);
      else if (wandered.get()) runOnJS(relay)("close");
    },
  );

  // A menu the app took away, e.g. for the emoji catalog, leaves nothing lifted.
  useEffect(() => {
    if (menu) return;
    closing.current = false;
    pendingThen.current = undefined;
    runOnUI(resetMenu)(lift, motion);
  }, [lift, menu, motion]);

  const isOpen = shown !== null;
  // Android back closes the menu, not the screen behind it.
  useEffect(() => {
    if (!isOpen) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current?.close();
      return true;
    });
    return () => back.remove();
  }, [isOpen]);

  const fadeStyle = useAnimatedStyle(() => ({ opacity: progress.get() }));
  const menuFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      progress.get(),
      [0.25, 1],
      [0, 1],
      Extrapolation.CLAMP,
    ),
  }));
  const menuPopStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      progress.get(),
      [0.25, 1],
      [0, 1],
      Extrapolation.CLAMP,
    ),
    transform: [{ scale: interpolate(progress.get(), [0, 1], [0.2, 1]) }],
  }));
  const previewStyle = useAnimatedStyle(() => ({
    opacity: previewOpacity.get(),
    transform: [{ translateY: previewY.get() }, { scale: previewScale.get() }],
  }));

  const reveal = () => {
    if (!shown || !layout || closing.current) return;
    runOnUI(revealMenu)(
      lift,
      motion,
      { hold: shown.hold.id, liftKey: shown.hold.liftKey },
      relay,
    );
  };

  const reactions = shown?.menu.reactions;
  const growFrom = shown?.menu.side === "end" ? "right top" : "left top";

  return (
    <MessageLiftContext value={lift}>
      <View ref={hostView} collapsable={false} style={styles.fill}>
        {children}
        <View
          style={[StyleSheet.absoluteFill, styles.overlay]}
          pointerEvents={isOpen ? "box-none" : "none"}
        >
          <SwipeReplyIndicator lift={lift} />
          {shown && layout ? (
            <>
              <Animated.View style={[StyleSheet.absoluteFill, fadeStyle]}>
                <Pressable
                  position="absolute"
                  inset={0}
                  backgroundColor="$scrim"
                  aria-label={closeLabel}
                  onPress={() => close()}
                  testID="message-menu-backdrop"
                />
              </Animated.View>
              {reactions && layout.reactions ? (
                <Animated.View
                  style={[
                    styles.floating,
                    { left: layout.reactions.x, top: layout.reactions.y },
                    menuFadeStyle,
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
                    {reactions.emojis.map((emoji, index) => {
                      const selected =
                        reactions.selected?.includes(emoji) ?? false;
                      return (
                        <ReactionSlot
                          key={emoji}
                          index={index}
                          progress={progress}
                          hovered={hovered}
                        >
                          <Pressable
                            aria-label={emoji}
                            aria-pressed={selected}
                            width="$control"
                            height="$control"
                            justifyContent="center"
                            borderRadius="$pill"
                            backgroundColor={
                              selected ? "$neutralSoft" : "$transparent"
                            }
                            pressStyle={{ scale: 1.25 }}
                            onPress={() =>
                              close(() => reactions.onSelect(emoji))
                            }
                          >
                            <Text variant="heading">{emoji}</Text>
                          </Pressable>
                        </ReactionSlot>
                      );
                    })}
                    {reactions.more ? (
                      <ReactionSlot
                        index={reactions.emojis.length}
                        progress={progress}
                      >
                        <Pressable
                          aria-label={reactions.more.label}
                          width="$control"
                          height="$control"
                          justifyContent="center"
                          borderRadius="$pill"
                          overflow="hidden"
                          backgroundColor="$neutralSoft"
                          onPress={openMore}
                        >
                          <HoverHighlight
                            hovered={hovered}
                            kind="reaction"
                            index={reactions.emojis.length}
                          />
                          <Icon name="Ellipsis" color="$colorMuted" />
                        </Pressable>
                      </ReactionSlot>
                    ) : null}
                  </Row>
                </Animated.View>
              ) : null}
              {layout.actions ? (
                <Animated.View
                  style={[
                    styles.floating,
                    {
                      left: layout.actions.x,
                      top: layout.actions.y,
                      width: messageContextMenuWidth,
                      transformOrigin: growFrom,
                    },
                    menuPopStyle,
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
                    {shown.menu.actions.map((action, index) => (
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
                        onPress={() => close(action.onPress, action.immediate)}
                      >
                        <HoverHighlight
                          hovered={hovered}
                          kind="action"
                          index={index}
                        />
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
              {/* Drawn last so the returning copy always glides above the fading menu. */}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.preview,
                  {
                    left: shown.hold.row.x,
                    top: shown.hold.row.y,
                    width: shown.hold.row.width,
                    height: layout.previewHeight,
                    // The copy scales around the bubble's center, as the pressed bubble did.
                    transformOrigin: [
                      shown.hold.bubble.x -
                        shown.hold.row.x +
                        shown.hold.bubble.width / 2,
                      shown.hold.bubble.y -
                        shown.hold.row.y +
                        shown.hold.bubble.height / 2,
                      0,
                    ],
                  },
                  previewStyle,
                ]}
              >
                <View key={shown.hold.id} onLayout={reveal}>
                  {shown.menu.preview}
                </View>
              </Animated.View>
            </>
          ) : null}
        </View>
      </View>
    </MessageLiftContext>
  );
}

/** One quick reaction rising into the bar in turn; a hovered emoji grows and lifts above the finger. */
function ReactionSlot({
  index,
  progress,
  hovered,
  children,
}: {
  readonly index: number;
  readonly progress: SharedValue<number>;
  /** Grows the emoji while the held finger is on it; More highlights itself instead. */
  readonly hovered?: SharedValue<MessageContextMenuTarget | null> | undefined;
  readonly children: ReactNode;
}) {
  const riseStyle = useAnimatedStyle(() => {
    const range = [0.15 + index * EMOJI_STAGGER, 0.75 + index * EMOJI_STAGGER];
    return {
      opacity: interpolate(progress.get(), range, [0, 1], Extrapolation.CLAMP),
      transform: [
        {
          translateY: interpolate(
            progress.get(),
            range,
            [EMOJI_RISE, 0],
            Extrapolation.CLAMP,
          ),
        },
      ],
    };
  });
  const hoverStyle = useAnimatedStyle(() => {
    const on = hovered ? isTarget(hovered.get(), "reaction", index) : false;
    return {
      transform: [
        { translateY: withTiming(on ? HOVERED_EMOJI.y : 0, HOVER) },
        { scale: withTiming(on ? HOVERED_EMOJI.scale : 1, HOVER) },
      ],
    };
  });
  return (
    <Animated.View style={riseStyle}>
      <Animated.View style={hoverStyle}>{children}</Animated.View>
    </Animated.View>
  );
}

/** Highlights a reaction or an action while the held finger is on it. */
function HoverHighlight({
  hovered,
  kind,
  index,
}: {
  readonly hovered: SharedValue<MessageContextMenuTarget | null>;
  readonly kind: MessageContextMenuTarget["kind"];
  readonly index: number;
}) {
  const style = useAnimatedStyle(() => ({
    opacity: isTarget(hovered.get(), kind, index) ? 1 : 0,
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
    >
      <Stack flex={1} backgroundColor="$backgroundPress" />
    </Animated.View>
  );
}

/** The one reply icon of a conversation, drawn beside whichever bubble is swiping, so resting rows carry none. */
function SwipeReplyIndicator({ lift }: { readonly lift: MessageLift }) {
  const { swipeAnchor, swipeTravel, swipeArmed } = lift;
  const armedFade = useSharedValue(0);
  const pop = useSharedValue(1);
  useAnimatedReaction(
    () => swipeArmed.get(),
    (armed, previous) => {
      if (previous === null || armed === previous) return;
      armedFade.set(withTiming(armed ? 1 : 0, { duration: 100 }));
      if (armed)
        pop.set(
          withSequence(
            withTiming(1.24, { duration: 85 }),
            withSpring(1, ICON_POP_SPRING),
          ),
        );
    },
  );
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
        // Centered in the gap the bubble leaves as it slides right.
        { translateX: (anchor?.x ?? 0) + travel / 2 - INDICATOR_SIZE / 2 },
        { translateY: (anchor?.y ?? 0) - INDICATOR_SIZE / 2 },
        { scale: (0.45 + 0.55 * shown) * pop.get() },
      ],
    };
  });
  const armedStyle = useAnimatedStyle(() => ({ opacity: armedFade.get() }));
  return (
    <Animated.View pointerEvents="none" style={[styles.indicator, style]}>
      <Stack
        flex={1}
        alignItems="center"
        justifyContent="center"
        backgroundColor="$surfaceRaised"
      >
        <Icon name="Reply" size="sm" color="$colorMuted" />
      </Stack>
      <Animated.View style={[StyleSheet.absoluteFill, armedStyle]}>
        <Stack
          flex={1}
          alignItems="center"
          justifyContent="center"
          backgroundColor="$accent"
        >
          <Icon name="Reply" size="sm" color="$onAccent" />
        </Stack>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // Without it, the screen's raised top bar would sit above the scrim.
  overlay: { zIndex: zIndex.overlay },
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
    width: INDICATOR_SIZE,
    height: INDICATOR_SIZE,
    borderRadius: INDICATOR_SIZE / 2,
    overflow: "hidden",
  },
});
