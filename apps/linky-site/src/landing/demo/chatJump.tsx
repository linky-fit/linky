import {
  Avatar,
  Button,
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
  type MessageBubbleProps,
} from "@linky-fit/ui";
import { shadow } from "@linky-fit/ui/tokens";
import { useCallback, useLayoutEffect, useRef } from "react";
import { chatJumpCues } from "./chatJumpCues";
import { Arrive, FlowScenes, Tap } from "./flow";
import { ContactsScreen, type Conversation } from "./home";
import { noop } from "./noop";
import { avatarUri, type Person } from "./people";
import { reducedMotion, useCues, useFlow } from "./playback";

interface ChatLine {
  text: string;
  outgoing?: boolean;
  time?: string;
  seen?: boolean;
  arrives?: boolean;
}

type ChatItem = ChatLine | { day: string };

type GroupPosition = NonNullable<MessageBubbleProps["groupPosition"]>;

const evaHistory: readonly ChatItem[] = [
  { day: "Yesterday" },
  { text: "Morning! Farmers’ market at 10? 🌿", time: "08:31 AM" },
  { text: "Can’t today, work 😩", outgoing: true },
  {
    text: "Bring me something good!",
    outgoing: true,
    time: "08:33 AM",
    seen: true,
  },
  { text: "Deal 🫡", time: "08:34 AM" },
  {
    text: "How was the market?",
    outgoing: true,
    time: "07:02 PM",
    seen: true,
  },
  { text: "So good! Fresh figs and way too much bread 🥖" },
  { text: "And I found that lemon tart recipe 🍋", time: "07:04 PM" },
  { text: "Send it over 🙏", outgoing: true, time: "07:05 PM", seen: true },
  { text: "Even better: dinner at mine tomorrow?" },
  { text: "I’ll make the roast", time: "07:07 PM" },
  { text: "Count me in 🙌", outgoing: true },
  {
    text: "What should I bring?",
    outgoing: true,
    time: "07:08 PM",
    seen: true,
  },
  { text: "Dessert? 😄", time: "07:09 PM" },
  { text: "Lemon tart it is", outgoing: true, time: "07:09 PM", seen: true },
  { text: "Perfect 💛", time: "07:10 PM" },
  { day: "Today" },
  { text: "Oven’s warming up for the roast 🔥" },
  { text: "Are we still on for 7?", time: "06:12 PM" },
];

const benHistory: readonly ChatItem[] = [
  { day: "Today" },
  {
    text: "Game night at Sam’s on Saturday? 🎲",
    outgoing: true,
    time: "05:20 PM",
    seen: true,
  },
  { text: "Yes!!" },
  { text: "I'll bring the board games 🎲", time: "05:57 PM" },
];

const evaConversation: Conversation = {
  person: "Eva Lind",
  preview: "Are we still on for 7?",
  time: "06:12 PM",
};

const draftStart = "On my way, bringing the";
const draftEnd = " lemon tart 🍋";

const sentLine: ChatLine = {
  text: draftStart + draftEnd,
  outgoing: true,
  time: "06:14 PM",
  arrives: true,
};

const typingTicks = (text: string, start: number) =>
  Array.from(text, (_, index) => start + index * 40);

// Module-level, so `useCues` keeps its timers across re-renders.
const draftStartTicks = typingTicks(draftStart, chatJumpCues.typeDraft);
const draftEndTicks = typingTicks(draftEnd, chatJumpCues.typeRest);

function useTyped(text: string, ticks: readonly number[]) {
  return Array.from(text).slice(0, useCues(ticks)).join("");
}

const senderOf = (item: ChatItem | undefined) =>
  item === undefined || "day" in item ? undefined : Boolean(item.outgoing);

function groupPosition(
  items: readonly ChatItem[],
  index: number,
): GroupPosition {
  const sender = senderOf(items[index]);
  const joinsPrevious = senderOf(items[index - 1]) === sender;
  const joinsNext = senderOf(items[index + 1]) === sender;
  if (joinsPrevious) return joinsNext ? "middle" : "last";
  return joinsNext ? "first" : "single";
}

/** A message as the app draws it: the time and Eva's seen mark sit inside the bubble's end. */
function Bubble({
  line: { text, outgoing = false, time, seen = false },
  position,
}: {
  line: ChatLine;
  position: GroupPosition;
}) {
  return (
    <MessageBubble
      direction={outgoing ? "outgoing" : "incoming"}
      groupPosition={position}
      time={
        time || seen ? (
          <Row gap="$xxs" flexShrink={0}>
            {time ? (
              <Text variant="caption" color="$colorMuted">
                {time}
              </Text>
            ) : null}
            {seen ? (
              <Icon name="CheckCheck" size="sm" color="$colorMuted" />
            ) : null}
          </Row>
        ) : undefined
      }
    >
      {text}
    </MessageBubble>
  );
}

