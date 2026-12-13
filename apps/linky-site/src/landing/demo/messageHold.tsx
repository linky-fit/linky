import {
  Avatar,
  Button,
  Chip,
  DaySeparator,
  Icon,
  IconButton,
  MessageBubble,
  MessageComposerFrame,
  RichTextInput,
  Row,
  Stack,
  Text,
  TopBar,
  type IconName,
  type MessageBubbleProps,
} from "@linky-fit/ui";
import { shadow, size, space } from "@linky-fit/ui/tokens";
import { useEffect, useRef, useState, type ReactNode } from "react";
import "./flow.css";
import { fill } from "./fill";
import { messageHoldCues } from "./messageHoldCues";
import { noop } from "./noop";
import { avatarUri, type Person } from "./people";
import { useFlow } from "./playback";

const contact: Person = "Mia Novak";

// packages/linky-core/src/lib/reactionEmojis.ts
const quickReactions = ["❤️", "👍", "👎", "😂", "😮", "😢"];
const pickedIndex = 3;
const picked = quickReactions[pickedIndex];

interface MenuAction {
  icon: IconName;
  label: string;
  destructive?: boolean;
}

// What apps/linky/src/chat/messageMenu.ts offers on a received text message.
const actions: readonly MenuAction[] = [
  { icon: "Reply", label: "Reply" },
  { icon: "Copy", label: "Copy" },
  { icon: "Trash2", label: "Delete", destructive: true },
];

// The lifted menu's geometry and motion, from packages/ui/src/message-context-menu*.ts and message-gestures-props.ts.
const pressedScale = 0.95;
const gap = space.sm;
const edge = space.sm;
const safeBottom = 34;
const barPadding = space.xs;
const barHeight = size.control + 2 * barPadding;
const menuHeight = actions.length * size.control + 2 * barPadding;
const hoveredEmoji = { scale: 1.5, y: -space.xl };
const emojiStaggerMs = 30;

interface Point {
  x: number;
  y: number;
}

interface Frame extends Point {
  width: number;
  height: number;
}

/** Where the held row sits in the screen and where its lifted copy rests, moved only as far as the menu needs. */
interface Placement {
  row: Frame;
  previewTop: number;
}

/** The layout box of `node` within `root`; offsets ignore the phone's scaling transform. */
function frameIn(node: HTMLElement, root: HTMLElement): Frame {
  let x = 0;
  let y = 0;
  for (
    let at: Element | null = node;
    at instanceof HTMLElement && at !== root;
    at = at.offsetParent
  ) {
    x += at.offsetLeft;
    y += at.offsetTop;
  }
  return { x, y, width: node.offsetWidth, height: node.offsetHeight };
}

function place(row: HTMLElement, root: HTMLElement): Placement {
  const frame = frameIn(row, root);
  const top = edge + barHeight + gap;
  const bottom = root.offsetHeight - safeBottom - edge - menuHeight - gap;
  return {
    row: frame,
    previewTop: Math.min(Math.max(frame.y, top), bottom - frame.height),
  };
}

function useElement() {
  const ref = useRef<HTMLElement | null>(null);
  const set = (node: unknown) => {
    ref.current = node instanceof HTMLElement ? node : null;
  };
  return [ref, set] as const;
}

function ChatTopBar() {
  return (
    <TopBar
      content={
        <Row gap="$sm" flexShrink={1}>
          <Avatar name={contact} uri={avatarUri(contact)} size="sm" />
          <Text variant="title" color="$colorStrong" numberOfLines={1}>
            {contact}
          </Text>
        </Row>
      }
      leading={
        <IconButton
          icon="ChevronLeft"
          size="sm"
          variant="ghost"
          accessibilityLabel="Back"
          onPress={noop}
        />
      }
      trailing={
        <IconButton
          icon="Pencil"
          size="sm"
          variant="ghost"
          accessibilityLabel="Edit"
          onPress={noop}
        />
      }
    />
  );
}

