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
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { Pressable } from "./controls";
import { Icon, type IconName } from "./icons";
import { Center, Row, Stack, Text } from "./layout";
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
import { duration, radius, shadow, size, space } from "./tokens";

export interface MessageContextMenuAction {
  icon: IconName;
  label: string;
  destructive?: boolean | undefined;
  immediate?: boolean | undefined;
  onPress: () => void;
  testID?: string | undefined;
}
export interface MessageContextMenuReactions {
  label: string;
  emojis: readonly string[];
  selected?: readonly string[] | undefined;
  onSelect: (emoji: string) => void;
  more?: { label: string; onPress: () => void } | undefined;
}
export interface MessageContextMenuContent {
  readonly liftKey: string;
  readonly preview: ReactNode;
  readonly side: "start" | "end";
  readonly reactions?: MessageContextMenuReactions | undefined;
  readonly actions: readonly MessageContextMenuAction[];
}
export interface MessageContextMenuProps {
  readonly lift: MessageLift;
  readonly menu: MessageContextMenuContent | null;
  readonly closeLabel: string;
  readonly onLift?: (() => void) | undefined;
  readonly onHover?: (() => void) | undefined;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

const OPEN_SPRING = { damping: 22, stiffness: 320, mass: 0.9 };
const FADE = { duration: duration.fast, easing: Easing.out(Easing.quad) };
const HELD_ZONE = 40;
const IND_SIZE = size.controlSm;

interface MenuTargets {
  readonly reactions: MessageLiftFrame | null;
  readonly reactionCount: number;
  readonly actions: MessageLiftFrame | null;
  readonly actionCount: number;
  readonly origin: MessageLiftPoint;
  readonly host: MessageLiftPoint;
}

const isTarget = (
  t: MessageContextMenuTarget | null,
  kind: MessageContextMenuTarget["kind"],
  index: number,
) => {
  "worklet";
  return t?.kind === kind && t.index === index;
};

export function MessageContextMenu(p: MessageContextMenuProps) {
  const { lift, menu } = p;
  const { height: windowHeight } = useWindowDimensions();
  const insets = useScreenInsets();
  const [hold, setHold] = useState<MessageLiftHold | null>(null);
  const closing = useRef(false);
  const pendingThen = useRef<(() => void) | undefined>(undefined);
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
  const layout = useMemo(
    () =>
      held && menu
        ? layoutMessageContextMenu({
            hold: held,
            side: menu.side,
            reactionCount,
            actionCount,
            windowHeight,
            safeTop: insets.top,
            safeBottom: insets.bottom,
          })
        : null,
    [
      actionCount,
      held,
      insets.bottom,
      insets.top,
      menu,
      reactionCount,
      windowHeight,
    ],
  );

  const latest = useRef<{
    close: () => void;
    choose: (t: MessageContextMenuTarget) => void;
    props: MessageContextMenuProps;
  } | null>(null);

  const relay = useCallback((event: "lift" | "hover" | "close" | "closed") => {
    const cur = latest.current;
    if (event === "lift") cur?.props.onLift?.();
    else if (event === "hover") cur?.props.onHover?.();
    else if (event === "close") cur?.close();
    else {
      closing.current = false;
      const then = pendingThen.current;
      pendingThen.current = undefined;
      then?.();
      cur?.props.onClose();
    }
  }, []);

  const choose = useCallback(
    (t: MessageContextMenuTarget) => latest.current?.choose(t),
    [],
  );

  const close = (then?: () => void, immediate = false) => {
    if (closing.current || !shown) return;
    closing.current = true;
    runOnUI(() => {
      hovered.set(null);
      targets.set(null);
      if (immediate) lift.liftedKey.set(null);
      progress.set(
        withTiming(0, FADE, (done) => {
          "worklet";
          if (!done) return;
          lift.liftedKey.set(null);
          lift.active.set(false);
          lift.source.set(null);
          lift.finger.set(null);
          runOnJS(relay)("closed");
        }),
      );
    })();
    if (!immediate) pendingThen.current = then;
    else if (then) requestAnimationFrame(then);
  };

  useLayoutEffect(() => {
    latest.current = {
      close,
      props: p,
      choose: (t) => {
        if (t.kind === "action") {
          const a = menu?.actions[t.index];
          if (a) close(a.onPress, a.immediate);
          return;
        }
        const emoji = menu?.reactions?.emojis[t.index];
        if (emoji !== undefined) close(() => menu?.reactions?.onSelect(emoji));
        else if (!closing.current) menu?.reactions?.more?.onPress();
      },
    };
  });

  useLayoutEffect(() => {
    if (!held || !layout || closing.current) return;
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
      runOnJS(relay)("lift");
    })();
  }, [
    actionCount,
    finger,
    held,
    hovered,
    layout,
    lift,
    progress,
    reactionCount,
    relay,
    rise,
    targets,
    wandered,
  ]);

  useEffect(() => {
    if (menu) return;
    closing.current = false;
    pendingThen.current = undefined;
    runOnUI(() => {
      lift.liftedKey.set(null);
      lift.progress.set(0);
      lift.active.set(false);
      lift.source.set(null);
      lift.finger.set(null);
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
        if (t) runOnJS(relay)("hover");
        return;
      }
      hovered.set(null);
      targets.set(null);
      if (cur.canceled) return;
      if (t) runOnJS(choose)(t);
      else if (wandered.get()) runOnJS(relay)("close");
    },
  );

  const isOpen = shown !== null;
  useEffect(() => {
    if (!isOpen) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      latest.current?.close();
      return true;
    });
    return () => sub.remove();
  }, [isOpen]);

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
      <View ref={hostView} collapsable={false} style={styles.fill}>
        {p.children}
        <View
          style={StyleSheet.absoluteFill}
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
                  aria-label={p.closeLabel}
                  onPress={() => close()}
                  testID="message-menu-backdrop"
                />
              </Animated.View>
              {reactions && layout.reactions ? (
                <Animated.View
                  style={[
                    styles.floating,
                    { left: layout.reactions.x, top: layout.reactions.y },
                    popStyle,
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
                    {reactions.emojis.map((emoji, i) => {
                      const sel = reactions.selected?.includes(emoji) ?? false;
                      return (
                        <EmojiSlot key={emoji} index={i} hovered={hovered}>
                          <Pressable
                            aria-label={emoji}
                            aria-pressed={sel}
                            width="$control"
                            height="$control"
                            justifyContent="center"
                            borderRadius="$pill"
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
                    {reactions.more ? (
                      <Pressable
                        aria-label={reactions.more.label}
                        width="$control"
                        height="$control"
                        justifyContent="center"
                        borderRadius="$pill"
                        overflow="hidden"
                        backgroundColor="$neutralSoft"
                        onPress={() => {
                          if (!closing.current) reactions.more?.onPress();
                        }}
                      >
                        <HoverFill
                          hovered={hovered}
                          kind="reaction"
                          index={reactions.emojis.length}
                        />
                        <Icon name="Ellipsis" color="$colorMuted" />
                      </Pressable>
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
                </Animated.View>
              ) : null}
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.preview,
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
              </Animated.View>
            </>
          ) : null}
        </View>
      </View>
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
  return <Animated.View style={style}>{p.children}</Animated.View>;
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
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, style]}
    >
      <Stack flex={1} backgroundColor="$backgroundPress" />
    </Animated.View>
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
    <Animated.View pointerEvents="none" style={[styles.indicator, style]}>
      <Center flex={1} backgroundColor="$surfaceRaised">
        <Icon name="Reply" size="sm" color="$colorMuted" />
      </Center>
      <Animated.View style={[StyleSheet.absoluteFill, armedStyle]}>
        <Center flex={1} backgroundColor="$accent">
          <Icon name="Reply" size="sm" color="$onAccent" />
        </Center>
      </Animated.View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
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