function ChatTopBar({
  contact,
  tapBack,
}: {
  contact: Person;
  tapBack: boolean;
}) {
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
        <Tap on={tapBack}>
          <IconButton
            icon="ChevronLeft"
            size="sm"
            variant="ghost"
            accessibilityLabel="Back"
            onPress={noop}
          />
        </Tap>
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

/** The app's composer: Request and Pay under an empty input, the + menu and Send once a draft is typed. */
function Composer({ draft, tapSend }: { draft: string; tapSend: boolean }) {
  const input = useRef<HTMLDivElement>(null);
  // RichTextInput is a contentEditable host whose content the caller writes.
  useLayoutEffect(() => {
    if (input.current) input.current.textContent = draft;
  }, [draft]);
  const showSend = draft !== "";
  return (
    <Stack paddingBottom="$xl">
      <MessageComposerFrame
        menu={
          showSend
            ? {
                label: "More actions",
                open: false,
                onOpenChange: noop,
                items: null,
              }
            : undefined
        }
      >
        <RichTextInput
          ref={input}
          placeholder="Message"
          empty={!showSend}
          trailing={
            showSend ? (
              <Tap on={tapSend}>
                <IconButton
                  icon="Send"
                  variant="primary"
                  size="sm"
                  accessibilityLabel="Send"
                  onPress={noop}
                />
              </Tap>
            ) : (
              <IconButton
                icon="Images"
                variant="secondary"
                size="sm"
                accessibilityLabel="Add image or PDF"
                onPress={noop}
              />
            )
          }
        />
      </MessageComposerFrame>
      {/* The frame's `actions` follow the site's viewport, so the phone's row under the input is drawn here. */}
      {showSend ? null : (
        <Row
          gap="$sm"
          paddingHorizontal="$lg"
          paddingBottom="$md"
          transition="base"
          enterStyle={{ opacity: 0 }}
        >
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
      )}
    </Stack>
  );
}

/** A chat opened at its newest message, or at its oldest while `atLatest` is false, scrolling smoothly down once it turns true. */
function ChatScene({
  contact,
  items,
  draft,
  atLatest = true,
  showJump = false,
  tapJump = false,
  tapBack = false,
  tapSend = false,
}: {
  contact: Person;
  items: readonly ChatItem[];
  draft: string;
  atLatest?: boolean;
  showJump?: boolean;
  tapJump?: boolean;
  tapBack?: boolean;
  tapSend?: boolean;
}) {
  const log = useRef<HTMLDivElement | null>(null);
  const opened = useRef(false);
  const setLog = useCallback((node: unknown) => {
    log.current = node instanceof HTMLDivElement ? node : null;
  }, []);
  useLayoutEffect(() => {
    const element = log.current;
    if (element && atLatest) {
      element.scrollTo({
        top: element.scrollHeight,
        behavior: opened.current && !reducedMotion ? "smooth" : "instant",
      });
    }
    opened.current = true;
  }, [atLatest, items.length]);
  return (
    <>
      <ChatTopBar contact={contact} tapBack={tapBack} />
      <Stack flex={1} minHeight={0} position="relative">
        <Stack
          ref={setLog}
          flex={1}
          minHeight={0}
          overflow="hidden"
          paddingHorizontal="$lg"
        >
          <Stack
            flexGrow={1}
            justifyContent="flex-end"
            gap="$xxs"
            paddingTop="$lg"
            paddingBottom="$md"
          >
            {items.map((item, index) => {
              if ("day" in item) {
                return <DaySeparator key={item.day} label={item.day} />;
              }
              const bubble = (
                <Bubble line={item} position={groupPosition(items, index)} />
              );
              return item.arrives ? (
                <Arrive key={index}>{bubble}</Arrive>
              ) : (
                <Stack key={index}>{bubble}</Stack>
              );
            })}
          </Stack>
        </Stack>
        {showJump ? (
          <Stack position="absolute" right="$lg" bottom="$md" zIndex="$sticky">
            <Tap on={tapJump}>
              <IconButton
                icon="ChevronDown"
                variant="secondary"
                accessibilityLabel="Scroll to latest message"
                boxShadow={shadow.raised}
                onPress={noop}
              />
            </Tap>
          </Stack>
        ) : null}
      </Stack>
      <Composer draft={draft} tapSend={tapSend} />
    </>
  );
}

/** Dave jumps from Eva's older messages to her latest, leaves a draft, checks Ben's chat, and finds the draft waiting in Eva's. */
export function ChatJumpScreen() {
  const at = useFlow(chatJumpCues);
  const typed =
    useTyped(draftStart, draftStartTicks) + useTyped(draftEnd, draftEndTicks);
  const evaDraft = at("sent") ? "" : typed;
  const current = [
    at("contacts"),
    at("otherChat"),
    at("contactsAgain"),
    at("chatAgain"),
  ].filter(Boolean).length;
  return (
    <FlowScenes
      current={current}
      scenes={[
        {
          node: (
            <ChatScene
              contact="Eva Lind"
              items={evaHistory}
              draft={evaDraft}
              atLatest={at("tapJump")}
              showJump={!at("jumped")}
              tapJump={at("tapJump")}
              tapBack={at("tapBack")}
            />
          ),
        },
        {
          node: (
            <ContactsScreen
              latest={evaConversation}
              tapped={at("tapOther") ? "Ben Ellis" : undefined}
            />
          ),
          enter: "back",
        },
        {
          node: (
            <ChatScene
              contact="Ben Ellis"
              items={benHistory}
              draft=""
              tapBack={at("tapOtherBack")}
            />
          ),
          enter: "push",
        },
        {
          node: (
            <ContactsScreen
              latest={evaConversation}
              tapped={at("tapReturn") ? "Eva Lind" : undefined}
            />
          ),
          enter: "back",
        },
        {
          node: (
            <ChatScene
              contact="Eva Lind"
              items={at("sent") ? [...evaHistory, sentLine] : evaHistory}
              draft={evaDraft}
              tapSend={at("tapSend")}
            />
          ),
          enter: "push",
        },
      ]}
    />
  );
}