/** The composer with an empty draft: the input, then Request and Pay. */
function Composer() {
  return (
    <Stack paddingBottom="$xl">
      <MessageComposerFrame>
        <RichTextInput
          placeholder="Message"
          empty
          trailing={
            <IconButton
              icon="Images"
              variant="secondary"
              size="sm"
              accessibilityLabel="Add image or PDF"
              onPress={noop}
            />
          }
        />
      </MessageComposerFrame>
      <Row gap="$sm" paddingHorizontal="$lg" paddingBottom="$md">
        <Button
          variant="secondary"
          icon="Request"
          borderRadius="$pill"
          flex={1}
          onPress={noop}
        >
          Request
        </Button>
        <Button icon="HandCoins" borderRadius="$pill" flex={1} onPress={noop}>
          Pay
        </Button>
      </Row>
    </Stack>
  );
}

function Bubble({
  outgoing = false,
  position,
  time,
  footer,
  children,
}: {
  outgoing?: boolean;
  position: NonNullable<MessageBubbleProps["groupPosition"]>;
  time?: string;
  footer?: ReactNode;
  children: string;
}) {
  return (
    <MessageBubble
      direction={outgoing ? "outgoing" : "incoming"}
      groupPosition={position}
      time={time}
      seenLabel={outgoing ? "seen" : undefined}
      footer={footer}
    >
      {children}
    </MessageBubble>
  );
}

/** Mia's message that Dave holds, with his reaction popping in under it once chosen. */
function HeldMessage({ reacted = false }: { reacted?: boolean }) {
  return (
    <Bubble
      position="last"
      time="07:43 PM"
      footer={
        reacted ? (
          <Row gap="$xs">
            <Stack transition="slow" enterStyle={{ opacity: 0, scale: 0.4 }}>
              <Chip label={picked} selected onPress={noop} />
            </Stack>
          </Row>
        ) : undefined
      }
    >
      The smoke alarm disagrees 🔥
    </Bubble>
  );
}

/** The quick reactions above the lifted message; each rises in turn and the one under the finger grows above it. */
function ReactionBar({ at, hovered }: { at: Point; hovered: boolean }) {
  return (
    <Row
      position="absolute"
      left={at.x}
      top={at.y}
      gap="$xxs"
      padding="$xs"
      borderRadius="$pill"
      backgroundColor="$surfaceRaised"
      boxShadow={shadow.floating}
      transition="fast"
      enterStyle={{ opacity: 0 }}
    >
      {quickReactions.map((emoji, index) => {
        const on = hovered && index === pickedIndex;
        return (
          <Stack
            key={emoji}
            className="flow-arrive"
            style={{ animationDelay: `${index * emojiStaggerMs}ms` }}
          >
            <Stack
              width="$control"
              height="$control"
              alignItems="center"
              justifyContent="center"
              transition="fast"
              scale={on ? hoveredEmoji.scale : 1}
              y={on ? hoveredEmoji.y : 0}
            >
              <Text variant="heading">{emoji}</Text>
            </Stack>
          </Stack>
        );
      })}
      <Stack
        className="flow-arrive"
        style={{
          animationDelay: `${quickReactions.length * emojiStaggerMs}ms`,
        }}
        width="$control"
        height="$control"
        alignItems="center"
        justifyContent="center"
        borderRadius="$pill"
        backgroundColor="$neutralSoft"
      >
        <Icon name="Ellipsis" color="$colorMuted" />
      </Stack>
    </Row>
  );
}

/** The actions below the lifted message, popping out of the bubble's corner. */
function ActionMenu({ at }: { at: Point }) {
  return (
    <Stack
      position="absolute"
      left={at.x}
      top={at.y}
      width={size.qr}
      paddingVertical="$xs"
      borderRadius="$card"
      backgroundColor="$surfaceRaised"
      boxShadow={shadow.floating}
      transformOrigin="left top"
      transition="slow"
      enterStyle={{ opacity: 0, scale: 0.2 }}
    >
      {actions.map(({ icon, label, destructive }) => {
        const color = destructive ? "$dangerText" : "$color";
        return (
          <Row
            key={label}
            height="$control"
            gap="$md"
            paddingHorizontal="$lg"
            alignItems="center"
          >
            <Icon name={icon} color={color} />
            <Text numberOfLines={1} color={color}>
              {label}
            </Text>
          </Row>
        );
      })}
    </Stack>
  );
}

/** The held message lifted over the dimmed chat with its reactions and actions; `closing` fades them and returns the copy. */
function LiftedMenu({
  placement: { row, previewTop },
  hovered,
  closing,
}: {
  placement: Placement;
  hovered: boolean;
  closing: boolean;
}) {
  return (
    <Stack {...fill} zIndex="$overlay" pointerEvents="none">
      <Stack
        {...fill}
        backgroundColor="$scrim"
        transition="base"
        enterStyle={{ opacity: 0 }}
        opacity={closing ? 0 : 1}
      />
      <Stack {...fill} transition="fast" opacity={closing ? 0 : 1}>
        <ReactionBar
          at={{ x: row.x, y: previewTop - gap - barHeight }}
          hovered={hovered}
        />
        <ActionMenu at={{ x: row.x, y: previewTop + row.height + gap }} />
      </Stack>
      <Stack
        position="absolute"
        left={row.x}
        top={row.y}
        width={row.width}
        transformOrigin="left center"
        transition="slow"
        enterStyle={{ scale: pressedScale, y: 0 }}
        y={closing ? 0 : previewTop - row.y}
      >
        <HeldMessage />
      </Stack>
    </Stack>
  );
}

/** The holding finger: it lands on the message, slides to `to` and lifts once `released`. */
function Finger({
  from,
  to,
  released,
}: {
  from: Point;
  to: Point;
  released: boolean;
}) {
  const half = size.controlLg / 2;
  return (
    <Stack
      position="absolute"
      zIndex="$toast"
      pointerEvents="none"
      left={from.x - half}
      top={from.y - half}
      width="$controlLg"
      height="$controlLg"
      borderRadius="$pill"
      backgroundColor="$colorMuted"
      transition="slow"
      enterStyle={{ opacity: 0, scale: 1.5 }}
      opacity={released ? 0 : 0.5}
      x={to.x - from.x}
      y={to.y - from.y}
    />
  );
}

/** Dave holds Mia's message, slides the same finger up onto 😂 and lets go, leaving the reaction under her message. */
export function MessageHoldScreen() {
  const at = useFlow(messageHoldCues);
  const [root, setRoot] = useElement();
  const [row, setRow] = useElement();
  const [placement, setPlacement] = useState<Placement | null>(null);
  const holding = at("hold");
  useEffect(() => {
    const [screen, held] = [root.current, row.current];
    if (!screen || !held) return;
    const observer = new ResizeObserver(() =>
      setPlacement(place(held, screen)),
    );
    observer.observe(screen);
    observer.observe(held);
    return () => observer.disconnect();
  }, [root, row]);

  const lifted = at("lift") && !at("reacted");
  const start = placement && {
    x: placement.row.x + size.hero,
    y: placement.row.y + placement.row.height / 2,
  };
  const emoji = placement && {
    x:
      placement.row.x +
      barPadding +
      pickedIndex * (size.control + space.xxs) +
      size.control / 2,
    y: placement.previewTop - gap - barHeight / 2,
  };
  return (
    <Stack ref={setRoot} flex={1} position="relative">
      <ChatTopBar />
      <Stack
        flex={1}
        minHeight={0}
        overflow="hidden"
        justifyContent="flex-end"
        gap="$xxs"
        paddingHorizontal="$lg"
        paddingTop="$lg"
        paddingBottom="$md"
      >
        <DaySeparator label="Today" />
        <Bubble position="single" time="06:58 PM">
          Trying your tart recipe 🍋
        </Bubble>
        <Bubble outgoing position="single" time="06:59 PM">
          Good luck, chef 🤞
        </Bubble>
        <Bubble position="first">Tart turned out perfect</Bubble>
        <Stack ref={setRow} opacity={lifted ? 0 : 1}>
          <Stack
            transformOrigin="left center"
            transition="base"
            scale={holding && !at("lift") ? pressedScale : 1}
          >
            <HeldMessage reacted={at("reacted")} />
          </Stack>
        </Stack>
      </Stack>
      <Composer />
      {lifted && placement ? (
        <LiftedMenu
          placement={placement}
          hovered={at("hover") && !at("release")}
          closing={at("release")}
        />
      ) : null}
      {holding && !at("reacted") && start && emoji ? (
        <Finger
          from={start}
          to={at("slide") ? emoji : start}
          released={at("release")}
        />
      ) : null}
    </Stack>
  );
}
